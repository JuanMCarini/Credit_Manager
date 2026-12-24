from typing import Any, Dict, List, Optional
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session, joinedload
from sqlalchemy.exc import IntegrityError
from sqlalchemy import or_

from src.database import (
    get_db,
    Cliente,
    Credito,
    Cuota,
    EstadoCredito,
    EstadoClienteEnum,
    EstadoCuota,
    HistorialEstadoCliente,
    HistorialEstadoCredito,
)
from src.database.models import (
    SocioComercial,
    ESTADOS_PRE_APROBACION_VALUES,
    RepetAuditLog,
    RiesgoCliente,
)
from src.database.models.creditos.clientes import Referido
from src.database.models.creditos.perfil_trans import PerfilTransaccional
from src.api.schemas.clientes import ClienteCreate, HistorialEstadoClienteOut
from src.api.dependencies.auth import get_current_user
from src.database.models.auth import Usuario
from src.services.estado_audit import registrar_cambio_estado_cliente, registrar_cambio_estado_credito
from src.services.external_scope import apply_cliente_scope, assert_can_access_socio, is_external_user

router = APIRouter(prefix="/api/v1/clientes", tags=["Clientes"])


def _resolve_user(current_user: Any) -> Optional[Usuario]:
    return current_user if isinstance(current_user, Usuario) else None

@router.post("")
def create_cliente(
    cliente_data: ClienteCreate,
    db: Session = Depends(get_db),
    current_user: Usuario = Depends(get_current_user)
) -> Dict[str, Any]:
    try:
        data = cliente_data.model_dump(exclude_unset=True)
        referidos_data = data.pop("referidos", [])
        motivo_estado = data.pop("motivo_estado", None)
        nuevo_cliente = Cliente(**data)
        for ref in referidos_data:
            nuevo_cliente.referidos.append(Referido(**ref))

        db.add(nuevo_cliente)
        db.flush()

        # Screening RePET automatizado
        from src.services.repet import screen_person, sync_repet_data
        import asyncio
        import logging
        logger = logging.getLogger(__name__)
        user = _resolve_user(current_user)
        full_name = f"{nuevo_cliente.nombre} {nuevo_cliente.apellido}"
        try:
            # Screening contra base local RePET (sincronizada en background)
            repet_result = screen_person(
                db,
                full_name=full_name,
                cuil_cliente=nuevo_cliente.cuil,
                user_id=user.id if user else None,
                commit=False,
            )
            if repet_result.get("status") == "ALERT":
                nuevo_cliente.repet = True
        except Exception as e:
            logger.error(f"Error interno en screening RePET (alta cliente): {str(e)}")
            # Permitimos que continúe y se complete manualmente si hubo falla del servicio

        # Registrar estado inicial en historial
        registrar_cambio_estado_cliente(
            db=db,
            cliente=nuevo_cliente,
            nuevo_estado=nuevo_cliente.estado or EstadoClienteEnum.ACTIVO,
            usuario_id=user.id if user else None,
            origen="ALTA_CLIENTE",
            motivo=motivo_estado or "Alta inicial de cliente",
            forzar_registro=True
        )
        db.commit()
        db.refresh(nuevo_cliente)

        return {"status": "success", "message": "Cliente creado exitosamente", "cuil": nuevo_cliente.cuil, "repet": nuevo_cliente.repet}
    except IntegrityError as e:
        db.rollback()
        error_msg = str(e.orig).lower()
        if "foreign key" in error_msg:
            raise HTTPException(status_code=400, detail="El ID de Provincia o Empleador ingresado no existe en la base de datos.")
        elif "unique" in error_msg:
            raise HTTPException(status_code=400, detail="Error de integridad. El CUIL o Documento ingresado ya está registrado.")
        else:
            raise HTTPException(status_code=400, detail=f"Error de base de datos: {str(e.orig)}")
    except ValueError as e:
        db.rollback()
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        db.rollback()
        raise HTTPException(status_code=500, detail=str(e))

