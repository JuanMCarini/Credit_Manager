from fastapi import APIRouter, Depends, Query, HTTPException, Path, Body, UploadFile, File
from sqlalchemy.orm import Session, joinedload, selectinload
from sqlalchemy import or_, and_, func, case, false, String, cast
from datetime import date, datetime
from decimal import Decimal, InvalidOperation
import calendar
import math
from typing import Dict, Any, List, Optional

from src.database import get_db
from src.database.models.creditos.creditos import Credito, Cuota, EstadoCredito
from src.database.models.creditos.cobranzas import Cobranza, TipoCobranzaEnum, Proceso, EstadoProcesoEnum
from src.database.models.socios import TasaYComision, Relacion
from src.database.models.cheques import Cheque

# Nuevos imports para Bancos
from src.database.models.finance.bancos import (
    Banco,
    Cuenta,
    Concepto,
    Clasificacion,
    Movimiento,
    CategoriaMovimiento,
    RolSistemaConcepto,
    find_socio_for_banco,
)
from src.api.schemas.bancos import (
    BancoCreate, BancoUpdate, BancoResponse,
    CuentaCreate, CuentaUpdate, CuentaResponse,
    ConceptoCreate, ConceptoUpdate, ConceptoResponse,
    MovimientoCreate, MovimientoUpdate, MovimientoResponse, MovimientoBulkConceptoUpdate,
    MovimientoPaginatedResponse,
    ClasificacionCreate, ClasificacionUpdate, ClasificacionResponse
)
from src.logic.creditos.import_data.bancos import extract_clean_detalle
from src.logic.creditos.import_data.bancos.bica import import_extract as bica_import
from src.logic.creditos.import_data.bancos.santander import import_extract as santander_import
from src.logic.creditos.import_data.bancos.pampa import import_extract as pampa_import

UNCLASSIFIED_CONCEPT_NAMES = ("ingreso no clasificado", "egreso no clasificado")
UNCLASSIFIED_CONCEPT_ROLES = (
    RolSistemaConcepto.INGRESO_NO_CLASIFICADO.value,
    RolSistemaConcepto.EGRESO_NO_CLASIFICADO.value,
)


def _is_unclassified_concepto(concepto: Concepto | None) -> bool:
    if not concepto:
        return True
    if concepto.rol_sistema in UNCLASSIFIED_CONCEPT_ROLES:
        return True
    return (concepto.name or "").strip().lower() in UNCLASSIFIED_CONCEPT_NAMES

PARSERS = {
    'bica': bica_import,
    'santander': santander_import,
    'pampa': pampa_import
}

router = APIRouter(
    prefix="/api/finanzas",
    tags=["Finanzas"]
)

def get_date_range(mes: str) -> tuple[date, date]:
    try:
        year_str, month_str = mes.split('-')
        year = int(year_str)
        month = int(month_str)
        
        start_date = date(year, month, 1)
        _, last_day = calendar.monthrange(year, month)
        end_date = date(year, month, last_day)
        return start_date, end_date
    except Exception:
        raise HTTPException(status_code=400, detail="Formato de mes inválido. Use YYYY-MM")


@router.get("/comisiones/colocacion")
def calcular_colocacion(
    mes: str = Query(..., description="Mes en formato YYYY-MM"),
    db: Session = Depends(get_db)
):
    start_date, end_date = get_date_range(mes)
    
    # agrupacion_clave = (socio_id, plazo)
    socios_summary: Dict[tuple, Dict[str, Any]] = {}

    creditos = db.query(Credito).join(
        TasaYComision, Credito.comision_id == TasaYComision.id
    ).filter(
        Credito.fecha_emision >= start_date,
        Credito.fecha_emision <= end_date,
        Credito.comision_id.isnot(None),
        Credito.estado != EstadoCredito.RECHAZADO,
    ).options(
        joinedload(Credito.comision).joinedload(TasaYComision.socio_originador),
        joinedload(Credito.comision).joinedload(TasaYComision.socio_intermediario)
    ).all()

    for credito in creditos:
        comision = credito.comision
        if not comision:
            continue
            
        plazo = credito.plazo
        
        # Originador
        if comision.socio_originador_id and comision.socio_originador:
            s_id = comision.socio_originador_id
            key = (s_id, plazo)
            if key not in socios_summary:
                socios_summary[key] = {
                    "socio_id": s_id,
                    "razon_social": comision.socio_originador.razon_social,
                    "plazo": plazo,
                    "total_capital": 0.0,
                    "total_colocacion_originador": 0.0,
                    "total_colocacion_intermediario": 0.0,
                    "total_comisiones": 0.0
                }
            
            monto_coloc = float(credito.capital) * float(comision.colocacion_originador)
            socios_summary[key]["total_capital"] += float(credito.capital)
            socios_summary[key]["total_colocacion_originador"] += monto_coloc
            socios_summary[key]["total_comisiones"] += monto_coloc
        
        # Intermediario
        if comision.socio_intermediario_id and comision.socio_intermediario:
            s_id = comision.socio_intermediario_id
            key = (s_id, plazo)
            if key not in socios_summary:
                socios_summary[key] = {
                    "socio_id": s_id,
                    "razon_social": comision.socio_intermediario.razon_social,
                    "plazo": plazo,
                    "total_capital": 0.0,
                    "total_colocacion_originador": 0.0,
                    "total_colocacion_intermediario": 0.0,
                    "total_comisiones": 0.0
                }
            
            monto_coloc = float(credito.capital) * float(comision.colocacion_intermediario)
            socios_summary[key]["total_capital"] += float(credito.capital)
            socios_summary[key]["total_colocacion_intermediario"] += monto_coloc
            socios_summary[key]["total_comisiones"] += monto_coloc

    resultado = [res for res in socios_summary.values() if res["total_comisiones"] > 0]
    resultado.sort(key=lambda x: (x["razon_social"], x["plazo"]))
    return resultado


