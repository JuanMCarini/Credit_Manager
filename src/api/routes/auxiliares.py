import math
from typing import Any
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session, joinedload
from sqlalchemy.exc import IntegrityError
from sqlalchemy import cast, String, asc, desc, or_

from src.database import get_db, Provincia, Empleador, SocioComercial, TasaYComision, Relacion, Comercializador, Comision, PoliticaCrediticia
from src.database.models.creditos.clientes import Nacionalidad
from src.database.models.creditos.uif import FactoRiesgo, MultiplicadoresRiesgo
from src.database.models.creditos.perfil_trans import ReglasPerfilTransaccional
from src.database.models.creditos.penalty import Penalty
from src.api.schemas.auxiliares import TabulatorRequest
from src.api.dependencies.auth import get_current_user
from src.database.models.auth import Usuario
from src.services.external_scope import (
    get_allowed_socio_ids,
    get_visible_creator_scope,
    is_external_user,
)

router = APIRouter(prefix="/api/v1/auxiliares", tags=["Auxiliares"])

EXTERNAL_BLOCKED_AUX_TABLES = {
    "relaciones",
    "comisiones_deuda",
    "penalties",
    "factores_riesgo",
    "multiplicadores_riesgo",
}


def _resolve_user(current_user: Any) -> Usuario | None:
    return current_user if isinstance(current_user, Usuario) else None


def _serialize_gasto_socio(socio: SocioComercial | None) -> dict[str, Any] | None:
    if socio is None:
        return None
    raw_cuit = (socio.cuit or "").strip()
    clean_cuit = "" if raw_cuit.lower() in ("none", "null") else raw_cuit
    return {
        "id": socio.id,
        "razon_social": socio.razon_social,
        "cuit": clean_cuit,
        "cbu": socio.cbu or "",
    }


_TASAS_NON_NEGATIVE_PERCENT_FIELDS = (
    "tna_c_iva",
    "colocacion_originador",
    "colocacion_intermediario",
    "cobranza_originador",
    "cobranza_intermediario",
    "colocacion_propia",
    "gasto_1_porcentaje",
    "gasto_2_porcentaje",
    "porcentaje_sellado",
)


def _validate_tasas_comisiones_payload(payload: dict, record: TasaYComision | None = None) -> None:
    for field in _TASAS_NON_NEGATIVE_PERCENT_FIELDS:
        if field in payload and payload[field] is not None:
            try:
                num_val = float(payload[field])
            except (TypeError, ValueError):
                raise HTTPException(
                    status_code=400,
                    detail="Los porcentajes en Tasas y Comisiones deben ser numéricos.",
                )
            if num_val < 0:
                raise HTTPException(
                    status_code=400,
                    detail="Los porcentajes en Tasas y Comisiones no pueden ser negativos.",
                )

    def _effective_rate(field: str) -> float:
        if field in payload:
            return float(payload[field] or 0.0)
        if record is not None:
            return float(getattr(record, field, 0.0) or 0.0)
        return 0.0

    total_gastos = (
        _effective_rate("gasto_1_porcentaje")
        + _effective_rate("gasto_2_porcentaje")
        + _effective_rate("porcentaje_sellado")
    )
    if total_gastos >= 1.0:
        raise HTTPException(
            status_code=400,
            detail="La suma de porcentajes de gastos y sellado debe ser menor al 100%.",
        )


def _apply_external_aux_scope(tabla: str, query, db: Session, user: Usuario | None):
    if not user or not is_external_user(user):
        return query
    if tabla in EXTERNAL_BLOCKED_AUX_TABLES:
        raise HTTPException(
            status_code=403,
            detail=f"Los usuarios externos no tienen acceso a la tabla '{tabla}'.",
        )
    allowed_socio_ids = get_allowed_socio_ids(db, user)
    if tabla == "socios":
        return query.filter(SocioComercial.id.in_(allowed_socio_ids))
    if tabla == "tasas_y_comisiones":
        return query.filter(TasaYComision.socio_originador_id.in_(allowed_socio_ids))
    if tabla == "empleadores":
        return query.filter(Empleador.socio_comercial_id.in_(allowed_socio_ids))
    if tabla == "reglas_perfiles_transaccionales":
        return query.filter(ReglasPerfilTransaccional.id_socio_comercial.in_(allowed_socio_ids))
    if tabla == "politicas_crediticias":
        return query.filter(
            or_(
                PoliticaCrediticia.socio_originador_id.in_(allowed_socio_ids),
                PoliticaCrediticia.socio_originador_id.is_(None),
            )
        )
    if tabla == "comercializadores":
        _, visible_comerc_ids = get_visible_creator_scope(db, user)
        return query.filter(Comercializador.id.in_(visible_comerc_ids))
    return query