@router.get("")
def get_clientes_list(
    skip: int = 0,
    limit: int = 1000,
    cuil: Optional[str] = None,
    documento: Optional[str] = None,
    apellido: Optional[str] = None,
    nombre: Optional[str] = None,
    estado: Optional[str] = None,
    mail: Optional[str] = None,
    telefono: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user: Usuario = Depends(get_current_user),
):
    user = _resolve_user(current_user)
    query = db.query(Cliente).options(
        joinedload(Cliente.provincia), 
        joinedload(Cliente.empleador),
        joinedload(Cliente.nacionalidad)
    )
    if user:
        query = apply_cliente_scope(query, db, user)

    if cuil:
        query = query.filter(Cliente.cuil.like(f"%{cuil}%"))
    if documento:
        query = query.filter(Cliente.documento.like(f"%{documento}%"))
    if apellido:
        query = query.filter(Cliente.apellido.ilike(f"%{apellido}%"))
    if nombre:
        query = query.filter(Cliente.nombre.ilike(f"%{nombre}%"))
    if estado:
        estados = estado.split(",")
        query = query.filter(Cliente.estado.in_(estados))
    if mail:
        query = query.filter(Cliente.mail.ilike(f"%{mail}%"))
    if telefono:
        query = query.filter(
            or_(
                Cliente.telefono.like(f"%{telefono}%"),
                Cliente.telefono_2.like(f"%{telefono}%")
            )
        )

    total = query.count()
    clientes = query.order_by(Cliente.cuil.desc()).offset(skip).limit(limit).all()
    result = []
    for c in clientes:
        prov = c.provincia.nombre if c.provincia else "-"
        emp = c.empleador.razon_social if c.empleador else "-"
        result.append({
            "CUIL": c.cuil,
            "Documento": c.documento,
            "Apellido y Nombre": f"{c.apellido}, {c.nombre}" if c.apellido and c.nombre else (c.apellido or c.nombre),
            "Apellido": c.apellido or "-",
            "Nombre": c.nombre or "-",
            "Provincia": prov,
            "Empleador": emp,
            "Sujeto Obligado": "Sí" if c.sujeto_obligado else "No",
            "PEP": "Sí" if c.pep else "No",
            "REPET": "Sí" if c.repet else "No",
            "Fecha Nacimiento": c.fecha_nacimiento.strftime("%Y-%m-%d") if c.fecha_nacimiento else "-",
            "Sexo": c.sexo.value if hasattr(c.sexo, "value") else (str(c.sexo) if c.sexo else "-"),
            "Estado Civil": c.estado_civil or "-",
            "Nacionalidad": c.nacionalidad.nombre if c.nacionalidad else "-",
            "Legajo": c.legajo or "-",
            "Estado": c.estado.value if hasattr(c.estado, "value") else (str(c.estado) if c.estado else "-"),
            "Fecha Estado": c.fecha_estado.strftime("%Y-%m-%d") if c.fecha_estado else "-",
            "CBU": c.cbu or "-",
            "Localidad": c.localidad or "-",
            "Código Postal": c.id_codigo_postal or "-",
            "Calle": c.calle or "-",
            "Calle Nro": c.calle_nro if c.calle_nro is not None else "-",
            "Piso": c.piso or "-",
            "Depto": c.depto or "-",
            "Mail": c.mail or "-",
            "Teléfono": c.telefono or "-",
            "Teléfono 2": c.telefono_2 or "-",
            "Fecha Ingreso": c.fecha_ingreso.strftime("%Y-%m-%d") if c.fecha_ingreso else "-",
            "Remuneración": float(c.remuneracion or 0.0)
        })
    return {"items": result, "total": total}

@router.get("/{cuil}/validar_politicas")
def validar_politicas_cliente(
    cuil: str,
    socio_id: Optional[int] = None,
    db: Session = Depends(get_db),
    current_user: Usuario = Depends(get_current_user),
):
    user = _resolve_user(current_user)
    if user and (socio_id is not None or is_external_user(user)):
        assert_can_access_socio(db, user, socio_id)
    cliente = db.query(Cliente).filter(or_(Cliente.cuil == cuil, Cliente.documento == cuil)).first()
    if not cliente:
        raise HTTPException(status_code=404, detail="Cliente no encontrado")
    
    credito_dummy = Credito(cliente=cliente, socio_originador_id=socio_id)
    try:
        credito_dummy.validar_politicas(db)
        return {"status": "success", "message": "Políticas validadas correctamente."}
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))

@router.get("/{cuil}")
def get_cliente(cuil: str, db: Session = Depends(get_db), current_user: Usuario = Depends(get_current_user)):
    cliente = db.query(Cliente).filter(or_(Cliente.cuil == cuil, Cliente.documento == cuil)).first()
    if not cliente:
        raise HTTPException(status_code=404, detail="Cliente no encontrado")
        
    import asyncio
    from src.services.repet import screen_person, sync_repet_data
    try:
        # Screening contra base local RePET (sincronizada en background)
        full_name = f"{cliente.nombre} {cliente.apellido}"
        user = _resolve_user(current_user)
        repet_result = screen_person(db, full_name=full_name, cuil_cliente=cliente.cuil, user_id=user.id if user else None)
        if repet_result.get("status") == "ALERT" and not cliente.repet:
            cliente.repet = True
            db.commit()
    except Exception as e:
        import logging
        logging.getLogger(__name__).error(f"Error sincronizando RePET en get_cliente: {str(e)}")
    
    return {
        "cuil": cliente.cuil,
        "documento": cliente.documento,
        "apellido": cliente.apellido,
        "nombre": cliente.nombre,
        "fecha_nacimiento": cliente.fecha_nacimiento.strftime("%Y-%m-%d") if cliente.fecha_nacimiento else None,
        "sexo": cliente.sexo.value if cliente.sexo else None,
        "estado_civil": cliente.estado_civil,
        "id_nacionalidad": cliente.id_nacionalidad,
        "legajo": cliente.legajo,
        "estado": cliente.estado.value if cliente.estado else None,
        "cbu": cliente.cbu,
        "calle": cliente.calle,
        "calle_nro": cliente.calle_nro,
        "piso": cliente.piso,
        "depto": cliente.depto,
        "id_provincia": cliente.id_provincia,
        "id_codigo_postal": cliente.id_codigo_postal,
        "localidad": cliente.localidad,
        "telefono": cliente.telefono,
        "telefono_2": cliente.telefono_2,
        "mail": cliente.mail,
        "fecha_ingreso": cliente.fecha_ingreso.strftime("%Y-%m-%d") if cliente.fecha_ingreso else None,
        "remuneracion": float(cliente.remuneracion or 0.0),
        "empleador_id": cliente.empleador_id,
        "cargo": cliente.cargo,
        "sujeto_obligado": cliente.sujeto_obligado,
        "pep": cliente.pep,
        "repet": cliente.repet,
        "referidos": [
            {
                "nombre": r.nombre,
                "apellido": r.apellido,
                "telefono": r.telefono,
                "email": r.email
            } for r in cliente.referidos
        ],
        "tiene_deuda_activa": any(
            (c.estado.value if hasattr(c.estado, "value") else str(c.estado)) not in [EstadoCredito.CANCELADO.value, EstadoCredito.RECHAZADO.value]
            for c in cliente.creditos
        ) if cliente.creditos else False
    }