@router.get("/comisiones/cobranza")
def calcular_cobranza(
    mes: str = Query(..., description="Mes en formato YYYY-MM"),
    db: Session = Depends(get_db)
):
    start_date, end_date = get_date_range(mes)

    # agrupacion_clave = (socio_id, fecha, proceso_id)
    socios_summary: Dict[tuple, Dict[str, Any]] = {}

    cobranzas = db.query(Cobranza).join(
        Cuota, Cobranza.cuota_id == Cuota.id
    ).join(
        Credito, Cuota.credito_id == Credito.id
    ).join(
        TasaYComision, Credito.comision_id == TasaYComision.id
    ).outerjoin(
        Proceso, Cobranza.proceso_id == Proceso.id
    ).filter(
        Cobranza.fecha >= start_date,
        Cobranza.fecha <= end_date,
        Cobranza.tipo_cobranza.notin_([
            TipoCobranzaEnum.BCA.value,
            TipoCobranzaEnum.CNC.value,
            TipoCobranzaEnum.AJUSTE.value
        ]),
        Credito.comision_id.isnot(None),
        Credito.estado != EstadoCredito.RECHAZADO,
        or_(
            Cobranza.proceso_id.is_(None),
            Proceso.estado == EstadoProcesoEnum.COMPLETADO.value
        )
    ).options(
        joinedload(Cobranza.cuota).joinedload(Cuota.credito).joinedload(Credito.comision).joinedload(TasaYComision.socio_originador),
        joinedload(Cobranza.cuota).joinedload(Cuota.credito).joinedload(Credito.comision).joinedload(TasaYComision.socio_intermediario)
    ).all()

    for cobranza in cobranzas:
        if not cobranza.cuota or not cobranza.cuota.credito or not cobranza.cuota.credito.comision:
            continue
            
        comision = cobranza.cuota.credito.comision
        monto_cobrado = float(cobranza.capital) + float(cobranza.interes) + float(cobranza.iva)
        
        fecha_str = cobranza.fecha.isoformat() if cobranza.fecha else ""
        proceso_id = cobranza.proceso_id
        
        added_monto_keys = set()
        
        # Originador
        if comision.socio_originador_id and comision.socio_originador:
            s_id = comision.socio_originador_id
            key = (s_id, fecha_str, proceso_id)
            if key not in socios_summary:
                socios_summary[key] = {
                    "socio_id": s_id,
                    "razon_social": comision.socio_originador.razon_social,
                    "fecha": fecha_str,
                    "proceso_id": proceso_id,
                    "total_monto_cobrado": 0.0,
                    "total_cobranza_originador": 0.0,
                    "total_cobranza_intermediario": 0.0,
                    "total_comisiones": 0.0
                }
            
            monto_cob = monto_cobrado * float(comision.cobranza_originador)
            if key not in added_monto_keys:
                socios_summary[key]["total_monto_cobrado"] += monto_cobrado
                added_monto_keys.add(key)
            socios_summary[key]["total_cobranza_originador"] += monto_cob
            socios_summary[key]["total_comisiones"] += monto_cob
            
        # Intermediario
        if comision.socio_intermediario_id and comision.socio_intermediario:
            s_id = comision.socio_intermediario_id
            key = (s_id, fecha_str, proceso_id)
            if key not in socios_summary:
                socios_summary[key] = {
                    "socio_id": s_id,
                    "razon_social": comision.socio_intermediario.razon_social,
                    "fecha": fecha_str,
                    "proceso_id": proceso_id,
                    "total_monto_cobrado": 0.0,
                    "total_cobranza_originador": 0.0,
                    "total_cobranza_intermediario": 0.0,
                    "total_comisiones": 0.0
                }
                
            monto_cob = monto_cobrado * float(comision.cobranza_intermediario)
            if key not in added_monto_keys:
                socios_summary[key]["total_monto_cobrado"] += monto_cobrado
                added_monto_keys.add(key)
            socios_summary[key]["total_cobranza_intermediario"] += monto_cob
            socios_summary[key]["total_comisiones"] += monto_cob

    resultado = [res for res in socios_summary.values() if res["total_comisiones"] > 0]
    resultado.sort(key=lambda x: (x["razon_social"], x["fecha"]))
    return resultado


@router.get("/comisiones/inversores")
def calcular_comisiones_inversores(
    mes: str = Query(..., description="Mes en formato YYYY-MM"),
):
    """
    Calcula las comisiones de suscripciones de inversores para el mes dado.
    Utiliza src.logic.deuda.comision.calcular() internamente.
    """
    import pandas as pd
    from src.logic.deuda.comision import calcular

    try:
        year_str, month_str = mes.split('-')
        periodo = pd.Period(f"{year_str}-{month_str}", freq="M")
    except Exception:
        raise HTTPException(status_code=400, detail="Formato de mes inválido. Use YYYY-MM")

    try:
        df = calcular(periodo)
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Error al calcular comisiones de inversores: {e}")

    if df.empty:
        return []

    # Reset index (Socio, Serie son el índice del groupby)
    df = df.reset_index()

    # Sanitize: replace NaN / inf
    df = df.fillna(0)

    records = df.to_dict(orient="records")
    return records