AUX_TABLES = {
    "provincias": Provincia,
    "empleadores": Empleador,
    "socios": SocioComercial,
    "tasas_y_comisiones": TasaYComision,
    "relaciones": Relacion,
    "comercializadores": Comercializador,
    "comisiones_deuda": Comision,
    "nacionalidades": Nacionalidad,
    "factores_riesgo": FactoRiesgo,
    "multiplicadores_riesgo": MultiplicadoresRiesgo,
    "reglas_perfiles_transaccionales": ReglasPerfilTransaccional,
    "penalties": Penalty,
    "politicas_crediticias": PoliticaCrediticia
}

def _parse_aux_payload(payload: dict) -> dict:
    parsed = {}
    from datetime import datetime
    for k, v in payload.items():
        if isinstance(v, str):
            try:
                if len(v) == 10 and v[4] == '-' and v[7] == '-':
                    parsed[k] = datetime.strptime(v, "%Y-%m-%d").date()
                    continue
            except ValueError:
                pass
        parsed[k] = v
    return parsed


def _filter_allowed_columns(model, payload: dict) -> dict:
    """
    Filtra el payload recibido permitiendo únicamente las columnas reales definidas en
    model.__table__.columns (excluyendo la clave primaria 'id') para prevenir Mass Assignment.
    """
    allowed_cols = {c.name for c in model.__table__.columns if c.name != "id"}
    filtered = {k: v for k, v in payload.items() if k in allowed_cols}
    if not filtered:
        raise HTTPException(
            status_code=400,
            detail="No se enviaron campos válidos para la tabla seleccionada.",
        )
    return filtered

@router.post("/{tabla}/data")
def get_aux_table_data(
    tabla: str,
    request: TabulatorRequest,
    db: Session = Depends(get_db),
    current_user: Usuario = Depends(get_current_user),
):
    if tabla not in AUX_TABLES:
        raise HTTPException(status_code=404, detail="Tabla auxiliar no encontrada.")
    model = AUX_TABLES[tabla]
    query = _apply_external_aux_scope(tabla, db.query(model), db, _resolve_user(current_user))

    if request.filter:
        for f in request.filter:
            if not hasattr(model, f.field):
                continue
            column = getattr(model, f.field)
            
            if f.type == "like":
                query = query.filter(cast(column, String).ilike(f"%{f.value}%"))
            elif f.type == "=":
                query = query.filter(column == f.value)
            elif f.type == "!=":
                query = query.filter(column != f.value)
            elif f.type == ">":
                query = query.filter(column > f.value)
            elif f.type == "<":
                query = query.filter(column < f.value)
            elif f.type == ">=":
                query = query.filter(column >= f.value)
            elif f.type == "<=":
                query = query.filter(column <= f.value)
    
    total_count = query.count()
    last_page = math.ceil(total_count / request.size) if request.size > 0 else 1

    if request.sort:
        for s in request.sort:
            if not hasattr(model, s.field):
                continue
            column = getattr(model, s.field)
            if s.dir == "asc":
                query = query.order_by(asc(column))
            elif s.dir == "desc":
                query = query.order_by(desc(column))

    query = query.offset((request.page - 1) * request.size).limit(request.size)
    if tabla == "tasas_y_comisiones":
        query = query.options(
            joinedload(TasaYComision.socio_gasto_1),
            joinedload(TasaYComision.socio_gasto_2),
        )
    records = query.all()

    data = []
    for r in records:
        row_dict = {c.name: getattr(r, c.name) for c in model.__table__.columns}
        if tabla == "socios":
            from src.database.models.socios import AnticiposSinAplicar
            from sqlalchemy import func
            saldo = db.query(func.sum(AnticiposSinAplicar.monto)).filter(AnticiposSinAplicar.socio_id == r.id).scalar() or 0.0
            row_dict["anticipo_vigente"] = float(saldo)
        elif tabla == "tasas_y_comisiones":
            row_dict["gasto_1_socio"] = _serialize_gasto_socio(r.socio_gasto_1)
            row_dict["gasto_2_socio"] = _serialize_gasto_socio(r.socio_gasto_2)
        data.append(row_dict)

    return {
        "last_page": last_page,
        "data": data
    }