@router.get("/{cuil}/bcra")
def get_cliente_bcra(cuil: str, db: Session = Depends(get_db)):
    """
    Consulta la situación actual del cliente en la Central de Deudores del BCRA.
    """
    from src.services.bcra import consultar_cuit_api
    import re
    
    # Limpiamos el CUIL para que sean solo números
    cuil_clean = re.sub(r"\D", "", cuil)
    
    respuesta = consultar_cuit_api(cuil_clean)
    
    if "Error" in respuesta and respuesta["Error"]:
        raise HTTPException(status_code=500, detail=f"Error consultando BCRA: {respuesta['Estado']}")
        
    return respuesta


@router.get("/{cuil}/riesgo")
def get_cliente_riesgo(cuil: str, db: Session = Depends(get_db)):
    from src.logic.uif.riesgo_cliente import calculo
    try:
        df, riesgo_enum, advertencias = calculo(cuil, save=False, db=db)
        puntaje_total = 0.0
        if not df.empty:
            puntaje_total = round(df.iloc[-1]["Puntaje"], 2)
            # Removemos la última fila que contiene el total para que no salga doble en la tabla
            df = df.iloc[:-1]
            
        return {
            "nivel_riesgo": riesgo_enum.value if hasattr(riesgo_enum, "value") else str(riesgo_enum),
            "puntaje_total": puntaje_total,
            "detalles": df.to_dict(orient="records"),
            "advertencias": advertencias
        }
    except Exception as e:
        import traceback
        raise HTTPException(status_code=500, detail=f"Error al calcular riesgo: {str(e)}")

@router.get("/{cuil}/perfil_transaccional")
def get_cliente_perfil_transaccional(cuil: str, db: Session = Depends(get_db)):
    from datetime import datetime
    periodo = datetime.now().replace(day=1).date()
    perfil = db.query(PerfilTransaccional).filter(PerfilTransaccional.cuil_cliente == cuil).order_by(PerfilTransaccional.id.desc()).first()
    if not perfil:
        return {
            "cuil": cuil, "periodo": periodo.isoformat(), "sueldo_bruto": 0, "sueldo_neto": 0,
            "asignacion_familiar": 0, "horas_extras": 0, "vacaciones": 0, "otros": 0, "descuentos_voluntarios": 0
        }
    return {
        "cuil": perfil.cuil_cliente, "periodo": perfil.periodo.isoformat(), "sueldo_bruto": float(perfil.ingreso_bruto), "sueldo_neto": float(perfil.ingreso_neto),
        "asignacion_familiar": float(perfil.asignacion_familiar), "horas_extras": float(perfil.horas_extras), "vacaciones": float(perfil.vacaciones),
        "otros": float(perfil.otros), "descuentos_voluntarios": float(perfil.descuentos_voluntarios)
    }

from pydantic import BaseModel
class PerfilTransaccionalCreate(BaseModel):
    sueldo_bruto: float = 0.0
    sueldo_neto: float = 0.0
    asignacion_familiar: float = 0.0
    horas_extras: float = 0.0
    vacaciones: float = 0.0
    otros: float = 0.0
    descuentos_voluntarios: float = 0.0

@router.post("/{cuil}/perfil_transaccional")
def save_cliente_perfil_transaccional(cuil: str, payload: PerfilTransaccionalCreate, db: Session = Depends(get_db)):
    from datetime import datetime
    periodo = datetime.now().replace(day=1).date()
    perfil = db.query(PerfilTransaccional).filter(PerfilTransaccional.cuil_cliente == cuil, PerfilTransaccional.periodo == periodo).first()
    if not perfil:
        perfil = PerfilTransaccional(cuil_cliente=cuil, periodo=periodo)
        db.add(perfil)
        
    perfil.ingreso_bruto = payload.sueldo_bruto
    perfil.ingreso_neto = payload.sueldo_neto
    perfil.asignacion_familiar = payload.asignacion_familiar
    perfil.horas_extras = payload.horas_extras
    perfil.vacaciones = payload.vacaciones
    perfil.otros = payload.otros
    perfil.descuentos_voluntarios = payload.descuentos_voluntarios
    
    # Reemplazamos la remuneracion del cliente con el sueldo bruto
    cliente = db.query(Cliente).filter(Cliente.cuil == cuil).first()
    if cliente:
        cliente.remuneracion = payload.sueldo_bruto

    db.commit()
    return {"status": "success", "message": "Perfil transaccional actualizado exitosamente"}