# -------------------------------------------------------------------
# Bancos
# -------------------------------------------------------------------
@router.get("/bancos", response_model=List[BancoResponse])
def get_bancos(db: Session = Depends(get_db)):
    return db.query(Banco).all()

@router.post("/bancos", response_model=BancoResponse)
def create_banco(banco: BancoCreate, db: Session = Depends(get_db)):
    db_banco = Banco(**banco.model_dump())
    db.add(db_banco)
    db.flush()
    if db_banco.socio_id is None:
        find_socio_for_banco(db, db_banco)
    db.commit()
    db.refresh(db_banco)
    return db_banco

@router.put("/bancos/{banco_id}", response_model=BancoResponse)
def update_banco(banco_id: int, banco: BancoUpdate, db: Session = Depends(get_db)):
    db_banco = db.query(Banco).filter(Banco.id == banco_id).first()
    if not db_banco:
        raise HTTPException(status_code=404, detail="Banco no encontrado")
    for key, value in banco.model_dump(exclude_unset=True).items():
        setattr(db_banco, key, value)
    if db_banco.socio_id is None:
        find_socio_for_banco(db, db_banco)
    db.commit()
    db.refresh(db_banco)
    return db_banco

@router.delete("/bancos/{banco_id}")
def delete_banco(banco_id: int, db: Session = Depends(get_db)):
    db_banco = db.query(Banco).filter(Banco.id == banco_id).first()
    if not db_banco:
        raise HTTPException(status_code=404, detail="Banco no encontrado")
    db.delete(db_banco)
    db.commit()
    return {"message": "Banco eliminado correctamente"}

# -------------------------------------------------------------------
# Cuentas
# -------------------------------------------------------------------
@router.get("/cuentas", response_model=List[CuentaResponse])
def get_cuentas(db: Session = Depends(get_db)):
    cuentas = db.query(Cuenta).options(joinedload(Cuenta.banco)).all()
    # Pydantic will pull properties `saldo`, `saldo_fci`, `saldo_plazo_fijo` via from_attributes
    return cuentas

@router.get("/cuentas/{cuenta_id}/kpis")
def get_cuenta_kpis(
    cuenta_id: int, 
    fecha_desde: Optional[date] = None,
    fecha_hasta: Optional[date] = None,
    db: Session = Depends(get_db)
):
    cuenta = db.query(Cuenta).filter(Cuenta.id == cuenta_id).first()
    if not cuenta:
        raise HTTPException(status_code=404, detail="Cuenta no encontrada")
    
    # Calcular según rango de fechas manualmente desde BD
    query = db.query(Movimiento).join(Concepto).filter(Movimiento.cuenta_id == cuenta_id)
    if fecha_desde:
        query = query.filter(Movimiento.fecha >= fecha_desde)
    if fecha_hasta:
        query = query.filter(Movimiento.fecha <= fecha_hasta)
        
    movs = query.order_by(Movimiento.fecha, Movimiento.id).all()
    
    saldo = 0.0
    saldo_fci = 0.0
    saldo_pf = 0.0
    
    for m in movs:
        cat = m.concepto.tipo_movimiento
        monto = float(m.monto)
        
        # Saldo
        if cat in (CategoriaMovimiento.INGRESO, CategoriaMovimiento.RESCATE_FCI, CategoriaMovimiento.PLAZO_FIJO_EGRESOS):
            saldo += monto
        elif cat in (CategoriaMovimiento.EGRESO, CategoriaMovimiento.SUSCRIPCION_FCI, CategoriaMovimiento.PLAZO_FIJO_INGRESOS):
            saldo -= monto
            
        # FCI
        if cat == CategoriaMovimiento.SUSCRIPCION_FCI:
            saldo_fci += monto
        elif cat == CategoriaMovimiento.RESCATE_FCI:
            saldo_fci -= monto
        saldo_fci = max(0.0, saldo_fci)
            
        # PF
        if cat == CategoriaMovimiento.PLAZO_FIJO_INGRESOS:
            saldo_pf += monto
        elif cat == CategoriaMovimiento.PLAZO_FIJO_EGRESOS:
            saldo_pf -= monto
        saldo_pf = max(0.0, saldo_pf)

    return {
        "saldo": round(saldo, 2),
        "saldo_fci": round(saldo_fci, 2),
        "saldo_plazo_fijo": round(saldo_pf, 2),
        "fecha_desde": fecha_desde,
        "fecha_hasta": fecha_hasta
    }

@router.post("/cuentas", response_model=CuentaResponse)
def create_cuenta(cuenta: CuentaCreate, db: Session = Depends(get_db)):
    from sqlalchemy.exc import IntegrityError
    db_cuenta = Cuenta(**cuenta.model_dump())
    db.add(db_cuenta)
    try:
        db.flush()
        banco = db.query(Banco).filter(Banco.id == db_cuenta.banco_id).first()
        if banco and not banco.socio_id:
            find_socio_for_banco(db, banco)
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=400, detail="Ya existe una cuenta con ese nombre, CBU o Alias.")
    db.refresh(db_cuenta)
    return db_cuenta