@router.get("/socios_originadores")
def get_socios_originadores(
    db: Session = Depends(get_db),
    current_user: Usuario = Depends(get_current_user),
):
    from src.database.models import SocioComercial, Credito
    user = _resolve_user(current_user)
    query = db.query(SocioComercial).join(Credito, Credito.socio_originador_id == SocioComercial.id).distinct()
    if user and is_external_user(user):
        allowed_socio_ids = get_allowed_socio_ids(db, user)
        query = query.filter(SocioComercial.id.in_(allowed_socio_ids))
    originadores = query.all()
    return [
        {c.name: getattr(r, c.name) for c in SocioComercial.__table__.columns}
        for r in originadores
    ]

from pydantic import BaseModel
from datetime import date

class AnticipoPayload(BaseModel):
    monto: float
    fecha: date

@router.post("/socios/{socio_id}/anticipos")
def add_socio_anticipo(
    socio_id: int,
    payload: AnticipoPayload,
    db: Session = Depends(get_db),
    current_user: Usuario = Depends(get_current_user),
):
    user = _resolve_user(current_user)
    if user and is_external_user(user):
        raise HTTPException(status_code=403, detail="Los usuarios externos no pueden registrar anticipos.")
    from src.database.models.socios import AnticiposSinAplicar, SocioComercial
    socio = db.query(SocioComercial).filter(SocioComercial.id == socio_id).first()
    if not socio:
        raise HTTPException(status_code=404, detail="Socio comercial no encontrado.")
    
    nuevo_anticipo = AnticiposSinAplicar(
        socio_id=socio_id,
        monto=payload.monto,
        fecha=payload.fecha
    )
    db.add(nuevo_anticipo)
    db.commit()
    
    return {"status": "success", "message": "Anticipo registrado exitosamente."}

@router.get("/{tabla}")
def get_aux_table(
    tabla: str,
    db: Session = Depends(get_db),
    current_user: Usuario = Depends(get_current_user),
):
    if tabla not in AUX_TABLES:
        raise HTTPException(status_code=404, detail="Tabla auxiliar no encontrada.")
    model = AUX_TABLES[tabla]
    query = _apply_external_aux_scope(tabla, db.query(model), db, _resolve_user(current_user))
    if tabla == "tasas_y_comisiones":
        query = query.options(
            joinedload(TasaYComision.socio_gasto_1),
            joinedload(TasaYComision.socio_gasto_2),
        )
    records = query.all()
    data = []
    for r in records:
        row_dict = {c.name: getattr(r, c.name) for c in model.__table__.columns}
        if tabla == "socios":
            from src.database.models.socios import AnticiposSinAplicar
            from sqlalchemy import func
            saldo = db.query(func.sum(AnticiposSinAplicar.monto)).filter(AnticiposSinAplicar.socio_id == r.id).scalar() or 0.0
            row_dict["anticipo_vigente"] = float(saldo)
        elif tabla == "tasas_y_comisiones":
            row_dict["gasto_1_socio"] = _serialize_gasto_socio(r.socio_gasto_1)
            row_dict["gasto_2_socio"] = _serialize_gasto_socio(r.socio_gasto_2)
        data.append(row_dict)
    return data

@router.post("/{tabla}")
def create_aux_record(
    tabla: str,
    payload: dict,
    db: Session = Depends(get_db),
    current_user: Usuario = Depends(get_current_user),
):
    user = _resolve_user(current_user)
    if user and is_external_user(user):
        raise HTTPException(status_code=403, detail="Los usuarios externos no pueden crear registros en tablas auxiliares.")
    if tabla not in AUX_TABLES:
        raise HTTPException(status_code=404, detail="Tabla auxiliar no encontrada.")
    
    model = AUX_TABLES[tabla]
    payload = _filter_allowed_columns(model, _parse_aux_payload(payload))
    if tabla == "tasas_y_comisiones":
        _validate_tasas_comisiones_payload(payload)
    try:
        if tabla == "socios":
            nuevo = SocioComercial.create_socio(db=db, **payload)
        else:
            nuevo = model(**payload)
            db.add(nuevo)
        db.commit()
        db.refresh(nuevo)
        return {"status": "success", "id": getattr(nuevo, "id", None)}
    except ValueError as e:
        db.rollback()
        raise HTTPException(status_code=400, detail=str(e))
    except TypeError as e:
        db.rollback()
        raise HTTPException(status_code=400, detail="Los datos ingresados no son válidos (Verifique que los números y las fechas tengan el formato correcto).")
    except IntegrityError as e:
        db.rollback()
        raise HTTPException(status_code=400, detail=f"Error de integridad: Ya existe un registro con esos datos únicos.")
    except Exception as e:
        db.rollback()
        raise HTTPException(status_code=500, detail=str(e))