from pandas import Period
from src.logic.uif.perfil_transaccional import cuota_afectable, capital_neto_maximo
@router.get("/{cuil}/cuota_afectable")
def get_cuota_afectable(
    cuil: str,
    socio_id: int,
    exclude_credito_id: Optional[int] = Query(None),
    db: Session = Depends(get_db),
    current_user: Usuario = Depends(get_current_user),
):
    from datetime import datetime
    import numpy as np

    user = _resolve_user(current_user)
    if user:
        assert_can_access_socio(db, user, socio_id)

    socio = db.query(SocioComercial).filter(SocioComercial.id == socio_id).first()
    if not socio:
        raise HTTPException(status_code=404, detail="Socio comercial no encontrado")

    cliente = db.query(Cliente).filter(or_(Cliente.cuil == cuil, Cliente.documento == cuil)).first()
    resolved_cuil = cliente.cuil if cliente else cuil

    periodo_actual = Period(datetime.now().strftime("%Y-%m"))
    try:
        base, cupo = cuota_afectable(
            resolved_cuil,
            periodo_actual,
            socio,
            db=db,
            exclude_credito_id=exclude_credito_id,
        )

        # Calculate capital maximo per tasa
        df_max = capital_neto_maximo(
            resolved_cuil,
            periodo_actual,
            socio,
            db=db,
            exclude_credito_id=exclude_credito_id,
        )
        df_max = df_max.replace({np.nan: None})
        maximos = df_max.to_dict(orient="records")

        return {"base": base, "cupo": cupo, "maximos": maximos}
    except Exception as e:
        import traceback
        print(traceback.format_exc())
        return {"base": 0.0, "cupo": 0.0, "maximos": [], "error": str(e)}


@router.get("/{cuil}/historial-creditos")
def get_cliente_historial_creditos(
    cuil: str,
    exclude_credito_id: Optional[int] = Query(None),
    db: Session = Depends(get_db),
    current_user: Usuario = Depends(get_current_user),
):
    from datetime import date
    _resolve_user(current_user)

    cliente = (
        db.query(Cliente)
        .options(
            joinedload(Cliente.creditos).joinedload(Credito.cuotas).joinedload(Cuota.cobranzas)
        )
        .filter(or_(Cliente.cuil == cuil, Cliente.documento == cuil))
        .first()
    )
    if not cliente:
        raise HTTPException(status_code=404, detail="Cliente no encontrado")

    hoy = date.today()
    items = []
    for cred in sorted(cliente.creditos, key=lambda x: x.id, reverse=True):
        if exclude_credito_id is not None and cred.id == exclude_credito_id:
            continue
        estado_str = cred.estado.value if hasattr(cred.estado, "value") else str(cred.estado)
        is_rechazado = estado_str == EstadoCredito.RECHAZADO.value
        is_pre_aprobacion = estado_str in ESTADOS_PRE_APROBACION_VALUES and not cred.cuotas

        cuotas_adeudadas = 0
        capital_adeudado = 0.0
        monto_total = 0.0
        saldo_mora = 0.0
        min_vto_mora = None

        if is_rechazado:
            monto_total = 0.0
        elif is_pre_aprobacion:
            capital_adeudado = round(float(cred.capital or 0.0), 2)
            monto_total = capital_adeudado
            cuotas_adeudadas = int(cred.plazo or 0)
        else:
            for cuota in cred.cuotas:
                cuota_est = cuota.estado.value if hasattr(cuota.estado, "value") else (str(cuota.estado) if cuota.estado else "")
                if cuota_est in (
                    EstadoCuota.ANULADA.value,
                    EstadoCuota.NO_COMPRADA.value,
                    "NO_COMPRADA",
                ):
                    continue
                cap = float(cuota.capital or 0.0)
                inte = float(cuota.interes or 0.0)
                iva_v = float(cuota.iva or 0.0)
                tot_cuota = cap + inte + iva_v
                monto_total += tot_cuota

                if cuota_est != EstadoCuota.CANCELADA.value:
                    cuotas_adeudadas += 1
                    cob_cap = sum(float(cob.capital or 0.0) for cob in cuota.cobranzas)
                    cob_tot = sum(
                        float(cob.capital or 0.0) + float(cob.interes or 0.0) + float(cob.iva or 0.0)
                        for cob in cuota.cobranzas
                    )
                    capital_adeudado += max(0.0, cap - cob_cap)
                    saldo_pend = round(tot_cuota - cob_tot, 2)
                    if saldo_pend > 0.01 and cuota.fecha_vencimiento and cuota.fecha_vencimiento <= hoy:
                        saldo_mora += saldo_pend
                        if min_vto_mora is None or cuota.fecha_vencimiento < min_vto_mora:
                            min_vto_mora = cuota.fecha_vencimiento

        dias_mora = max(0, (hoy - min_vto_mora).days) if min_vto_mora else 0
        items.append({
            "id": cred.id,
            "tipo_credito": cred.tipo_credito.value if hasattr(cred.tipo_credito, "value") else str(cred.tipo_credito),
            "fecha_emision": cred.fecha_emision.strftime("%Y-%m-%d") if cred.fecha_emision else None,
            "estado": estado_str,
            "plazo": int(cred.plazo or 0),
            "capital": round(float(cred.capital or 0.0), 2),
            "cuotas_adeudadas": cuotas_adeudadas,
            "capital_adeudado": round(capital_adeudado, 2),
            "monto_total": round(monto_total, 2),
            "saldo_mora": round(saldo_mora, 2),
            "dias_mora": dias_mora,
        })

    return {"cuil": cliente.cuil, "items": items, "total": len(items)}