@router.put("/cuentas/{cuenta_id}", response_model=CuentaResponse)
def update_cuenta(cuenta_id: int, cuenta: CuentaUpdate, db: Session = Depends(get_db)):
    from sqlalchemy.exc import IntegrityError
    db_cuenta = db.query(Cuenta).filter(Cuenta.id == cuenta_id).first()
    if not db_cuenta:
        raise HTTPException(status_code=404, detail="Cuenta no encontrada")
    for key, value in cuenta.model_dump(exclude_unset=True).items():
        setattr(db_cuenta, key, value)
    try:
        db.flush()
        banco = db.query(Banco).filter(Banco.id == db_cuenta.banco_id).first()
        if banco and not banco.socio_id:
            find_socio_for_banco(db, banco)
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=400, detail="Ya existe una cuenta con ese nombre, CBU o Alias.")
    db.refresh(db_cuenta)
    return db_cuenta

@router.delete("/cuentas/{cuenta_id}")
def delete_cuenta(cuenta_id: int, db: Session = Depends(get_db)):
    db_cuenta = db.query(Cuenta).filter(Cuenta.id == cuenta_id).first()
    if not db_cuenta:
        raise HTTPException(status_code=404, detail="Cuenta no encontrada")
    db.delete(db_cuenta)
    db.commit()
    return {"message": "Cuenta eliminada correctamente"}

@router.post("/cuentas/{cuenta_id}/importar-extracto")
def importar_extracto(
    cuenta_id: int, 
    file: UploadFile = File(...),
    db: Session = Depends(get_db)
):
    # Verify account exists
    cuenta = db.query(Cuenta).filter(Cuenta.id == cuenta_id).first()
    if not cuenta:
        raise HTTPException(status_code=404, detail="Cuenta no encontrada")
    
    if not file.filename.endswith((".xls", ".xlsx", ".csv")):
        raise HTTPException(status_code=400, detail="El archivo debe ser Excel (.xlsx, .xls) o CSV (.csv)")

    if not cuenta.banco.parser_type or cuenta.banco.parser_type == 'none':
        raise HTTPException(status_code=400, detail="El banco de esta cuenta no soporta importación automática de extractos.")
        
    parser_func = PARSERS.get(cuenta.banco.parser_type.lower())
    if not parser_func:
        raise HTTPException(status_code=400, detail=f"Parser '{cuenta.banco.parser_type}' no está soportado.")

    try:
        # Pass the spooled temporary file directly to Pandas
        df = parser_func(file.file, cuenta_id)
        # Note: import_extract already commits new movimientos
        return {"message": "Extracto importado exitosamente", "filas_procesadas": len(df)}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


# -------------------------------------------------------------------
# Conceptos
# -------------------------------------------------------------------
@router.get("/conceptos", response_model=List[ConceptoResponse])
def get_conceptos(db: Session = Depends(get_db)):
    return db.query(Concepto).options(joinedload(Concepto.clasificacion)).all()

@router.post("/conceptos", response_model=ConceptoResponse)
def create_concepto(concepto: ConceptoCreate, db: Session = Depends(get_db)):
    db_concepto = Concepto(**concepto.model_dump())
    db.add(db_concepto)
    db.commit()
    db.refresh(db_concepto)
    return db_concepto

@router.put("/conceptos/{concepto_id}", response_model=ConceptoResponse)
def update_concepto(concepto_id: int, concepto: ConceptoUpdate, db: Session = Depends(get_db)):
    db_concepto = db.query(Concepto).filter(Concepto.id == concepto_id).first()
    if not db_concepto:
        raise HTTPException(status_code=404, detail="Concepto no encontrado")
    for key, value in concepto.model_dump(exclude_unset=True).items():
        setattr(db_concepto, key, value)
    db.commit()
    db.refresh(db_concepto)
    return db_concepto

@router.delete("/conceptos/{concepto_id}")
def delete_concepto(concepto_id: int, db: Session = Depends(get_db)):
    db_concepto = db.query(Concepto).filter(Concepto.id == concepto_id).first()
    if not db_concepto:
        raise HTTPException(status_code=404, detail="Concepto no encontrado")
    
    if getattr(db_concepto, 'is_system', False):
        raise HTTPException(status_code=400, detail="No se puede eliminar un concepto de sistema")
        
    db.delete(db_concepto)
    db.commit()
    return {"message": "Concepto eliminado correctamente"}

# -------------------------------------------------------------------
# Clasificaciones
# -------------------------------------------------------------------
@router.get("/clasificaciones", response_model=List[ClasificacionResponse])
def get_clasificaciones(db: Session = Depends(get_db)):
    return db.query(Clasificacion).all()

@router.post("/clasificaciones", response_model=ClasificacionResponse)
def create_clasificacion(clasificacion: ClasificacionCreate, db: Session = Depends(get_db)):
    db_clasificacion = Clasificacion(**clasificacion.model_dump())
    db.add(db_clasificacion)
    db.commit()
    db.refresh(db_clasificacion)
    return db_clasificacion

@router.put("/clasificaciones/{clasificacion_id}", response_model=ClasificacionResponse)
def update_clasificacion(clasificacion_id: int, clasificacion: ClasificacionUpdate, db: Session = Depends(get_db)):
    db_clasificacion = db.query(Clasificacion).filter(Clasificacion.id == clasificacion_id).first()
    if not db_clasificacion:
        raise HTTPException(status_code=404, detail="Clasificacion no encontrada")
    for key, value in clasificacion.model_dump(exclude_unset=True).items():
        setattr(db_clasificacion, key, value)
    db.commit()
    db.refresh(db_clasificacion)
    return db_clasificacion