@router.put("/{tabla}/{record_id}")
def update_aux_record(
    tabla: str,
    record_id: int,
    payload: dict,
    db: Session = Depends(get_db),
    current_user: Usuario = Depends(get_current_user),
):
    user = _resolve_user(current_user)
    if user and is_external_user(user):
        raise HTTPException(status_code=403, detail="Los usuarios externos no pueden editar registros en tablas auxiliares.")
    if tabla not in AUX_TABLES:
        raise HTTPException(status_code=404, detail="Tabla auxiliar no encontrada.")
    
    model = AUX_TABLES[tabla]
    record = db.query(model).filter(model.id == record_id).first()
    if not record:
        raise HTTPException(status_code=404, detail="Registro no encontrado.")
    
    payload = _filter_allowed_columns(model, _parse_aux_payload(payload))

    if tabla == "tasas_y_comisiones":
        _validate_tasas_comisiones_payload(payload, record=record)
        from src.database.models import Credito
        if db.query(Credito).filter(Credito.comision_id == record_id).first():
            # Check if any structural field is being changed
            structural_changes = False
            for key, value in payload.items():
                if key not in ("id", "estado") and hasattr(record, key):
                    current_value = getattr(record, key)
                    # Convert dates and decimals for comparison if needed, or simply compare string representation
                    # Float comparison requires care, so we check string representation or float equivalence
                    if str(current_value) != str(value) and not (isinstance(current_value, float) and float(current_value) == float(value)):
                        # Some decimals from DB might be Decimals, while payload has floats. We convert both to float if possible.
                        try:
                            if float(current_value) != float(value):
                                structural_changes = True
                                break
                        except (TypeError, ValueError):
                            structural_changes = True
                            break
            
            if structural_changes:
                raise HTTPException(
                    status_code=400,
                    detail="No se pueden editar las condiciones de esta Tasa y Comisión porque existen créditos vinculados. Solo está permitido cambiar su Estado a INACTIVA."
                )
    try:
        for key, value in payload.items():
            if hasattr(record, key) and key != "id":
                setattr(record, key, value)
        db.commit()
        db.refresh(record)
        
        if tabla == "socios":
            from src.config import COMPANY_DATA, update_company_env
            if str(record.cuit) == str(COMPANY_DATA.cuit):
                update_company_env(record)

        return {"status": "success", "id": record.id}
    except TypeError as e:
        db.rollback()
        raise HTTPException(status_code=400, detail="Los datos ingresados no son válidos (Verifique que los números y las fechas tengan el formato correcto).")
    except IntegrityError as e:
        db.rollback()
        raise HTTPException(status_code=400, detail="Error de integridad al actualizar: Datos duplicados u otro conflicto.")
    except Exception as e:
        db.rollback()
        raise HTTPException(status_code=500, detail=str(e))

@router.delete("/{tabla}/{record_id}")
def delete_aux_record(
    tabla: str,
    record_id: int,
    db: Session = Depends(get_db),
    current_user: Usuario = Depends(get_current_user),
):
    user = _resolve_user(current_user)
    if user and is_external_user(user):
        raise HTTPException(status_code=403, detail="Los usuarios externos no pueden eliminar registros en tablas auxiliares.")
    if tabla not in AUX_TABLES:
        raise HTTPException(status_code=404, detail="Tabla auxiliar no encontrada.")
    
    model = AUX_TABLES[tabla]
    record = db.query(model).filter(model.id == record_id).first()
    if not record:
        raise HTTPException(status_code=404, detail="Registro no encontrado.")
    
    if tabla == "tasas_y_comisiones":
        from src.database.models import Credito
        if db.query(Credito).filter(Credito.comision_id == record_id).first():
            raise HTTPException(
                status_code=400,
                detail="No se puede eliminar este registro de Tasas y Comisiones porque existen créditos asociados a él."
            )

    try:
        if tabla == "socios":
            from src.database.models.finance.bancos import Banco
            db.query(Banco).filter(Banco.socio_id == record_id).update(
                {"socio_id": None}, synchronize_session=False
            )
            db.flush()
        db.delete(record)
        db.commit()
        return {"status": "success", "message": "Registro eliminado exitosamente."}
    except IntegrityError as e:
        db.rollback()
        raise HTTPException(
            status_code=400, 
            detail="No se puede eliminar este registro porque está siendo utilizado por otros registros en el sistema (restricción de integridad referencial)."
        )
    except Exception as e:
        db.rollback()
        raise HTTPException(status_code=500, detail=str(e))