@router.get("/{cuil}/cuenta_corriente")
def get_cliente_cuenta_corriente(
    cuil: str,
    fecha_corte: str = None,
    db: Session = Depends(get_db),
    current_user: Usuario = Depends(get_current_user),
):
    _resolve_user(current_user)
    import traceback
    try:
        from src.config import get_company_data
        company_data = get_company_data(db)
        empresa_nombre = company_data.razon_social
        
        cliente = db.query(Cliente).options(
            joinedload(Cliente.creditos).joinedload(Credito.cuotas).joinedload(Cuota.cobranzas)
        ).filter(or_(Cliente.cuil == cuil, Cliente.documento == cuil)).first()
        if not cliente:
            raise HTTPException(status_code=404, detail="Cliente no encontrado")
        
        from src.database.models import Penalty
        all_penalties = db.query(Penalty).all()
        
        result = []
        from datetime import date
        from dateutil.relativedelta import relativedelta
        for c in cliente.creditos:
            estado_cred_str = c.estado.value if hasattr(c.estado, "value") else str(c.estado)
            is_rechazado = estado_cred_str == EstadoCredito.RECHAZADO.value
            for cuota in c.cuotas:
                cuota_est_str = cuota.estado.value if hasattr(cuota.estado, "value") else (str(cuota.estado) if cuota.estado else "-")
                is_anulada = cuota_est_str == EstadoCuota.ANULADA.value

                cuota_capital = float(cuota.capital or 0.0)
                cuota_interes = float(cuota.interes or 0.0)
                cuota_iva = float(cuota.iva or 0.0)
                total_esperado = round(cuota_capital + cuota_interes + cuota_iva, 2)
                total_cobrado = 0.0
                detalle_cobranzas = []
                
                sorted_cobranzas = sorted(cuota.cobranzas, key=lambda cob: cob.fecha if cob.fecha else date.min)
                for cob in sorted_cobranzas:
                    cob_capital = float(cob.capital or 0.0)
                    cob_interes = float(cob.interes or 0.0)
                    cob_iva = float(cob.iva or 0.0)
                    tot = round(cob_capital + cob_interes + cob_iva, 2)
                    total_cobrado += tot
                    detalle_cobranzas.append({
                        "id": cob.id,
                        "fecha": cob.fecha.strftime("%d/%m/%Y") if cob.fecha else "-",
                        "tipo": cob.tipo_cobranza.value if hasattr(cob.tipo_cobranza, "value") else str(cob.tipo_cobranza),
                        "capital": round(cob_capital, 2),
                        "interes": round(cob_interes, 2),
                        "iva": round(cob_iva, 2),
                        "total": tot
                    })
                    
                total_cobrado = round(total_cobrado, 2)
                saldo = round(total_esperado - total_cobrado, 2)
                
                dueno = empresa_nombre
                if fecha_corte:
                    try:
                        from datetime import datetime
                        hoy = datetime.strptime(fecha_corte, "%Y-%m-%d").date()
                    except ValueError:
                        hoy = date.today()
                else:
                    hoy = date.today()
                
                dias_mora = (hoy - cuota.fecha_vencimiento).days if cuota.fecha_vencimiento else 0
                int_punitorio = 0.0
                iva_punitorio = 0.0
                
                if is_rechazado or is_anulada:
                    saldo = 0.0
                elif dias_mora > 0 and saldo > 0:
                    tna = float(c.tna_c_iva or 0.0)
                    multiplicador = float(c.comision.multiplicador_punitorio) if c.comision and c.comision.multiplicador_punitorio is not None else 1.0
                    int_punitorio = round(saldo * (tna * multiplicador) / 365 * dias_mora / 1.21, 2)
                    iva_punitorio = round(int_punitorio * 0.21, 2)
                    
                    total_esperado = round(total_esperado + int_punitorio + iva_punitorio, 2)
                    saldo = round(saldo + int_punitorio + iva_punitorio, 2)
                
                movimientos_validos = [op for op in cuota.movimientos_cartera if op.fecha_registro and op.fecha_registro <= hoy]
                if movimientos_validos:
                    last_op = sorted(movimientos_validos, key=lambda x: x.fecha_registro)[-1]
                    if last_op.cartera:
                        tipo_op = last_op.cartera.tipo_operacion.value if hasattr(last_op.cartera.tipo_operacion, "value") else str(last_op.cartera.tipo_operacion)
                        socio_nombre = last_op.cartera.socio.razon_social if last_op.cartera.socio else "Desconocido"
                        comercializada = last_op.cuota_comercializada
                        
                        if tipo_op in ["COMPRA", "RECOMPRA"]:
                            dueno = empresa_nombre if comercializada else socio_nombre
                        elif tipo_op == "VENTA":
                            dueno = socio_nombre if comercializada else empresa_nombre
                
                result.append({
                    "credito_id": c.id,
                    "id_externo": c.id_externo or "-",
                    "tipo_credito": c.tipo_credito.value if hasattr(c.tipo_credito, "value") else str(c.tipo_credito),
                    "estado_credito": estado_cred_str,
                    "nro_cuota": cuota.nro_cuota,
                    "vencimiento": cuota.fecha_vencimiento.strftime("%d/%m/%Y") if cuota.fecha_vencimiento else "-",
                    "vencimiento_raw": cuota.fecha_vencimiento or date.min,
                    "capital": round(cuota_capital, 2),
                    "interes": round(cuota_interes, 2),
                    "int_punitorio": round(int_punitorio, 2),
                    "iva": round(cuota_iva + iva_punitorio, 2),
                    "total_esperado": total_esperado,
                    "total_cobrado": total_cobrado,
                    "saldo_pendiente": saldo,
                    "estado": EstadoCuota.ANULADA.value if is_rechazado else cuota_est_str,
                    "dueno": dueno,
                    "detalle_cobranzas": detalle_cobranzas
                })
                
            if is_rechazado:
                continue

            # PENALTY (Cancelación Anticipada) logic
            # Solo aplica cuotas futuras (vencimiento > mes actual)
            # Y necesitamos contar las cuotas pendientes
            cuotas_pendientes = len([q for q in c.cuotas if q.estado and str(q.estado.value if hasattr(q.estado, "value") else q.estado) not in ["CANCELADA", "NO COMPRADA", "NO_COMPRADA", "ANULADA"]])
            valid_pen = [p for p in all_penalties if p.socio_originador_id in (c.socio_originador_id, None) and p.plazo_hasta > cuotas_pendientes]
            has_real_penalty = any(q.nro_cuota == 99 and str(q.estado.value if hasattr(q.estado, "value") else q.estado) == "PENDIENTE" for q in c.cuotas)
            
            if valid_pen and not has_real_penalty:
                penalty_rule = max(valid_pen, key=lambda x: x.plazo_hasta)
                
                # En la lógica original, para cuotas futuras (Vencimiento > fecha actual)
                # se anulaba Interés e IVA, por lo que Total sumaba únicamente Capital restante.
                hoy_mes = hoy.replace(day=1)
                total_futuro = 0.0
                for cuota in c.cuotas:
                    q_est = str(cuota.estado.value if hasattr(cuota.estado, "value") else cuota.estado)
                    if q_est in ("ANULADA", "NO COMPRADA", "NO_COMPRADA"):
                        continue
                    if cuota.fecha_vencimiento:
                        vto_mes = cuota.fecha_vencimiento.replace(day=1)
                        if vto_mes > hoy_mes:
                            cuota_capital = float(cuota.capital or 0.0)
                            cobrado_capital = sum([float(cob.capital or 0) for cob in cuota.cobranzas])
                            saldo_capital = cuota_capital - cobrado_capital
                            if saldo_capital > 0:
                                total_futuro += saldo_capital
                
                if total_futuro > 0:
                    por_penalty = float(penalty_rule.tna_c_iva)
                    tipo_calc = str(penalty_rule.tipo_calculo.value if hasattr(penalty_rule.tipo_calculo, "value") else penalty_rule.tipo_calculo)
                    
                    if tipo_calc == "DIRECTO":
                        penalty_con_iva = round(total_futuro * por_penalty, 2)
                    else:
                        dias_credito = (hoy - c.fecha_emision).days if c.fecha_emision else 0
                        if dias_credito < 0: dias_credito = 0
                        penalty_con_iva = round(total_futuro * (por_penalty / 365) * dias_credito, 2)
                        
                    penalty_sin_iva = round(penalty_con_iva / 1.21, 2)
                    iva_penalty = penalty_con_iva - penalty_sin_iva
                    
                    if penalty_con_iva > 0:
                        result.append({
                            "credito_id": c.id,
                            "id_externo": c.id_externo or "-",
                            "tipo_credito": c.tipo_credito.value if hasattr(c.tipo_credito, "value") else str(c.tipo_credito),
                            "estado_credito": c.estado.value if hasattr(c.estado, "value") else str(c.estado),
                            "nro_cuota": 1,
                            "vencimiento": hoy.strftime("%d/%m/%Y"),
                            "vencimiento_raw": hoy,
                            "capital": 0.0,
                            "interes": round(penalty_sin_iva, 2),
                            "int_punitorio": 0.0,
                            "iva": round(iva_penalty, 2),
                            "total_esperado": round(penalty_con_iva, 2),
                            "total_cobrado": 0.0,
                            "saldo_pendiente": round(penalty_con_iva, 2),
                            "estado": "PENALTY",
                            "dueno": empresa_nombre,
                            "detalle_cobranzas": []
                        })
                
        result.sort(key=lambda x: (str(x["vencimiento_raw"]), x["credito_id"], x["nro_cuota"]))
        
        for r in result:
            del r["vencimiento_raw"]
            
        from fastapi.encoders import jsonable_encoder
        json_compatible_item_data = jsonable_encoder(result)
        return json_compatible_item_data
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Error al obtener cuenta corriente: {str(e)}")