@router.delete("/clasificaciones/{clasificacion_id}")
def delete_clasificacion(clasificacion_id: int, db: Session = Depends(get_db)):
    db_clasificacion = db.query(Clasificacion).filter(Clasificacion.id == clasificacion_id).first()
    if not db_clasificacion:
        raise HTTPException(status_code=404, detail="Clasificacion no encontrada")
    db.delete(db_clasificacion)
    db.commit()
    return {"message": "Clasificacion eliminada correctamente"}

# -------------------------------------------------------------------
# Movimientos
# -------------------------------------------------------------------
from src.database.models.finance.comprobantes import CancelacionComprobante

EMPTY_FILTER_VALUE = "__EMPTY__"
INGRESO_CATS = (
    CategoriaMovimiento.INGRESO,
    CategoriaMovimiento.RESCATE_FCI,
    CategoriaMovimiento.PLAZO_FIJO_EGRESOS,
)
EGRESO_CATS = (
    CategoriaMovimiento.EGRESO,
    CategoriaMovimiento.SUSCRIPCION_FCI,
    CategoriaMovimiento.PLAZO_FIJO_INGRESOS,
)
IS_INGRESO_COND = and_(Movimiento.concepto_id.isnot(None), Concepto.tipo_movimiento.in_(INGRESO_CATS))
IS_EGRESO_COND = or_(Movimiento.concepto_id.is_(None), Concepto.tipo_movimiento.in_(EGRESO_CATS))


def _parse_csv_tokens(raw: Optional[str]) -> List[str]:
    if not raw:
        return []
    return [t.strip() for t in raw.split(",") if t.strip()]


def _to_decimal_bound(val: Optional[float]) -> Optional[Decimal]:
    if val is None:
        return None
    if not math.isfinite(val):
        raise ValueError("Non-finite bound")
    return Decimal(str(val))


def _build_movimientos_query(
    db: Session,
    *,
    exclude: Optional[str] = None,
    cuenta_id: Optional[int] = None,
    fecha_desde: Optional[date] = None,
    fecha_hasta: Optional[date] = None,
    fechas: Optional[str] = None,
    concepto_id: Optional[int] = None,
    concepto_nombre: Optional[str] = None,
    clasificacion_nombre: Optional[str] = None,
    nro_comprobante: Optional[str] = None,
    descripcion: Optional[str] = None,
    info_adicional: Optional[str] = None,
    ingreso_min: Optional[float] = None,
    ingreso_max: Optional[float] = None,
    egreso_min: Optional[float] = None,
    egreso_max: Optional[float] = None,
    ingreso_str: Optional[str] = None,
    egreso_str: Optional[str] = None,
):
    query = (
        db.query(Movimiento)
        .outerjoin(Concepto, Movimiento.concepto_id == Concepto.id)
        .outerjoin(Clasificacion, Concepto.clasificacion_id == Clasificacion.id)
    )

    if cuenta_id is not None:
        query = query.filter(Movimiento.cuenta_id == cuenta_id)
    if fecha_desde is not None:
        query = query.filter(Movimiento.fecha >= fecha_desde)
    if fecha_hasta is not None:
        query = query.filter(Movimiento.fecha <= fecha_hasta)
    if concepto_id is not None:
        query = query.filter(Movimiento.concepto_id == concepto_id)

    if exclude != "fechas" and fechas and fechas.strip():
        tokens = _parse_csv_tokens(fechas)
        if tokens:
            has_empty = EMPTY_FILTER_VALUE in tokens
            parsed_dates = []
            for tok in tokens:
                if tok == EMPTY_FILTER_VALUE:
                    continue
                try:
                    parsed_dates.append(datetime.strptime(tok, "%Y-%m-%d").date())
                except ValueError:
                    pass
            conds = []
            if has_empty:
                conds.append(Movimiento.fecha.is_(None))
            if parsed_dates:
                conds.append(Movimiento.fecha.in_(parsed_dates))
            query = query.filter(or_(*conds)) if conds else query.filter(false())

    if exclude != "concepto" and concepto_nombre and concepto_nombre.strip():
        tokens = _parse_csv_tokens(concepto_nombre)
        if tokens:
            has_empty = EMPTY_FILTER_VALUE in tokens
            names = [t for t in tokens if t != EMPTY_FILTER_VALUE]
            conds = []
            if has_empty:
                conds.append(
                    or_(
                        Movimiento.concepto_id.is_(None),
                        Concepto.name.is_(None),
                        func.trim(Concepto.name) == "",
                    )
                )
            if names:
                conds.append(Concepto.name.in_(names))
            query = query.filter(or_(*conds)) if conds else query.filter(false())

    if exclude != "clasificacion" and clasificacion_nombre and clasificacion_nombre.strip():
        tokens = _parse_csv_tokens(clasificacion_nombre)
        if tokens:
            has_empty = EMPTY_FILTER_VALUE in tokens
            names = [t for t in tokens if t != EMPTY_FILTER_VALUE]
            conds = []
            if has_empty:
                conds.append(
                    or_(
                        Movimiento.concepto_id.is_(None),
                        Concepto.clasificacion_id.is_(None),
                        Clasificacion.name.is_(None),
                        func.trim(Clasificacion.name) == "",
                    )
                )
            if names:
                conds.append(Clasificacion.name.in_(names))
            query = query.filter(or_(*conds)) if conds else query.filter(false())

    if exclude != "nro_comprobante" and nro_comprobante and nro_comprobante.strip():
        raw_val = nro_comprobante.strip()
        if raw_val == EMPTY_FILTER_VALUE:
            query = query.filter(or_(Movimiento.nro_comprobante.is_(None), func.trim(Movimiento.nro_comprobante) == ""))
        else:
            query = query.filter(Movimiento.nro_comprobante.ilike(f"%{raw_val}%"))

    if exclude != "descripcion" and descripcion and descripcion.strip():
        raw_val = descripcion.strip()
        if raw_val == EMPTY_FILTER_VALUE:
            query = query.filter(or_(Movimiento.descripcion.is_(None), func.trim(Movimiento.descripcion) == ""))
        else:
            query = query.filter(Movimiento.descripcion.ilike(f"%{raw_val}%"))

    if exclude != "info_adicional" and info_adicional and info_adicional.strip():
        raw_val = info_adicional.strip()
        if raw_val == EMPTY_FILTER_VALUE:
            query = query.filter(or_(Movimiento.info_adicional.is_(None), func.trim(Movimiento.info_adicional) == ""))
        else:
            query = query.filter(Movimiento.info_adicional.ilike(f"%{raw_val}%"))

    if ingreso_min is not None or ingreso_max is not None:
        query = query.filter(IS_INGRESO_COND)
        try:
            if ingreso_min is not None:
                query = query.filter(Movimiento.monto >= _to_decimal_bound(ingreso_min))
            if ingreso_max is not None:
                query = query.filter(Movimiento.monto <= _to_decimal_bound(ingreso_max))
        except (ValueError, InvalidOperation):
            query = query.filter(false())

    if egreso_min is not None or egreso_max is not None:
        query = query.filter(IS_EGRESO_COND)
        try:
            if egreso_min is not None:
                query = query.filter(Movimiento.monto >= _to_decimal_bound(egreso_min))
            if egreso_max is not None:
                query = query.filter(Movimiento.monto <= _to_decimal_bound(egreso_max))
        except (ValueError, InvalidOperation):
            query = query.filter(false())

    if ingreso_str and ingreso_str.strip():
        query = query.filter(IS_INGRESO_COND, cast(Movimiento.monto, String).ilike(f"%{ingreso_str.strip()}%"))

    if egreso_str and egreso_str.strip():
        query = query.filter(IS_EGRESO_COND, cast(Movimiento.monto, String).ilike(f"%{egreso_str.strip()}%"))

    return query


@router.get("/movimientos", response_model=MovimientoPaginatedResponse)
def get_movimientos(
    skip: int = 0,
    limit: int = 1000,
    cuenta_id: Optional[int] = None,
    fecha_desde: Optional[date] = None,
    fecha_hasta: Optional[date] = None,
    fechas: Optional[str] = None,
    concepto_id: Optional[int] = None,
    concepto_nombre: Optional[str] = None,
    clasificacion_nombre: Optional[str] = None,
    nro_comprobante: Optional[str] = None,
    descripcion: Optional[str] = None,
    info_adicional: Optional[str] = None,
    ingreso_min: Optional[float] = None,
    ingreso_max: Optional[float] = None,
    egreso_min: Optional[float] = None,
    egreso_max: Optional[float] = None,
    ingreso_str: Optional[str] = None,
    egreso_str: Optional[str] = None,
    sort_by: Optional[str] = None,
    sort_dir: Optional[str] = None,
    db: Session = Depends(get_db)
):
    filter_kwargs = dict(
        cuenta_id=cuenta_id,
        fecha_desde=fecha_desde,
        fecha_hasta=fecha_hasta,
        fechas=fechas,
        concepto_id=concepto_id,
        concepto_nombre=concepto_nombre,
        clasificacion_nombre=clasificacion_nombre,
        nro_comprobante=nro_comprobante,
        descripcion=descripcion,
        info_adicional=info_adicional,
        ingreso_min=ingreso_min,
        ingreso_max=ingreso_max,
        egreso_min=egreso_min,
        egreso_max=egreso_max,
        ingreso_str=ingreso_str,
        egreso_str=egreso_str,
    )

    # Cascading available options (excluding self)
    raw_dates = [
        r[0]
        for r in _build_movimientos_query(db, exclude="fechas", **filter_kwargs)
        .with_entities(Movimiento.fecha)
        .distinct()
        .all()
    ]
    has_empty_dates = any(d is None for d in raw_dates)
    available_dates = ([EMPTY_FILTER_VALUE] if has_empty_dates else []) + sorted(
        {d.isoformat() for d in raw_dates if d is not None}
    )

    raw_conceptos = [
        r[0]
        for r in _build_movimientos_query(db, exclude="concepto", **filter_kwargs)
        .with_entities(Concepto.name)
        .distinct()
        .all()
    ]
    has_empty_conceptos = any(c is None or not str(c).strip() for c in raw_conceptos)
    available_conceptos = ([EMPTY_FILTER_VALUE] if has_empty_conceptos else []) + sorted(
        {str(c) for c in raw_conceptos if c is not None and str(c).strip()},
        key=lambda s: s.lower(),
    )

    raw_clasificaciones = [
        r[0]
        for r in _build_movimientos_query(db, exclude="clasificacion", **filter_kwargs)
        .with_entities(Clasificacion.name)
        .distinct()
        .all()
    ]
    has_empty_clasificaciones = any(c is None or not str(c).strip() for c in raw_clasificaciones)
    available_clasificaciones = ([EMPTY_FILTER_VALUE] if has_empty_clasificaciones else []) + sorted(
        {str(c) for c in raw_clasificaciones if c is not None and str(c).strip()},
        key=lambda s: s.lower(),
    )

    has_empty_nro_comprobante = (
        _build_movimientos_query(db, exclude="nro_comprobante", **filter_kwargs)
        .filter(or_(Movimiento.nro_comprobante.is_(None), func.trim(Movimiento.nro_comprobante) == ""))
        .with_entities(Movimiento.id)
        .limit(1)
        .first()
        is not None
    )
    has_empty_descripcion = (
        _build_movimientos_query(db, exclude="descripcion", **filter_kwargs)
        .filter(or_(Movimiento.descripcion.is_(None), func.trim(Movimiento.descripcion) == ""))
        .with_entities(Movimiento.id)
        .limit(1)
        .first()
        is not None
    )
    has_empty_info_adicional = (
        _build_movimientos_query(db, exclude="info_adicional", **filter_kwargs)
        .filter(or_(Movimiento.info_adicional.is_(None), func.trim(Movimiento.info_adicional) == ""))
        .with_entities(Movimiento.id)
        .limit(1)
        .first()
        is not None
    )

    main_query = _build_movimientos_query(db, exclude=None, **filter_kwargs)
    total = main_query.with_entities(func.count(Movimiento.id)).scalar() or 0

    sort_map = {
        "fecha": Movimiento.fecha,
        "concepto": func.lower(func.nullif(func.trim(Concepto.name), "")),
        "clasificacion": func.lower(func.nullif(func.trim(Clasificacion.name), "")),
        "nro_comprobante": func.lower(func.nullif(func.trim(Movimiento.nro_comprobante), "")),
        "descripcion": func.lower(func.nullif(func.trim(Movimiento.descripcion), "")),
        "info_adicional": func.lower(func.nullif(func.trim(Movimiento.info_adicional), "")),
        "ingreso": case((IS_INGRESO_COND, Movimiento.monto), else_=None),
        "egreso": case((IS_EGRESO_COND, Movimiento.monto), else_=None),
    }

    items_query = main_query.options(
        joinedload(Movimiento.concepto).joinedload(Concepto.clasificacion),
        joinedload(Movimiento.cuenta).joinedload(Cuenta.banco),
        selectinload(Movimiento.cheques),
    )

    sort_col = sort_map.get(sort_by) if sort_by else None
    if sort_col is not None:
        order_expr = sort_col.desc().nulls_last() if (sort_dir or "").lower() == "desc" else sort_col.asc().nulls_last()
        items_query = items_query.order_by(order_expr, Movimiento.id.desc())
    else:
        items_query = items_query.order_by(Movimiento.fecha.desc(), Movimiento.id.desc())

    if limit == -1:
        res = items_query.all()
    else:
        res = items_query.offset(skip).limit(limit).all()

    if res:
        mov_ids = [m.id for m in res]
        cancelaciones_sum = db.query(
            CancelacionComprobante.movimiento_id,
            func.sum(CancelacionComprobante.importe).label("total_asignado")
        ).filter(CancelacionComprobante.movimiento_id.in_(mov_ids)) \
         .group_by(CancelacionComprobante.movimiento_id).all()

        asignados_dict = {c[0]: float(c[1]) for c in cancelaciones_sum}

        for mov in res:
            mov.monto_asignado = asignados_dict.get(mov.id, 0.0)
            mov.saldo_disponible = round(abs(float(mov.monto)) - mov.monto_asignado, 2)

    return {
        "items": res,
        "total": total,
        "available_dates": available_dates,
        "available_conceptos": available_conceptos,
        "available_clasificaciones": available_clasificaciones,
        "has_empty_nro_comprobante": has_empty_nro_comprobante,
        "has_empty_descripcion": has_empty_descripcion,
        "has_empty_info_adicional": has_empty_info_adicional,
    }