@router.put("/{cuil}")
def update_cliente(
    cuil: str,
    cliente_data: ClienteCreate,
    db: Session = Depends(get_db),
    current_user: Usuario = Depends(get_current_user)
) -> Dict[str, Any]:
    try:
        cliente = db.query(Cliente).options(joinedload(Cliente.creditos).joinedload(Credito.cuotas)).filter(Cliente.cuil == cuil).first()
        if not cliente:
            raise HTTPException(status_code=404, detail="Cliente no encontrado")
            
        update_data = cliente_data.model_dump(exclude_unset=True)
        referidos_data = update_data.pop("referidos", None)
        motivo_estado = update_data.pop("motivo_estado", None)
        
        for key, value in update_data.items():
            if key != "estado":
                setattr(cliente, key, value)

        nuevo_estado = update_data.get("estado")
        if nuevo_estado:
            nuevo_estado_str = nuevo_estado.value if hasattr(nuevo_estado, "value") else str(nuevo_estado)
            registrar_cambio_estado_cliente(
                db=db,
                cliente=cliente,
                nuevo_estado=nuevo_estado,
                usuario_id=current_user.id if current_user else None,
                motivo=motivo_estado,
                origen="MANUAL"
            )
            if nuevo_estado_str == EstadoClienteEnum.INCOBRABLE.value:
                creditos_vivos = [
                    cred for cred in cliente.creditos
                    if (cred.estado.value if hasattr(cred.estado, "value") else str(cred.estado)) not in [EstadoCredito.CANCELADO.value, EstadoCredito.RECHAZADO.value]
                ]
                if not creditos_vivos:
                    raise HTTPException(
                        status_code=400,
                        detail="No se puede establecer el estado como INCOBRABLE porque el cliente no posee créditos activos o todos sus créditos y cuotas se encuentran cancelados."
                    )
                for cred in creditos_vivos:
                    registrar_cambio_estado_credito(
                        db=db,
                        credito=cred,
                        nuevo_estado=EstadoCredito.INCOBRABLE,
                        usuario_id=current_user.id if current_user else None,
                        motivo=f"Propagado por estado INCOBRABLE del cliente (CUIL {cliente.cuil})",
                        origen="CASCADA_CLIENTE"
                    )
                    for cuota in cred.cuotas:
                        cuota_est = cuota.estado.value if hasattr(cuota.estado, "value") else str(cuota.estado)
                        if cuota_est not in [EstadoCuota.CANCELADA.value, EstadoCuota.NO_COMPRADA.value, "NO_COMPRADA", EstadoCuota.ANULADA.value]:
                            cuota.estado = EstadoCuota.INCOBRABLE.value
            elif nuevo_estado_str == EstadoClienteEnum.ACTIVO.value:
                from datetime import date
                hoy = date.today()
                for cred in cliente.creditos:
                    c_est = cred.estado.value if hasattr(cred.estado, "value") else str(cred.estado)
                    if c_est == EstadoCredito.INCOBRABLE.value:
                        cred.estado = EstadoCredito.ACTIVO
                        for cuota in cred.cuotas:
                            cuota_est = cuota.estado.value if hasattr(cuota.estado, "value") else str(cuota.estado)
                            if cuota_est == EstadoCuota.INCOBRABLE.value:
                                cuota.estado = EstadoCuota.PENDIENTE
                                cuota.actualizar_estado(hoy)
                        nuevo_cred_est = cred.actualizar_estado()
                        cred.estado = EstadoCredito.INCOBRABLE
                        registrar_cambio_estado_credito(
                            db=db,
                            credito=cred,
                            nuevo_estado=EstadoCredito(nuevo_cred_est),
                            usuario_id=current_user.id if current_user else None,
                            motivo=f"Reactivado por estado ACTIVO del cliente (CUIL {cliente.cuil})",
                            origen="CASCADA_CLIENTE"
                        )
            
        if referidos_data is not None:
            cliente.referidos = [Referido(**ref) for ref in referidos_data]

        db.flush()

        import asyncio
        from src.services.repet import screen_person, sync_repet_data
        user = _resolve_user(current_user)
        try:
            # Screening contra base local RePET (sincronizada en background)
            full_name = f"{cliente.nombre} {cliente.apellido}"
            repet_result = screen_person(
                db,
                full_name=full_name,
                cuil_cliente=cliente.cuil,
                user_id=user.id if user else None,
                commit=False,
            )
            if repet_result.get("status") == "ALERT":
                cliente.repet = True
            else:
                # Si queremos permitir limpiar la bandera si no sale más en el listado
                # cliente.repet = False
                pass
        except Exception as e:
            import logging
            logging.getLogger(__name__).error(f"Error sincronizando RePET en update_cliente: {str(e)}")
            
        db.commit()
        db.refresh(cliente)
        return {"status": "success", "message": "Cliente actualizado exitosamente", "cuil": cliente.cuil, "repet": cliente.repet}
    except IntegrityError as e:
        db.rollback()
        error_msg = str(e.orig).lower()
        if "foreign key" in error_msg:
            raise HTTPException(status_code=400, detail="El ID de Provincia o Empleador ingresado no existe en la base de datos.")
        elif "unique" in error_msg:
            raise HTTPException(status_code=400, detail="Error de integridad. El CUIL o Documento ingresado ya está registrado por otro cliente.")
        else:
            raise HTTPException(status_code=400, detail=f"Error de base de datos: {str(e.orig)}")
    except HTTPException:
        db.rollback()
        raise
    except Exception as e:
        db.rollback()
        raise HTTPException(status_code=500, detail=str(e))