@router.post("/movimientos", response_model=MovimientoResponse)
def create_movimiento(movimiento: MovimientoCreate, db: Session = Depends(get_db)):
    db_mov = Movimiento(**movimiento.model_dump())
    db.add(db_mov)
    db.commit()
    db.refresh(db_mov)
    return db_mov

@router.put("/movimientos/bulk-concepto")
def update_movimiento_bulk(data: MovimientoBulkConceptoUpdate, db: Session = Depends(get_db)):
    concepto = db.query(Concepto).filter(Concepto.id == data.concepto_id).first()
    if not concepto:
        raise HTTPException(status_code=404, detail="Concepto no encontrado")
        
    update_data = {"concepto_id": data.concepto_id}
        
    updated_count = db.query(Movimiento).filter(Movimiento.id.in_(data.movimiento_ids)).update(
        update_data, synchronize_session=False
    )

    if data.guardar_relacion and not _is_unclassified_concepto(concepto) and data.movimiento_ids:
        movs = (
            db.query(Movimiento)
            .options(joinedload(Movimiento.cuenta).joinedload(Cuenta.banco))
            .filter(Movimiento.id.in_(data.movimiento_ids))
            .all()
        )
        seen_pairs = set()
        for mov in movs:
            if not mov.descripcion or not mov.cuenta or not mov.cuenta.banco:
                continue
            detalle = extract_clean_detalle(mov.descripcion)
            if not detalle:
                continue
            socio = find_socio_for_banco(db, mov.cuenta.banco)
            if not socio:
                continue
            pair = (socio.id, detalle)
            if pair in seen_pairs:
                continue
            seen_pairs.add(pair)
            Relacion.add_single_mapping(
                socio_id=socio.id,
                tabla="conceptos",
                id_local=data.concepto_id,
                id_foraneo=detalle,
                db=db,
                update_if_exists=True,
            )

    db.commit()
    return {"message": f"Se actualizaron {updated_count} movimientos correctamente"}