@router.get("/{cuil}/historial-estados", response_model=List[HistorialEstadoClienteOut])
def get_historial_cliente_estados(
    cuil: str,
    db: Session = Depends(get_db),
    current_user: Usuario = Depends(get_current_user),
):
    _resolve_user(current_user)
    cliente = db.query(Cliente).filter(or_(Cliente.cuil == cuil, Cliente.documento == cuil)).first()
    if not cliente:
        raise HTTPException(status_code=404, detail="Cliente no encontrado")

    registros = (
        db.query(HistorialEstadoCliente)
        .options(joinedload(HistorialEstadoCliente.usuario))
        .filter(HistorialEstadoCliente.cliente_cuil == cliente.cuil)
        .order_by(HistorialEstadoCliente.fecha_cambio.desc())
        .all()
    )

    result = []
    for reg in registros:
        u_nombre = None
        u_email = None
        if reg.usuario:
            u_nombre = reg.usuario.nombre_completo
            u_email = reg.usuario.email

        result.append(
            HistorialEstadoClienteOut(
                id=reg.id,
                cliente_cuil=reg.cliente_cuil,
                estado_anterior=reg.estado_anterior,
                estado_nuevo=reg.estado_nuevo,
                fecha_cambio=reg.fecha_cambio,
                usuario_id=reg.usuario_id,
                usuario_nombre=u_nombre,
                usuario_email=u_email,
                origen=reg.origen,
                motivo=reg.motivo,
            )
        )
    return result

@router.delete("/{cuil}")
def delete_cliente(
    cuil: str,
    db: Session = Depends(get_db),
    current_user: Usuario = Depends(get_current_user),
):
    user = _resolve_user(current_user)
    if user and is_external_user(user):
        raise HTTPException(status_code=403, detail="Los usuarios externos no pueden eliminar clientes.")
    cliente = db.query(Cliente).filter(Cliente.cuil == cuil).first()
    if not cliente:
        raise HTTPException(status_code=404, detail="Cliente no encontrado")
    # Chequear manualmente si tiene créditos para evitar errores de SQLAlchemy de Foreign Keys nulos
    target_cuil = cliente.cuil
    has_credits = db.query(Credito).filter(Credito.cliente_cuil == target_cuil).first()
    if has_credits:
        raise HTTPException(status_code=400, detail="No se puede borrar este cliente porque ya tiene solicitudes rechazadas, préstamos o cuotas asociadas en el historial.")
        
    try:
        db.query(Referido).filter(Referido.cliente_cuil == target_cuil).delete(synchronize_session="fetch")
        db.query(PerfilTransaccional).filter(PerfilTransaccional.cuil_cliente == target_cuil).delete(synchronize_session="fetch")
        db.query(RiesgoCliente).filter(RiesgoCliente.cuil_cliente == target_cuil).delete(synchronize_session="fetch")
        db.query(RepetAuditLog).filter(RepetAuditLog.cuil_cliente == target_cuil).delete(synchronize_session="fetch")
        db.query(HistorialEstadoCliente).filter(HistorialEstadoCliente.cliente_cuil == target_cuil).delete(synchronize_session="fetch")
        db.query(Cliente).filter(Cliente.cuil == target_cuil).delete(synchronize_session="fetch")
        db.commit()
        return {"status": "success", "message": "Cliente eliminado exitosamente"}
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=400, detail="No se puede borrar este cliente porque ya tiene solicitudes rechazadas, préstamos o cuotas asociadas en el historial.")
    except Exception as e:
        db.rollback()
        raise HTTPException(status_code=500, detail=f"Error inesperado al borrar el cliente: {str(e)}")