@router.put("/movimientos/{movimiento_id}", response_model=MovimientoResponse)
def update_movimiento(movimiento_id: int, movimiento: MovimientoUpdate, db: Session = Depends(get_db)):
    db_mov = db.query(Movimiento).filter(Movimiento.id == movimiento_id).first()
    if not db_mov:
        raise HTTPException(status_code=404, detail="Movimiento no encontrado")
    update_fields = movimiento.model_dump(
        exclude_unset=True,
        exclude={"guardar_relacion", "detalle_foraneo"},
    )
    for key, value in update_fields.items():
        setattr(db_mov, key, value)
    db.commit()
    db.refresh(db_mov)

    if movimiento.guardar_relacion and db_mov.concepto_id:
        concepto = db.query(Concepto).filter(Concepto.id == db_mov.concepto_id).first()
        if concepto and not _is_unclassified_concepto(concepto):
            detalle = (movimiento.detalle_foraneo or extract_clean_detalle(db_mov.descripcion) or "").strip()
            cuenta = db.query(Cuenta).options(joinedload(Cuenta.banco)).filter(Cuenta.id == db_mov.cuenta_id).first()
            if detalle and cuenta and cuenta.banco:
                socio = find_socio_for_banco(db, cuenta.banco)
                if socio:
                    Relacion.add_single_mapping(
                        socio_id=socio.id,
                        tabla="conceptos",
                        id_local=db_mov.concepto_id,
                        id_foraneo=detalle,
                        db=db,
                        update_if_exists=True,
                    )
                    db.refresh(db_mov)

    return db_mov

@router.delete("/movimientos/{movimiento_id}")
def delete_movimiento(movimiento_id: int, db: Session = Depends(get_db)):
    db_mov = db.query(Movimiento).filter(Movimiento.id == movimiento_id).first()
    if not db_mov:
        raise HTTPException(status_code=404, detail="Movimiento no encontrado")
    db.delete(db_mov)
    db.commit()
    return {"message": "Movimiento eliminado correctamente"}


@router.get("/kpis-globales")
def get_kpis_globales(
    fecha_desde: Optional[date] = None,
    fecha_hasta: Optional[date] = None,
    db: Session = Depends(get_db)
):
    # 1. Saldos Acumulados (ignorando fecha_desde)
    query_saldos = db.query(Movimiento).join(Concepto)
    if fecha_hasta:
        query_saldos = query_saldos.filter(Movimiento.fecha <= fecha_hasta)
        
    movs_saldos = query_saldos.all()
    
    saldo = 0.0
    saldo_fci = 0.0
    saldo_pf = 0.0
    
    for m in movs_saldos:
        cat = m.concepto.tipo_movimiento
        monto = float(m.monto)
        if cat in (CategoriaMovimiento.INGRESO, CategoriaMovimiento.RESCATE_FCI, CategoriaMovimiento.PLAZO_FIJO_EGRESOS):
            saldo += monto
        elif cat in (CategoriaMovimiento.EGRESO, CategoriaMovimiento.SUSCRIPCION_FCI, CategoriaMovimiento.PLAZO_FIJO_INGRESOS):
            saldo -= monto
            
        if cat == CategoriaMovimiento.SUSCRIPCION_FCI:
            saldo_fci += monto
        elif cat == CategoriaMovimiento.RESCATE_FCI:
            saldo_fci -= monto
            
        if cat == CategoriaMovimiento.PLAZO_FIJO_INGRESOS:
            saldo_pf += monto
        elif cat == CategoriaMovimiento.PLAZO_FIJO_EGRESOS:
            saldo_pf -= monto

    # 2. Flujo del Período (aplicando fecha_desde y fecha_hasta)
    query_flujo = db.query(Movimiento).join(Concepto)
    if fecha_desde:
        query_flujo = query_flujo.filter(Movimiento.fecha >= fecha_desde)
    if fecha_hasta:
        query_flujo = query_flujo.filter(Movimiento.fecha <= fecha_hasta)
        
    movs_flujo = query_flujo.all()
    
    ingresos = 0.0
    egresos = 0.0
    
    for m in movs_flujo:
        cat = m.concepto.tipo_movimiento
        monto = float(m.monto)
        if cat in (CategoriaMovimiento.INGRESO, CategoriaMovimiento.RESCATE_FCI, CategoriaMovimiento.PLAZO_FIJO_EGRESOS):
            ingresos += monto
        elif cat in (CategoriaMovimiento.EGRESO, CategoriaMovimiento.SUSCRIPCION_FCI, CategoriaMovimiento.PLAZO_FIJO_INGRESOS):
            egresos += monto

    return {
        "saldo": round(saldo, 2),
        "saldo_fci": round(max(0.0, saldo_fci), 2),
        "saldo_plazo_fijo": round(max(0.0, saldo_pf), 2),
        "ingresos_periodo": round(ingresos, 2),
        "egresos_periodo": round(egresos, 2),
        "flujo_neto": round(ingresos - egresos, 2),
        "fecha_desde": fecha_desde,
        "fecha_hasta": fecha_hasta
    }

