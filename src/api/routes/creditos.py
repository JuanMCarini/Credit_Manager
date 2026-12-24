from typing import Any, Dict, List, Optional, Tuple
from datetime import date
import os
import shutil
import zipfile
import re
from io import BytesIO
from fastapi import APIRouter, Depends, HTTPException, Query, UploadFile, File, Response, Form
from fastapi.responses import FileResponse, StreamingResponse
from sqlalchemy.orm import Session, joinedload, noload
from sqlalchemy.exc import IntegrityError
from sqlalchemy import case, func, or_
from pypdf import PdfWriter, PdfReader
from PIL import Image

from src.database import get_db, Credito, Transferencia
from src.database.models import (
    Cartera,
    Cliente,
    Cobranza,
    Cuota,
    DocumentoLegajo,
    ESTADOS_PRE_APROBACION_VALUES,
    EstadoCredito,
    EstadoCuota,
    EstadoCuotaCedida,
    HistorialEstadoCredito,
    LiquidacionCuotaCedida,
    OperacionCartera,
    SocioComercial,
    TasaYComision,
    TipoOperacionCartera,
    TipoRolEnum,
)
from src.api.schemas.creditos import (
    CreditoCorrerVencimientos,
    CreditoCreate,
    CreditoEstadoUpdate,
    CreditoRechazoCreate,
    CreditoSolicitudUpdate,
    DocumentoLegajoOut,
    DocumentoLegajoReorderRequest,
    HistorialEstadoCreditoOut,
)
from src.logic.creditos.origination import LoanOriginator
from src.logic.creditos.amortization import AmortizationEngine
from pathlib import Path
from src.api.dependencies.auth import get_current_user
from src.database.models.auth import Usuario
from src.services.estado_audit import registrar_cambio_estado_cliente, registrar_cambio_estado_credito
from src.services.external_scope import (
    apply_credito_scope,
    assert_can_access_credito,
    assert_can_access_socio,
    get_allowed_socio_ids,
    get_user_role_enum,
    is_external_user,
)
from src.utils.dates import normalize_date

router = APIRouter(tags=["Créditos"])


def _resolve_user(current_user: Any) -> Optional[Usuario]:
    return current_user if isinstance(current_user, Usuario) else None


def _estado_str(val: Any) -> str:
    if val is None:
        return ""
    s = val.value if hasattr(val, "value") else str(val)
    if s.startswith("EstadoCredito."):
        s = s.split(".", 1)[1]
    return s.upper()


def _enforce_external_block(user: Optional[Usuario], detail: str) -> None:
    if user and is_external_user(user):
        raise HTTPException(status_code=403, detail=detail)


def _get_credit_docs_summary(db: Session, credito_id: int) -> Tuple[int, bool]:
    docs = (
        db.query(DocumentoLegajo.es_legajo_firmado)
        .filter(DocumentoLegajo.credito_id == credito_id)
        .all()
    )
    return len(docs), any(bool(row[0]) for row in docs)


def _validate_comision_belongs_to_socio(
    db: Session,
    socio_originador_id: Optional[int],
    comision_id: Optional[int],
) -> Optional[TasaYComision]:
    if comision_id is None:
        return None
    tasa = db.query(TasaYComision).filter(TasaYComision.id == comision_id).first()
    if not tasa:
        raise HTTPException(status_code=400, detail="La tasa/comisión seleccionada no existe.")
    if (
        socio_originador_id is not None
        and tasa.socio_originador_id is not None
        and tasa.socio_originador_id != socio_originador_id
    ):
        raise HTTPException(
            status_code=400,
            detail="La tasa/comisión seleccionada no pertenece al socio originador indicado.",
        )
    return tasa


def _validate_socio_capital_limit(
    db: Session,
    cliente_cuil: str,
    socio_originador_id: Optional[int],
    capital: float,
    exclude_credito_id: Optional[int] = None,
) -> None:
    if socio_originador_id is None:
        return
    socio = db.query(SocioComercial).filter(SocioComercial.id == socio_originador_id).first()
    if not socio or socio.capital_neto_maximo is None:
        return

    query = (
        db.query(Credito)
        .options(joinedload(Credito.cuotas).joinedload(Cuota.cobranzas))
        .filter(
            Credito.cliente_cuil == cliente_cuil,
            Credito.socio_originador_id == socio_originador_id,
            Credito.estado != EstadoCredito.RECHAZADO,
        )
    )
    if exclude_credito_id is not None:
        query = query.filter(Credito.id != exclude_credito_id)

    creditos_activos = query.all()
    capital_adeudado = 0.0
    for cred in creditos_activos:
        cred_estado = _estado_str(cred.estado)
        if cred_estado in ESTADOS_PRE_APROBACION_VALUES and not cred.cuotas:
            capital_adeudado += float(cred.capital or 0.0)
            continue
        for cuota in cred.cuotas:
            cuota_est = cuota.estado.value if hasattr(cuota.estado, "value") else str(cuota.estado)
            if cuota_est not in (
                EstadoCuota.CANCELADA.value,
                EstadoCuota.NO_COMPRADA.value,
                "NO_COMPRADA",
                EstadoCuota.ANULADA.value,
            ):
                cap_esperado = float(cuota.capital or 0.0)
                cap_cobrado = sum(float(cob.capital or 0.0) for cob in cuota.cobranzas)
                capital_adeudado += max(0.0, cap_esperado - cap_cobrado)

    if float(capital) + capital_adeudado > float(socio.capital_neto_maximo):
        raise HTTPException(
            status_code=400,
            detail=(
                f"Límite excedido: El capital solicitado más la deuda actual supera el límite de "
                f"{float(socio.capital_neto_maximo)} establecido por el socio comercial."
            ),
        )

@router.get("/api/v1/creditos/simular-cuotas")
def simular_cuotas(
    credito_id: int = Query(..., description="ID identificador del crédito de simulación"),
    capital: float = Query(..., description="Monto de capital a amortizar"),
    tna_c_iva: float = Query(..., description="Tasa Nominal Anual con IVA incluido"),
    plazo: int = Query(..., description="Cantidad de meses/cuotas del crédito"),
    fecha_emision: date = Query(..., description="Fecha de emisión del crédito (YYYY-MM-DD)"),
    dia_vencimiento: int = Query(28, description="Día del mes para el vencimiento"),
    gracia: int = Query(2, description="Meses de gracia aplicables"),
    tasa_iva: float = Query(0.21, description="Alícuota impositiva (ej. 0.21)"),
    dia_corte: int = Query(28, description="Día de corte del crédito"),
) -> List[Dict[str, Any]]:
    try:
        cuotas_obj = AmortizationEngine.generate_french_schedule(
            credito_id=credito_id,
            capital=capital,
            tna_c_iva=tna_c_iva,
            plazo=plazo,
            fecha_emision=fecha_emision,
            dia_vencimiento=dia_vencimiento,
            gracia=gracia,
            tasa_iva=tasa_iva,
            dia_corte=dia_corte,
        )

        return [
            {
                "credito_id": c.credito_id,
                "nro_cuota": c.nro_cuota,
                "fecha_vencimiento": c.fecha_vencimiento.strftime("%Y-%m-%d") if c.fecha_vencimiento else None,
                "capital": c.capital,
                "interes": c.interes,
                "iva": c.iva,
            }
            for c in cuotas_obj
        ]
    except ValueError as ve:
        raise HTTPException(status_code=400, detail=str(ve))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Internal Server Error: {str(e)}")


@router.post("/api/v1/creditos/originacion/preview_legajo")
def preview_legajo(
    credito_data: CreditoCreate,
    db: Session = Depends(get_db),
    current_user: Usuario = Depends(get_current_user),
):
    user = _resolve_user(current_user)
    if user:
        assert_can_access_socio(db, user, credito_data.socio_originador_id)
    _validate_comision_belongs_to_socio(db, credito_data.socio_originador_id, credito_data.comision_id)
    try:
        # Savepoint
        db.begin_nested()
        
        originator = LoanOriginator(db_session=db)
        nuevo_credito = originator.originate(
            client_cuil=credito_data.cliente_cuil,
            capital=credito_data.capital,
            tna_c_iva=credito_data.tna_c_iva,
            term=credito_data.plazo,
            partner_id=credito_data.socio_originador_id,
            issuance_date=credito_data.fecha_emision,
            due_day=credito_data.dia_vencimiento,
            type=credito_data.tipo_credito,
            comercializador_id=credito_data.comercializador_id,
            comision_id=credito_data.comision_id,
            id_externo=credito_data.id_externo,
            transferencias_data=credito_data.transferencias,
            commit=False  # Do not commit inside originate
        )
        
        # Generar PDF en disco usando el helper
        from src.api.routes.papeleria import _generar_pdf_for_credito
        from fastapi.responses import FileResponse
        
        pdf_path = _generar_pdf_for_credito(nuevo_credito, db)
        
        # Rollback all db changes (the credit vanishes from db)
        db.rollback()
        
        return FileResponse(
            path=pdf_path,
            filename=f"Preview_Legajo_{credito_data.cliente_cuil}.pdf",
            media_type='application/pdf'
        )
        
    except ValueError as e:
        db.rollback()
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        db.rollback()
        raise HTTPException(status_code=500, detail=f"Error generando previsualización: {str(e)}")

@router.post("/api/v1/creditos/{credito_id}/penalty")
def create_penalty_cuota(
    credito_id: int,
    db: Session = Depends(get_db),
    current_user: Usuario = Depends(get_current_user),
) -> Dict[str, Any]:
    _enforce_external_block(_resolve_user(current_user), "Los usuarios externos no pueden generar penalty/punitorios.")
    try:
        from src.database.models import Penalty
        credito = db.query(Credito).options(joinedload(Credito.cuotas)).filter(Credito.id == credito_id).first()
        if not credito:
            raise HTTPException(status_code=404, detail="Crédito no encontrado")

        estado_cred_str = credito.estado.value if hasattr(credito.estado, "value") else str(credito.estado)
        if estado_cred_str == EstadoCredito.RECHAZADO.value:
            raise HTTPException(
                status_code=400,
                detail="No se puede generar penalty/punitorios sobre un crédito en estado RECHAZADO.",
            )

        all_penalties = db.query(Penalty).all()
        cuotas_pendientes = len([
            q for q in credito.cuotas
            if q.estado and str(q.estado.value if hasattr(q.estado, "value") else q.estado)
            not in ["CANCELADA", "NO COMPRADA", "NO_COMPRADA", "ANULADA"]
        ])
        valid_pen = [p for p in all_penalties if p.socio_originador_id in (credito.socio_originador_id, None) and p.plazo_hasta > cuotas_pendientes]
        
        if not valid_pen:
            raise HTTPException(status_code=400, detail="No aplican reglas de Penalty para este crédito (socio o plazo incorrecto).")
            
        penalty_rule = max(valid_pen, key=lambda x: x.plazo_hasta)
        hoy = date.today()
        hoy_mes = hoy.replace(day=1)
        
        # Para ser precisos, busquemos todas las cuotas del credito con saldo
        cuotas_db = db.query(Cuota).options(joinedload(Cuota.cobranzas)).filter(Cuota.credito_id == credito_id).all()
        total_futuro = 0.0
        for cuota in cuotas_db:
            cuota_est_str = str(cuota.estado.value if hasattr(cuota.estado, "value") else cuota.estado)
            if cuota_est_str in ("ANULADA", "NO COMPRADA", "NO_COMPRADA"):
                continue
            if cuota.fecha_vencimiento:
                vto_mes = cuota.fecha_vencimiento.replace(day=1)
                if vto_mes > hoy_mes:
                    cuota_capital = float(cuota.capital or 0.0)
                    cobrado_capital = sum([float(cob.capital or 0) for cob in cuota.cobranzas])
                    saldo_capital = cuota_capital - cobrado_capital
                    if saldo_capital > 0:
                        total_futuro += saldo_capital
                        
        if total_futuro <= 0:
            raise HTTPException(status_code=400, detail="No hay saldo de capital futuro a cancelar anticipadamente, no aplica Penalty.")
            
        por_penalty = float(penalty_rule.tna_c_iva)
        tipo_calc = str(penalty_rule.tipo_calculo.value if hasattr(penalty_rule.tipo_calculo, "value") else penalty_rule.tipo_calculo)
        
        if tipo_calc == "DIRECTO":
            penalty_con_iva = round(total_futuro * por_penalty, 2)
        else:
            dias_credito = (hoy - credito.fecha_emision).days if credito.fecha_emision else 0
            if dias_credito < 0: dias_credito = 0
            penalty_con_iva = round(total_futuro * (por_penalty / 365) * dias_credito, 2)
            
        penalty_sin_iva = round(penalty_con_iva / 1.21, 2)
        iva_penalty = penalty_con_iva - penalty_sin_iva
        
        # Verificar si ya existe un penalty generado para hoy
        penalty_existente = db.query(Cuota).filter(Cuota.credito_id == credito_id, Cuota.nro_cuota == 99, Cuota.estado == EstadoCuota.PENDIENTE).first()
        if penalty_existente:
            raise HTTPException(status_code=400, detail="Ya existe un Penalty pendiente para este crédito.")
            
        nueva_cuota = Cuota(
            credito_id=credito_id,
            nro_cuota=99,
            fecha_vencimiento=hoy,
            capital=0.0,
            interes=round(penalty_sin_iva, 2),
            iva=round(iva_penalty, 2),
            estado=EstadoCuota.PENDIENTE
        )
        db.add(nueva_cuota)
        db.commit()
        
        return {"status": "success", "message": "Penalty generado y aplicado a la cuenta corriente exitosamente."}
        
    except HTTPException:
        raise
    except Exception as e:
        db.rollback()
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/api/v1/creditos/originacion")
def create_credito(
    credito_data: CreditoCreate,
    db: Session = Depends(get_db),
    current_user: Usuario = Depends(get_current_user)
) -> Dict[str, Any]:
    user = _resolve_user(current_user)
    if user:
        assert_can_access_socio(db, user, credito_data.socio_originador_id)
    _validate_comision_belongs_to_socio(db, credito_data.socio_originador_id, credito_data.comision_id)

    # 1. Validación RePET antes de la originación
    cliente = db.query(Cliente).filter(Cliente.cuil == credito_data.cliente_cuil).first()
    if not cliente:
        raise HTTPException(status_code=404, detail="El cliente especificado no existe.")

    from src.services.repet import screen_person
    import logging
    logger = logging.getLogger(__name__)
    full_name = f"{cliente.nombre} {cliente.apellido}"

    try:
        repet_result = screen_person(db, full_name=full_name, cuil_cliente=cliente.cuil, user_id=user.id if user else None)
        if repet_result.get("status") == "ALERT":
            cliente.repet = True
            db.commit()
    except Exception as e:
        logger.error(f"Error interno en screening RePET (alta crédito): {str(e)}")
        # Si la API falla, permitimos continuar y completar manualmente, según requerimiento.

    if getattr(cliente, 'repet', False):
        raise HTTPException(
            status_code=403,
            detail="Operación denegada: El cliente se encuentra registrado en el RePET."
        )

    # 1.5 Validación de Límite de Capital Neto Máximo del Socio
    _validate_socio_capital_limit(
        db=db,
        cliente_cuil=credito_data.cliente_cuil,
        socio_originador_id=credito_data.socio_originador_id,
        capital=credito_data.capital,
    )

    external = bool(user and is_external_user(user))

    # 2. Originación del Crédito
    try:
        originator = LoanOriginator(db_session=db)
        if external:
            resolved_comercializador_id = user.comercializador_id or credito_data.comercializador_id
            nuevo_credito = originator.originate(
                client_cuil=credito_data.cliente_cuil,
                capital=credito_data.capital,
                tna_c_iva=credito_data.tna_c_iva,
                term=credito_data.plazo,
                partner_id=credito_data.socio_originador_id,
                issuance_date=credito_data.fecha_emision,
                due_day=credito_data.dia_vencimiento,
                type=credito_data.tipo_credito,
                comercializador_id=resolved_comercializador_id,
                comision_id=credito_data.comision_id,
                id_externo=credito_data.id_externo,
                transferencias_data=credito_data.transferencias,
                initial_estado=EstadoCredito.CARGANDO,
                generate_schedule=False,
                creado_por_usuario_id=user.id,
            )
            registrar_cambio_estado_credito(
                db=db,
                credito=nuevo_credito,
                nuevo_estado=EstadoCredito.CARGANDO,
                usuario_id=user.id,
                origen="ORIGINACION_EXTERNA",
                motivo="Solicitud iniciada en estado CARGANDO",
                forzar_registro=True,
            )
            db.commit()
            return {
                "status": "success",
                "message": "Solicitud iniciada en estado CARGANDO.",
                "credito_id": nuevo_credito.id,
                "estado": EstadoCredito.CARGANDO.value,
            }

        nuevo_credito = originator.originate(
            client_cuil=credito_data.cliente_cuil,
            capital=credito_data.capital,
            tna_c_iva=credito_data.tna_c_iva,
            term=credito_data.plazo,
            partner_id=credito_data.socio_originador_id,
            issuance_date=credito_data.fecha_emision,
            due_day=credito_data.dia_vencimiento,
            type=credito_data.tipo_credito,
            comercializador_id=credito_data.comercializador_id,
            comision_id=credito_data.comision_id,
            id_externo=credito_data.id_externo,
            transferencias_data=credito_data.transferencias,
            initial_estado=EstadoCredito.APROBADO,
            generate_schedule=True,
            creado_por_usuario_id=user.id if user else None,
        )
        # Calcular y guardar el riesgo UIF al momento de la originación
        try:
            from src.logic.uif.riesgo_cliente import calculo
            calculo(cuil=credito_data.cliente_cuil, save=True, update_at=credito_data.fecha_emision, db=db)
        except Exception as e:
            logger.error(f"Error al calcular el riesgo UIF (alta crédito): {str(e)}")

        # Registrar estado inicial en historial de auditoría
        registrar_cambio_estado_credito(
            db=db,
            credito=nuevo_credito,
            nuevo_estado=EstadoCredito.APROBADO,
            usuario_id=user.id if user else None,
            origen="ORIGINACION",
            motivo="Crédito originado y aprobado",
            forzar_registro=True
        )
        db.commit()

        return {
            "status": "success",
            "message": "Crédito originado y cuotas generadas exitosamente.",
            "credito_id": nuevo_credito.id,
            "estado": EstadoCredito.APROBADO.value,
        }
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Error originando el crédito: {str(e)}")


@router.post("/api/v1/creditos/originacion/rechazo")
def registrar_rechazo_originacion(
    credito_data: CreditoRechazoCreate,
    db: Session = Depends(get_db),
    current_user: Usuario = Depends(get_current_user),
) -> Dict[str, Any]:
    import logging
    from src.services.repet import screen_person

    logger = logging.getLogger(__name__)
    motivo_clean = (credito_data.motivo or "").strip()
    if not motivo_clean:
        raise HTTPException(
            status_code=400,
            detail="Debe ingresar un motivo obligatorio para registrar el rechazo.",
        )

    if credito_data.capital < 0 or credito_data.tna_c_iva < 0 or credito_data.plazo < 0:
        raise HTTPException(
            status_code=400,
            detail="Los valores de capital, tasa y plazo no pueden ser negativos.",
        )

    user = _resolve_user(current_user)
    external = bool(user and is_external_user(user))

    socio_id = credito_data.socio_originador_id
    if external and socio_id is None:
        allowed_socios = get_allowed_socio_ids(db, user)
        if len(allowed_socios) == 1:
            socio_id = allowed_socios[0]
        elif len(allowed_socios) > 1:
            raise HTTPException(
                status_code=400,
                detail="Debe seleccionar un socio originador.",
            )

    if user and (socio_id is not None or external):
        assert_can_access_socio(db, user, socio_id)

    tasa = _validate_comision_belongs_to_socio(db, socio_id, credito_data.comision_id)

    cliente = db.query(Cliente).filter(Cliente.cuil == credito_data.cliente_cuil).first()
    if not cliente:
        raise HTTPException(status_code=404, detail="El cliente especificado no existe.")

    try:
        repet_result = screen_person(
            db,
            full_name=f"{cliente.nombre} {cliente.apellido}",
            cuil_cliente=cliente.cuil,
            user_id=user.id if user else None,
            commit=False,
        )
        if repet_result.get("status") == "ALERT":
            cliente.repet = True
    except Exception as e:
        logger.error(f"Error interno en screening RePET (rechazo originación): {str(e)}")

    tna_val = float(credito_data.tna_c_iva if credito_data.tna_c_iva else (tasa.tna_c_iva if tasa else 0.0))
    plazo_val = int(credito_data.plazo if credito_data.plazo else (tasa.plazo if tasa else 0))
    resolved_comercializador_id = (
        (user.comercializador_id or credito_data.comercializador_id)
        if external
        else credito_data.comercializador_id
    )
    id_externo = (
        credito_data.id_externo.strip()
        if credito_data.id_externo and credito_data.id_externo.strip()
        else None
    )

    nuevo_credito = Credito(
        cliente_cuil=cliente.cuil,
        socio_originador_id=socio_id,
        comision_id=credito_data.comision_id,
        comercializador_id=resolved_comercializador_id,
        creado_por_usuario_id=user.id if user else None,
        capital=round(float(credito_data.capital or 0.0), 2),
        tna_c_iva=tna_val,
        plazo=plazo_val,
        fecha_emision=credito_data.fecha_emision or date.today(),
        dia_vencimiento=credito_data.dia_vencimiento or 28,
        tipo_credito=credito_data.tipo_credito,
        id_externo=id_externo,
        estado=EstadoCredito.RECHAZADO,
    )

    try:
        db.add(nuevo_credito)
        db.flush()
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=400,
            detail="Ya existe un crédito o solicitud con ese ID Externo para el socio originador seleccionado.",
        )

    registrar_cambio_estado_credito(
        db=db,
        credito=nuevo_credito,
        nuevo_estado=EstadoCredito.RECHAZADO,
        usuario_id=user.id if user else None,
        origen="RECHAZO_ORIGINACION",
        motivo=motivo_clean,
        forzar_registro=True,
    )

    db.expire(cliente, ["creditos"])
    prev_estado = cliente.estado
    prev_estado_str = (
        prev_estado.value
        if hasattr(prev_estado, "value")
        else (str(prev_estado) if prev_estado is not None else None)
    )
    nuevo_estado_cliente = cliente.actualizar_estado()
    if nuevo_estado_cliente != prev_estado_str:
        cliente.estado = prev_estado
        registrar_cambio_estado_cliente(
            db=db,
            cliente=cliente,
            nuevo_estado=nuevo_estado_cliente,
            usuario_id=user.id if user else None,
            origen="CASCADA_CREDITO",
            motivo=f"Actualizado por registro de solicitud rechazada #{nuevo_credito.id}",
        )

    db.commit()
    return {
        "status": "success",
        "message": "Solicitud rechazada registrada exitosamente.",
        "credito_id": nuevo_credito.id,
        "estado": EstadoCredito.RECHAZADO.value,
    }


@router.put("/api/v1/creditos/{credito_id:int}/solicitud")
def update_credito_solicitud(
    credito_id: int,
    data: CreditoSolicitudUpdate,
    db: Session = Depends(get_db),
    current_user: Usuario = Depends(get_current_user),
):
    user = _resolve_user(current_user)
    credito = (
        db.query(Credito)
        .options(
            joinedload(Credito.transferencias),
            joinedload(Credito.cliente),
            joinedload(Credito.cuotas),
        )
        .filter(Credito.id == credito_id)
        .first()
    )
    if not credito:
        raise HTTPException(status_code=404, detail="Crédito no encontrado")

    if user:
        assert_can_access_credito(db, user, credito)

    estado_actual = _estado_str(credito.estado)
    has_cuotas = len(credito.cuotas) > 0
    if estado_actual not in ESTADOS_PRE_APROBACION_VALUES or has_cuotas:
        if user and is_external_user(user):
            raise HTTPException(
                status_code=403,
                detail="Los usuarios externos no pueden editar créditos ya aprobados, rechazados o históricos.",
            )
        raise HTTPException(
            status_code=400,
            detail="Solo se puede editar la solicitud cuando el crédito se encuentra en estado previo a la aprobación y sin cuotas generadas.",
        )

    role = get_user_role_enum(user) if user else None
    if user and role == TipoRolEnum.COMERCIALIZADOR:
        if estado_actual == EstadoCredito.CARGANDO.value:
            if credito.creado_por_usuario_id != user.id:
                raise HTTPException(
                    status_code=403,
                    detail="En estado CARGANDO solo el usuario que creó la solicitud puede modificarla.",
                )
        elif estado_actual != EstadoCredito.OBSERVADO.value:
            raise HTTPException(
                status_code=403,
                detail="El comercializador solo puede editar solicitudes en estado CARGANDO u OBSERVADO.",
            )

    new_socio_id = data.socio_originador_id if data.socio_originador_id is not None else credito.socio_originador_id
    if user and data.socio_originador_id is not None:
        assert_can_access_socio(db, user, new_socio_id)

    new_comision_id = data.comision_id if data.comision_id is not None else credito.comision_id
    tasa_obj = _validate_comision_belongs_to_socio(db, new_socio_id, new_comision_id)

    new_capital = float(data.capital) if data.capital is not None else float(credito.capital)
    _validate_socio_capital_limit(
        db=db,
        cliente_cuil=credito.cliente_cuil,
        socio_originador_id=new_socio_id,
        capital=new_capital,
        exclude_credito_id=credito.id,
    )

    if data.capital is not None:
        credito.capital = data.capital
    if data.tna_c_iva is not None:
        credito.tna_c_iva = data.tna_c_iva
    if data.plazo is not None:
        credito.plazo = data.plazo
    if data.socio_originador_id is not None:
        credito.socio_originador_id = data.socio_originador_id
    if data.comision_id is not None:
        credito.comision_id = data.comision_id
    if data.comercializador_id is not None and not (
        user and (user.comercializador_id or role == TipoRolEnum.COMERCIALIZADOR)
    ):
        credito.comercializador_id = data.comercializador_id
    if data.fecha_emision is not None:
        credito.fecha_emision = data.fecha_emision
    if data.dia_vencimiento is not None:
        credito.dia_vencimiento = data.dia_vencimiento
    if data.tipo_credito is not None:
        credito.tipo_credito = data.tipo_credito
    if data.id_externo is not None:
        credito.id_externo = data.id_externo

    db.flush()
    try:
        credito.validar_politicas(db)
    except ValueError as e:
        db.rollback()
        raise HTTPException(status_code=400, detail=str(e))

    if data.transferencias is not None:
        db.query(DocumentoLegajo).filter(
            DocumentoLegajo.credito_id == credito.id,
            DocumentoLegajo.transferencia_id.isnot(None),
        ).update({DocumentoLegajo.transferencia_id: None}, synchronize_session=False)
        db.query(Transferencia).filter(Transferencia.credito_id == credito.id).delete(synchronize_session=False)

        comision_ref = tasa_obj or (
            db.query(TasaYComision).filter(TasaYComision.id == credito.comision_id).first()
            if credito.comision_id is not None
            else None
        )
        if comision_ref and getattr(comision_ref, "porcentaje_sellado", 0):
            porcentaje = float(comision_ref.porcentaje_sellado)
            if porcentaje > 0:
                db.add(
                    Transferencia(
                        credito_id=credito.id,
                        cbu="0000000000000000000000",
                        monto=float(credito.capital) * porcentaje,
                        cuit="",
                        razon_social="Sellado",
                    )
                )

        for t_data in data.transferencias:
            db.add(
                Transferencia(
                    credito_id=credito.id,
                    cbu=t_data.cbu,
                    monto=t_data.monto,
                    cuit=t_data.cuit,
                    razon_social=t_data.razon_social,
                )
            )

    db.commit()
    return {
        "status": "success",
        "message": "Solicitud actualizada exitosamente.",
        "credito_id": credito.id,
        "estado": estado_actual,
    }


@router.post("/api/v1/creditos/{credito_id:int}/enviar-analisis")
def enviar_credito_a_analisis(
    credito_id: int,
    db: Session = Depends(get_db),
    current_user: Usuario = Depends(get_current_user),
):
    user = _resolve_user(current_user)
    credito = db.query(Credito).filter(Credito.id == credito_id).first()
    if not credito:
        raise HTTPException(status_code=404, detail="Crédito no encontrado")

    if user:
        assert_can_access_credito(db, user, credito)

    estado_actual = _estado_str(credito.estado)
    if estado_actual not in (EstadoCredito.CARGANDO.value, EstadoCredito.OBSERVADO.value):
        raise HTTPException(
            status_code=400,
            detail="Solo se pueden enviar a análisis solicitudes en estado CARGANDO u OBSERVADO.",
        )

    role = get_user_role_enum(user) if user else None
    if user and is_external_user(user):
        if role == TipoRolEnum.COMERCIALIZADOR and credito.creado_por_usuario_id != user.id:
            raise HTTPException(
                status_code=403,
                detail="Solo el comercializador creador puede enviar esta solicitud.",
            )

    docs_count = db.query(DocumentoLegajo).filter(DocumentoLegajo.credito_id == credito_id).count()
    if docs_count == 0:
        raise HTTPException(
            status_code=400,
            detail="Debe cargar al menos un documento en el legajo antes de enviar la solicitud a análisis.",
        )

    if role == TipoRolEnum.COMERCIALIZADOR:
        nuevo_estado = EstadoCredito.PENDIENTE_ANALISIS
    else:
        nuevo_estado = EstadoCredito.ANALIZADO

    registrar_cambio_estado_credito(
        db=db,
        credito=credito,
        nuevo_estado=nuevo_estado,
        usuario_id=user.id if user else None,
        origen="ENVIO_ANALISIS",
        motivo=f"Solicitud enviada a {nuevo_estado.value}",
    )
    db.commit()
    return {
        "status": "success",
        "message": f"Solicitud enviada a {nuevo_estado.value}.",
        "credito_id": credito.id,
        "estado": nuevo_estado.value,
    }

@router.patch("/api/v1/creditos/{credito_id:int}/estado")
def update_credito_estado(
    credito_id: int,
    data: CreditoEstadoUpdate,
    db: Session = Depends(get_db),
    current_user: Usuario = Depends(get_current_user)
):
    import logging
    logger = logging.getLogger(__name__)
    user = _resolve_user(current_user)

    credito = (
        db.query(Credito)
        .options(joinedload(Credito.cuotas), joinedload(Credito.cliente), joinedload(Credito.comision))
        .filter(Credito.id == credito_id)
        .first()
    )
    if not credito:
        raise HTTPException(status_code=404, detail="Crédito no encontrado")

    if user:
        assert_can_access_credito(db, user, credito)

    try:
        nuevo_estado = EstadoCredito(data.estado.upper())
    except ValueError:
        raise HTTPException(status_code=400, detail="Estado inválido.")

    estado_anterior_str = _estado_str(credito.estado)
    docs_count, has_signed_doc = _get_credit_docs_summary(db, credito.id)
    has_cuotas = len(credito.cuotas) > 0
    role = get_user_role_enum(user) if user else None

    if (
        estado_anterior_str == EstadoCredito.RECHAZADO.value
        and not has_cuotas
        and nuevo_estado != EstadoCredito.RECHAZADO
    ):
        raise HTTPException(
            status_code=400,
            detail="No se puede reactivar una solicitud rechazada sin cronograma de cuotas; registre una nueva solicitud de crédito.",
        )

    if user and role == TipoRolEnum.COMERCIALIZADOR:
        if not (
            estado_anterior_str == EstadoCredito.CARGANDO.value
            and nuevo_estado == EstadoCredito.RECHAZADO
            and credito.creado_por_usuario_id == user.id
        ):
            raise HTTPException(
                status_code=403,
                detail="El comercializador no tiene permisos para realizar esta transición de estado.",
            )
    elif user and role in (TipoRolEnum.ANALISTA_EXTERNO, TipoRolEnum.GERENTE_EXTERNO):
        if estado_anterior_str in (
            EstadoCredito.APROBADO.value,
            EstadoCredito.ACTIVO.value,
            EstadoCredito.MOROSO.value,
            EstadoCredito.CANCELADO.value,
            EstadoCredito.JUDICIAL.value,
            EstadoCredito.INCOBRABLE.value,
        ) or (estado_anterior_str == EstadoCredito.FIRMADO.value and has_cuotas):
            raise HTTPException(
                status_code=403,
                detail="Los usuarios externos no pueden modificar el estado de créditos ya aprobados o históricos.",
            )

        if nuevo_estado == EstadoCredito.ANALIZADO:
            if estado_anterior_str not in (
                EstadoCredito.CARGANDO.value,
                EstadoCredito.PENDIENTE_ANALISIS.value,
                EstadoCredito.OBSERVADO.value,
            ):
                raise HTTPException(
                    status_code=400,
                    detail="Solo se puede pasar a ANALIZADO desde CARGANDO, PENDIENTE_ANALISIS u OBSERVADO.",
                )
            if docs_count < 1:
                raise HTTPException(
                    status_code=400,
                    detail="Debe cargar al menos un documento en el legajo antes de pasar el crédito a ANALIZADO.",
                )
        elif nuevo_estado == EstadoCredito.FIRMADO:
            if estado_anterior_str != EstadoCredito.ANALIZADO.value:
                raise HTTPException(
                    status_code=400,
                    detail="Solo se puede pasar a FIRMADO desde estado ANALIZADO.",
                )
            if not has_signed_doc:
                raise HTTPException(
                    status_code=400,
                    detail="No se puede pasar a FIRMADO/APROBADO sin al menos un documento marcado como legajo firmado.",
                )
        elif nuevo_estado == EstadoCredito.OBSERVADO:
            if estado_anterior_str != EstadoCredito.PENDIENTE_ANALISIS.value:
                raise HTTPException(
                    status_code=403,
                    detail="Solo se puede observar un crédito desde PENDIENTE_ANALISIS.",
                )
            if data.motivo is None or data.motivo.strip() == "":
                raise HTTPException(
                    status_code=400,
                    detail="Debe ingresar un motivo obligatorio para observar el crédito.",
                )
        elif nuevo_estado == EstadoCredito.RECHAZADO:
            if estado_anterior_str not in (
                EstadoCredito.CARGANDO.value,
                EstadoCredito.PENDIENTE_ANALISIS.value,
                EstadoCredito.OBSERVADO.value,
            ):
                raise HTTPException(
                    status_code=403,
                    detail="No tiene permisos para rechazar un crédito en este estado.",
                )
        else:
            raise HTTPException(
                status_code=403,
                detail="Los usuarios externos no tienen permisos para realizar esta transición de estado.",
            )
    else:
        if nuevo_estado == EstadoCredito.OBSERVADO:
            if estado_anterior_str not in ESTADOS_PRE_APROBACION_VALUES or has_cuotas:
                raise HTTPException(
                    status_code=400,
                    detail="Solo se pueden observar créditos en etapa previa a la aprobación.",
                )
            if data.motivo is None or data.motivo.strip() == "":
                raise HTTPException(
                    status_code=400,
                    detail="Debe ingresar un motivo obligatorio para observar el crédito.",
                )

        if (
            nuevo_estado in (EstadoCredito.FIRMADO, EstadoCredito.APROBADO)
            and estado_anterior_str in ESTADOS_PRE_APROBACION_VALUES
            and not has_cuotas
            and not has_signed_doc
        ):
            raise HTTPException(
                status_code=400,
                detail="No se puede pasar a FIRMADO/APROBADO sin al menos un documento marcado como legajo firmado.",
            )

    if nuevo_estado == EstadoCredito.RECHAZADO:
        if data.motivo is None or data.motivo.strip() == "":
            raise HTTPException(
                status_code=400,
                detail="Debe ingresar un motivo obligatorio para rechazar el crédito.",
            )

        cuota_ids = [c.id for c in credito.cuotas if c.id is not None]
        if cuota_ids:
            has_cobranzas = (
                db.query(Cobranza.id)
                .filter(Cobranza.cuota_id.in_(cuota_ids))
                .first()
            )
            if has_cobranzas:
                raise HTTPException(
                    status_code=400,
                    detail="No se puede rechazar el crédito porque posee cobranzas registradas.",
                )

            has_liquidaciones = (
                db.query(LiquidacionCuotaCedida.id)
                .filter(LiquidacionCuotaCedida.cuota_id.in_(cuota_ids))
                .first()
            )
            if has_liquidaciones:
                raise HTTPException(
                    status_code=400,
                    detail="No se puede rechazar el crédito porque posee liquidaciones asociadas.",
                )

            has_cesion_estado = any(
                (c.estado_cesion.value if hasattr(c.estado_cesion, "value") else str(c.estado_cesion))
                not in (
                    EstadoCuotaCedida.NO_VENDIDA.value,
                    EstadoCuotaCedida.NO_COMPRADA.value,
                    "NO_VENDIDA",
                    "NO_COMPRADA",
                )
                for c in credito.cuotas
            )
            has_venta_cartera = (
                db.query(OperacionCartera.id)
                .join(Cartera, OperacionCartera.cartera_id == Cartera.id)
                .filter(
                    OperacionCartera.cuota_id.in_(cuota_ids),
                    Cartera.tipo_operacion == TipoOperacionCartera.VENTA,
                )
                .first()
            )
            if has_cesion_estado or has_venta_cartera:
                raise HTTPException(
                    status_code=400,
                    detail="No se puede rechazar el crédito porque posee cuotas cedidas/vendidas en cartera.",
                )

    if (
        nuevo_estado == EstadoCredito.APROBADO
        and estado_anterior_str in ESTADOS_PRE_APROBACION_VALUES
        and not has_cuotas
    ):
        _validate_socio_capital_limit(
            db=db,
            cliente_cuil=credito.cliente_cuil,
            socio_originador_id=credito.socio_originador_id,
            capital=float(credito.capital),
            exclude_credito_id=credito.id,
        )
        try:
            credito.validar_politicas(db)
        except ValueError as e:
            raise HTTPException(status_code=400, detail=str(e))

        originator = LoanOriginator(db_session=db)
        originator.generate_schedule_for_existing_credit(credito, commit=False)
        db.expire(credito, ["cuotas"])

        try:
            from src.logic.uif.riesgo_cliente import calculo
            calculo(cuil=credito.cliente_cuil, save=True, update_at=credito.fecha_emision, db=db)
        except Exception as e:
            logger.error(f"Error al calcular el riesgo UIF (aprobación crédito): {str(e)}")

    registrar_cambio_estado_credito(
        db=db,
        credito=credito,
        nuevo_estado=nuevo_estado,
        usuario_id=user.id if user else None,
        motivo=data.motivo,
        origen="MANUAL"
    )

    if nuevo_estado == EstadoCredito.RECHAZADO:
        for cuota in credito.cuotas:
            cuota.estado = EstadoCuota.ANULADA
    else:
        hoy = date.today()
        if estado_anterior_str == EstadoCredito.RECHAZADO.value:
            for cuota in credito.cuotas:
                cuota_est = cuota.estado.value if hasattr(cuota.estado, "value") else str(cuota.estado)
                if cuota_est == EstadoCuota.ANULADA.value:
                    if cuota.fecha_vencimiento and normalize_date(cuota.fecha_vencimiento, as_type=date) < hoy:
                        cuota.estado = EstadoCuota.MOROSA
                    else:
                        cuota.estado = EstadoCuota.PENDIENTE

        if nuevo_estado == EstadoCredito.INCOBRABLE:
            for cuota in credito.cuotas:
                cuota_est = cuota.estado.value if hasattr(cuota.estado, "value") else str(cuota.estado)
                if cuota_est not in [
                    EstadoCuota.CANCELADA.value,
                    EstadoCuota.NO_COMPRADA.value,
                    "NO_COMPRADA",
                    EstadoCuota.ANULADA.value,
                ]:
                    cuota.estado = EstadoCuota.INCOBRABLE.value
        elif nuevo_estado == EstadoCredito.ACTIVO:
            for cuota in credito.cuotas:
                cuota_est = cuota.estado.value if hasattr(cuota.estado, "value") else str(cuota.estado)
                if cuota_est == EstadoCuota.INCOBRABLE.value:
                    cuota.estado = EstadoCuota.PENDIENTE
                    cuota.actualizar_estado(hoy)

    db.flush()
    cliente = credito.cliente or (
        db.query(Cliente).filter(Cliente.cuil == credito.cliente_cuil).first()
        if credito.cliente_cuil
        else None
    )
    if cliente:
        db.expire(cliente, ["creditos"])
        prev_estado = cliente.estado
        prev_estado_str = (
            prev_estado.value
            if hasattr(prev_estado, "value")
            else (str(prev_estado) if prev_estado is not None else None)
        )
        nuevo_estado_cliente = cliente.actualizar_estado()
        if nuevo_estado_cliente != prev_estado_str:
            cliente.estado = prev_estado
            registrar_cambio_estado_cliente(
                db=db,
                cliente=cliente,
                nuevo_estado=nuevo_estado_cliente,
                usuario_id=user.id if user else None,
                origen="CASCADA_CREDITO",
                motivo=f"Actualizado por cambio de estado del crédito #{credito.id} a {nuevo_estado.value}",
            )

    db.commit()
    return {"status": "success", "message": "Estado actualizado"}

@router.patch("/api/v1/creditos/{credito_id:int}/correr-vencimientos")
def correr_vencimientos_credito(
    credito_id: int,
    data: CreditoCorrerVencimientos,
    db: Session = Depends(get_db),
    current_user: Usuario = Depends(get_current_user)
):
    _enforce_external_block(_resolve_user(current_user), "Los usuarios externos no pueden correr vencimientos.")
    if data.meses == 0:
        raise HTTPException(status_code=400, detail="La cantidad de meses debe ser distinta de 0.")

    credito = (
        db.query(Credito)
        .options(
            joinedload(Credito.cuotas).joinedload(Cuota.cobranzas),
            joinedload(Credito.cuotas).joinedload(Cuota.liquidaciones),
        )
        .filter(Credito.id == credito_id)
        .first()
    )
    if not credito:
        raise HTTPException(status_code=404, detail="Crédito no encontrado")

    estado_cred_str = credito.estado.value if hasattr(credito.estado, "value") else str(credito.estado)
    if estado_cred_str == EstadoCredito.RECHAZADO.value:
        raise HTTPException(
            status_code=400,
            detail="No se pueden correr los vencimientos de un crédito en estado RECHAZADO.",
        )

    cuotas_elegibles = [
        c for c in credito.cuotas
        if (c.estado.value if hasattr(c.estado, "value") else str(c.estado))
        not in [
            EstadoCuota.CANCELADA.value,
            EstadoCuota.NO_COMPRADA.value,
            "NO_COMPRADA",
            EstadoCuota.ANULADA.value,
        ]
    ]

    if not cuotas_elegibles:
        raise HTTPException(
            status_code=400,
            detail="El crédito no posee cuotas no canceladas disponibles para desplazar."
        )

    from dateutil.relativedelta import relativedelta
    hoy = date.today()
    dia_vto = credito.dia_vencimiento

    for cuota in cuotas_elegibles:
        if not cuota.fecha_vencimiento:
            continue
        target_month = cuota.fecha_vencimiento + relativedelta(months=data.meses)
        if dia_vto and cuota.nro_cuota != 99:
            try:
                nueva_fecha = target_month.replace(day=dia_vto)
            except ValueError:
                nueva_fecha = target_month + relativedelta(day=31)
        else:
            nueva_fecha = target_month
        cuota.fecha_vencimiento = nueva_fecha
        cuota.actualizar_estado(hoy)
        cuota.actualizar_estado_cedido(hoy)

    estado_anterior_str = credito.estado.value if hasattr(credito.estado, "value") else str(credito.estado)
    if estado_anterior_str in [EstadoCredito.ACTIVO.value, EstadoCredito.MOROSO.value]:
        nuevo_estado_str = credito.actualizar_estado()
        if nuevo_estado_str != estado_anterior_str:
            credito.estado = EstadoCredito(estado_anterior_str)
            sentido = f"+{data.meses}" if data.meses > 0 else str(data.meses)
            motivo_audit = (
                f"Corrimiento de vencimientos ({sentido} meses) - {data.motivo.strip()}"
                if data.motivo and data.motivo.strip()
                else f"Corrimiento de vencimientos ({sentido} meses)"
            )
            registrar_cambio_estado_credito(
                db=db,
                credito=credito,
                nuevo_estado=EstadoCredito(nuevo_estado_str),
                usuario_id=current_user.id if current_user else None,
                motivo=motivo_audit,
                origen="CORRIMIENTO_VTO"
            )

    db.commit()
    return {
        "status": "success",
        "message": f"Se desplazaron {len(cuotas_elegibles)} cuotas ({'+' if data.meses > 0 else ''}{data.meses} meses).",
        "cuotas_modificadas": len(cuotas_elegibles),
        "estado_credito": credito.estado.value if hasattr(credito.estado, "value") else str(credito.estado)
    }

@router.get("/api/v1/creditos/{credito_id:int}/historial-estados", response_model=List[HistorialEstadoCreditoOut])
def get_historial_credito_estados(
    credito_id: int,
    db: Session = Depends(get_db),
    current_user: Usuario = Depends(get_current_user),
):
    user = _resolve_user(current_user)
    credito = db.query(Credito).filter(Credito.id == credito_id).first()
    if not credito:
        raise HTTPException(status_code=404, detail="Crédito no encontrado")
    if user:
        assert_can_access_credito(db, user, credito)

    registros = (
        db.query(HistorialEstadoCredito)
        .options(joinedload(HistorialEstadoCredito.usuario))
        .filter(HistorialEstadoCredito.credito_id == credito_id)
        .order_by(HistorialEstadoCredito.fecha_cambio.desc())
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
            HistorialEstadoCreditoOut(
                id=reg.id,
                credito_id=reg.credito_id,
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

@router.get("/api/v1/creditos/{credito_id:int}/cuotas")
def get_credito_cuotas(
    credito_id: int,
    db: Session = Depends(get_db),
    current_user: Usuario = Depends(get_current_user),
):
    user = _resolve_user(current_user)
    if user:
        credito = db.query(Credito).filter(Credito.id == credito_id).first()
        if not credito:
            raise HTTPException(status_code=404, detail="Crédito no encontrado")
        assert_can_access_credito(db, user, credito)
    cuotas = db.query(Cuota).options(joinedload(Cuota.cobranzas)).filter(Cuota.credito_id == credito_id).order_by(Cuota.nro_cuota).all()
    
    result = []
    for c in cuotas:
        cap = float(c.capital or 0.0)
        inte = float(c.interes or 0.0)
        iva_val = float(c.iva or 0.0)
        total_esperado = round(cap + inte + iva_val, 2)
        total_cobrado = 0.0
        detalle_cobranzas = []
        
        sorted_cobranzas = sorted(c.cobranzas, key=lambda cob: cob.fecha)
        for cob in sorted_cobranzas:
            cob_cap = float(cob.capital or 0.0)
            cob_int = float(cob.interes or 0.0)
            cob_iva = float(cob.iva or 0.0)
            tot = round(cob_cap + cob_int + cob_iva, 2)
            total_cobrado += tot
            detalle_cobranzas.append({
                "id": cob.id,
                "fecha": cob.fecha.strftime("%d/%m/%Y"),
                "tipo": cob.tipo_cobranza.value if hasattr(cob.tipo_cobranza, "value") else str(cob.tipo_cobranza),
                "capital": round(cob_cap, 2),
                "interes": round(cob_int, 2),
                "iva": round(cob_iva, 2),
                "total": tot
            })
            
        total_cobrado = round(total_cobrado, 2)
        saldo = round(total_esperado - total_cobrado, 2)
        
        result.append({
            "nro_cuota": c.nro_cuota,
            "vencimiento": c.fecha_vencimiento.strftime("%d/%m/%Y"),
            "capital": round(cap, 2),
            "interes": round(inte, 2),
            "iva": round(iva_val, 2),
            "total_esperado": total_esperado,
            "total_cobrado": total_cobrado,
            "saldo_pendiente": saldo,
            "estado": c.estado.value if hasattr(c.estado, "value") else str(c.estado),
            "detalle_cobranzas": detalle_cobranzas
        })
        
    return result

@router.get("/api/v1/creditos/{credito_id:int}/transferencias")
def get_credito_transferencias(
    credito_id: int,
    db: Session = Depends(get_db),
    current_user: Usuario = Depends(get_current_user),
):
    user = _resolve_user(current_user)
    credito = db.query(Credito).filter(Credito.id == credito_id).first()
    if not credito:
        raise HTTPException(status_code=404, detail="Crédito no encontrado")
    if user:
        assert_can_access_credito(db, user, credito)
        
    transferencias = db.query(Transferencia).filter(Transferencia.credito_id == credito_id).all()
    
    result = []
    for t in transferencias:
        result.append({
            "id": t.id,
            "cbu": t.cbu,
            "monto": float(t.monto),
            "cuit": t.cuit,
            "razon_social": t.razon_social
        })
    return result

def _chunked(seq: List[int], size: int = 500):
    """Divide una lista de IDs en bloques seguros para cláusulas IN en SQLite y PostgreSQL."""
    for idx in range(0, len(seq), size):
        yield seq[idx : idx + size]


def _get_primer_vencimiento(cuotas: List[Cuota]) -> str:
    cuotas_con_fecha = [cuota for cuota in cuotas if cuota.fecha_vencimiento is not None]
    if not cuotas_con_fecha:
        return "-"
    primera = next((cuota for cuota in cuotas_con_fecha if cuota.nro_cuota == 1), None)
    if primera is None:
        cuotas_normales = [cuota for cuota in cuotas_con_fecha if cuota.nro_cuota != 99]
        candidatas = cuotas_normales or cuotas_con_fecha
        primera = min(candidatas, key=lambda cuota: cuota.nro_cuota)
    fv = primera.fecha_vencimiento
    return fv.strftime("%Y-%m-%d") if hasattr(fv, "strftime") else str(fv)


@router.get("/api/v1/creditos")
def get_creditos_list(
    skip: int = 0,
    limit: int = 1000,
    fecha_corte: Optional[date] = Query(None, description="Fecha de corte para calcular mora"),
    id: Optional[str] = None,
    id_externo: Optional[str] = None,
    originador: Optional[str] = None,
    cuil: Optional[str] = None,
    plazo: Optional[str] = None,
    tna: Optional[str] = None,
    id_tasa: Optional[str] = None,
    estado: Optional[str] = None,
    tipo_credito: Optional[str] = None,
    fecha: Optional[str] = None,
    capital_min: Optional[float] = None,
    capital_max: Optional[float] = None,
    saldo_mora_min: Optional[float] = None,
    saldo_mora_max: Optional[float] = None,
    dias_mora_min: Optional[float] = None,
    dias_mora_max: Optional[float] = None,
    db: Session = Depends(get_db),
    current_user: Usuario = Depends(get_current_user),
):
    if fecha_corte is None:
        fecha_corte = date.today()

    user = _resolve_user(current_user)
    query = db.query(Credito).options(
        joinedload(Credito.cliente),
        joinedload(Credito.socio_originador),
        joinedload(Credito.comercializador),
        joinedload(Credito.creado_por_usuario),
        noload(Credito.cuotas),
        noload(Credito.documentos_legajo),
    )
    if user:
        query = apply_credito_scope(query, db, user)

    if id:
        ids = [int(i.strip()) for i in id.split(",") if i.strip().isdigit()]
        if ids:
            query = query.filter(Credito.id.in_(ids))
    if id_externo:
        query = query.filter(Credito.id_externo.ilike(f"%{id_externo}%"))
    if cuil:
        query = query.filter(Credito.cliente_cuil.like(f"%{cuil}%"))
    if plazo:
        plazos = [int(p.strip()) for p in plazo.split(",") if p.strip().isdigit()]
        if plazos:
            query = query.filter(Credito.plazo.in_(plazos))
    if estado:
        estados = estado.split(",")
        query = query.filter(Credito.estado.in_(estados))
    if tipo_credito:
        tipos = tipo_credito.split(",")
        query = query.filter(Credito.tipo_credito.in_(tipos))
    if capital_min is not None:
        query = query.filter(Credito.capital >= capital_min)
    if capital_max is not None:
        query = query.filter(Credito.capital <= capital_max)
    if fecha:
        fechas = [f.strip() for f in fecha.split(",")]
        query = query.filter(Credito.fecha_emision.in_(fechas))

    creditos = query.order_by(Credito.id.desc()).all()
    credito_ids = [c.id for c in creditos]
    latest_motivos: Dict[int, Optional[str]] = {}
    docs_map: Dict[int, Tuple[int, bool]] = {}
    cuotas_count_map: Dict[int, int] = {}
    primer_vto_map: Dict[int, str] = {}
    mora_map: Dict[int, Tuple[float, int]] = {}

    if credito_ids:
        for chunk in _chunked(credito_ids):
            hist_rows = (
                db.query(HistorialEstadoCredito.credito_id, HistorialEstadoCredito.motivo)
                .filter(HistorialEstadoCredito.credito_id.in_(chunk))
                .order_by(
                    HistorialEstadoCredito.credito_id.asc(),
                    HistorialEstadoCredito.fecha_cambio.desc(),
                    HistorialEstadoCredito.id.desc(),
                )
                .all()
            )
            for h_cred_id, h_motivo in hist_rows:
                if h_cred_id not in latest_motivos:
                    latest_motivos[h_cred_id] = h_motivo

            for cid, cnt, signed_cnt in (
                db.query(
                    DocumentoLegajo.credito_id,
                    func.count(DocumentoLegajo.id),
                    func.sum(case((DocumentoLegajo.es_legajo_firmado == True, 1), else_=0)),
                )
                .filter(DocumentoLegajo.credito_id.in_(chunk))
                .group_by(DocumentoLegajo.credito_id)
                .all()
            ):
                docs_map[cid] = (int(cnt or 0), bool(signed_cnt and signed_cnt > 0))

            missing_c1_ids: List[int] = []
            for cid, cnt, vto_c1 in (
                db.query(
                    Cuota.credito_id,
                    func.count(Cuota.id),
                    func.min(case((Cuota.nro_cuota == 1, Cuota.fecha_vencimiento), else_=None)),
                )
                .filter(Cuota.credito_id.in_(chunk))
                .group_by(Cuota.credito_id)
                .all()
            ):
                cuotas_count_map[cid] = int(cnt or 0)
                if vto_c1 is not None:
                    primer_vto_map[cid] = (
                        vto_c1.strftime("%Y-%m-%d") if hasattr(vto_c1, "strftime") else str(vto_c1)
                    )
                elif cnt:
                    missing_c1_ids.append(cid)

            if missing_c1_ids:
                fallback_by_cred: Dict[int, List[Tuple[int, Any]]] = {}
                for cid, nro, fv in (
                    db.query(Cuota.credito_id, Cuota.nro_cuota, Cuota.fecha_vencimiento)
                    .filter(
                        Cuota.credito_id.in_(missing_c1_ids),
                        Cuota.fecha_vencimiento.isnot(None),
                    )
                    .all()
                ):
                    fallback_by_cred.setdefault(cid, []).append((nro, fv))
                for cid, rows in fallback_by_cred.items():
                    normales = [row for row in rows if row[0] != 99]
                    candidatas = normales or rows
                    _, fv = min(candidatas, key=lambda row: row[0])
                    primer_vto_map[cid] = (
                        fv.strftime("%Y-%m-%d") if hasattr(fv, "strftime") else str(fv)
                    )

        eligible_mora_ids = [
            c.id
            for c in creditos
            if (_estado_str(c.estado) or "-") != EstadoCredito.RECHAZADO.value
            and not (
                (_estado_str(c.estado) or "-") in ESTADOS_PRE_APROBACION_VALUES
                and cuotas_count_map.get(c.id, 0) == 0
            )
        ]

        if eligible_mora_ids:
            mora_accum: Dict[int, List[Any]] = {}
            for chunk in _chunked(eligible_mora_ids):
                cob_subq = (
                    db.query(
                        Cobranza.cuota_id.label("cuota_id"),
                        func.sum(
                            func.coalesce(Cobranza.capital, 0.0)
                            + func.coalesce(Cobranza.interes, 0.0)
                            + func.coalesce(Cobranza.iva, 0.0)
                        ).label("total_cobrado"),
                    )
                    .join(Cuota, Cobranza.cuota_id == Cuota.id)
                    .filter(
                        Cuota.credito_id.in_(chunk),
                        Cuota.fecha_vencimiento <= fecha_corte,
                    )
                    .group_by(Cobranza.cuota_id)
                    .subquery()
                )

                mora_rows = (
                    db.query(
                        Cuota.credito_id,
                        Cuota.fecha_vencimiento,
                        Cuota.estado,
                        Cuota.capital,
                        Cuota.interes,
                        Cuota.iva,
                        func.coalesce(cob_subq.c.total_cobrado, 0.0),
                    )
                    .outerjoin(cob_subq, Cuota.id == cob_subq.c.cuota_id)
                    .filter(
                        Cuota.credito_id.in_(chunk),
                        Cuota.fecha_vencimiento <= fecha_corte,
                    )
                    .all()
                )

                for q_cred_id, q_vto, q_est, q_cap, q_int, q_iva, cob_total in mora_rows:
                    cuota_est_str = q_est.value if hasattr(q_est, "value") else (str(q_est) if q_est else "")
                    if q_est in (EstadoCuota.NO_COMPRADA, EstadoCuota.ANULADA) or cuota_est_str in (
                        EstadoCuota.NO_COMPRADA.value,
                        "NO_COMPRADA",
                        EstadoCuota.ANULADA.value,
                    ):
                        continue
                    c_capital = float(q_cap) if q_cap is not None else 0.0
                    c_interes = float(q_int) if q_int is not None else 0.0
                    c_iva = float(q_iva) if q_iva is not None else 0.0
                    total_esperado = round(c_capital + c_interes + c_iva, 2)
                    total_cobrado = round(float(cob_total or 0.0), 2)
                    saldo_pendiente = round(total_esperado - total_cobrado, 2)
                    if saldo_pendiente > 0.01:
                        acc = mora_accum.setdefault(q_cred_id, [0.0, None])
                        acc[0] += float(saldo_pendiente)
                        if acc[1] is None or q_vto < acc[1]:
                            acc[1] = q_vto

            for cid, (saldo_sum, min_vto) in mora_accum.items():
                dias = max(0, (fecha_corte - min_vto).days) if min_vto else 0
                mora_map[cid] = (float(round(saldo_sum, 2)), dias)

    result = []

    for c in creditos:
        socio = c.socio_originador.razon_social if c.socio_originador else "-"
        if originador and originador.lower() not in socio.lower():
            continue
        if tna and tna not in str(c.tna_c_iva):
            continue
        if id_tasa and id_tasa not in str(c.comision_id):
            continue

        saldo_mora_val, dias_mora = mora_map.get(c.id, (0.0, 0))

        if saldo_mora_min is not None and saldo_mora_val < saldo_mora_min:
            continue
        if saldo_mora_max is not None and saldo_mora_val > saldo_mora_max:
            continue
        if dias_mora_min is not None and dias_mora < dias_mora_min:
            continue
        if dias_mora_max is not None and dias_mora > dias_mora_max:
            continue

        docs_count, tiene_legajo_firmado = docs_map.get(c.id, (0, False))
        nombre_cliente = f"{c.cliente.apellido}, {c.cliente.nombre}" if c.cliente else "-"
        origen = c.origen.value if hasattr(c.origen, 'value') else str(c.origen)
        result.append({
            "ID": c.id,
            "ID Externo": c.id_externo or "-",
            "Cliente CUIL": c.cliente_cuil,
            "Cliente Nombre": nombre_cliente,
            "Origen": origen,
            "Socio Originador": socio,
            "Capital": float(c.capital) if c.capital is not None else 0.0,
            "TNA con IVA": float(c.tna_c_iva) if c.tna_c_iva is not None else 0.0,
            "Plazo": c.plazo if c.plazo is not None else 0,
            "Fecha Emisión": c.fecha_emision.strftime("%Y-%m-%d") if hasattr(c.fecha_emision, 'strftime') else str(c.fecha_emision),
            "Primer Vencimiento": primer_vto_map.get(c.id, "-"),
            "Estado": c.estado.value if hasattr(c.estado, 'value') else str(c.estado) if c.estado else "-",
            "Tipo Crédito": c.tipo_credito.value if hasattr(c.tipo_credito, 'value') else str(c.tipo_credito) if c.tipo_credito else "-",
            "Día Vto": c.dia_vencimiento,
            "ID Tasa Comision": c.comision_id,
            "Saldo en Mora": saldo_mora_val,
            "Días de Mora": dias_mora,
            "Comercializador": c.comercializador.nombre if c.comercializador else "-",
            "Creado Por Usuario ID": c.creado_por_usuario_id,
            "Creado Por": c.creado_por_usuario.nombre_completo if c.creado_por_usuario else "-",
            "Documentos Count": docs_count,
            "Tiene Legajo Firmado": tiene_legajo_firmado,
            "Ultimo Motivo": latest_motivos.get(c.id),
        })

    return {
        "items": result[skip : skip + limit],
        "total": len(result)
    }

project_root = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
UPLOAD_DIR = os.path.join(project_root, "data", "uploads", "legajos")


@router.delete("/api/v1/creditos/{credito_id:int}")
def delete_credito(
    credito_id: int,
    db: Session = Depends(get_db),
    current_user: Usuario = Depends(get_current_user),
):
    user = _resolve_user(current_user)
    _enforce_external_block(user, "Los usuarios externos no pueden eliminar créditos.")
    credito = (
        db.query(Credito)
        .options(joinedload(Credito.cuotas).joinedload(Cuota.cobranzas))
        .filter(Credito.id == credito_id)
        .first()
    )
    if not credito:
        raise HTTPException(status_code=404, detail="Crédito no encontrado")

    estado_actual = credito.estado.value if hasattr(credito.estado, "value") else str(credito.estado)
    if estado_actual == EstadoCredito.RECHAZADO.value:
        if user is not None and get_user_role_enum(user) != TipoRolEnum.ADMINISTRADOR:
            raise HTTPException(
                status_code=403,
                detail="Solo un usuario con rol Administrador puede eliminar una solicitud o crédito en estado RECHAZADO.",
            )
    elif estado_actual not in (
        EstadoCredito.APROBADO.value,
        EstadoCredito.FIRMADO.value,
    ):
        raise HTTPException(
            status_code=400,
            detail="Solo se puede eliminar un crédito si su estado es APROBADO, FIRMADO o RECHAZADO (este último únicamente por un Administrador).",
        )

    has_cobranzas = any(len(cuota.cobranzas) > 0 for cuota in credito.cuotas)
    if has_cobranzas:
        raise HTTPException(
            status_code=400,
            detail="No se puede eliminar el crédito porque ya tiene cobranzas asociadas."
        )

    cuota_ids = [c.id for c in credito.cuotas if c.id is not None]
    if cuota_ids:
        has_liquidaciones = (
            db.query(LiquidacionCuotaCedida)
            .filter(LiquidacionCuotaCedida.cuota_id.in_(cuota_ids))
            .first()
        )
        if has_liquidaciones:
            raise HTTPException(
                status_code=400,
                detail="No se puede eliminar el crédito porque ya tiene liquidaciones asociadas."
            )

        has_cesion_estado = any(
            (c.estado_cesion.value if hasattr(c.estado_cesion, "value") else str(c.estado_cesion))
            not in (
                EstadoCuotaCedida.NO_VENDIDA.value,
                EstadoCuotaCedida.NO_COMPRADA.value,
                "NO_VENDIDA",
                "NO_COMPRADA",
            )
            for c in credito.cuotas
        )
        has_venta_cartera = (
            db.query(OperacionCartera.id)
            .join(Cartera, OperacionCartera.cartera_id == Cartera.id)
            .filter(
                OperacionCartera.cuota_id.in_(cuota_ids),
                Cartera.tipo_operacion == TipoOperacionCartera.VENTA,
            )
            .first()
        )
        if has_cesion_estado or has_venta_cartera:
            raise HTTPException(
                status_code=400,
                detail="No se puede eliminar el crédito porque ya tiene cuotas cedidas o vendidas en cartera."
            )

    cliente_cuil = credito.cliente_cuil
    docs = db.query(DocumentoLegajo).filter(DocumentoLegajo.credito_id == credito_id).all()
    doc_files = [
        (
            doc.nombre_archivo,
            os.path.basename(doc.ruta_archivo.replace("\\", "/")) if doc.ruta_archivo else None,
        )
        for doc in docs
    ]

    try:
        if cuota_ids:
            db.query(OperacionCartera).filter(OperacionCartera.cuota_id.in_(cuota_ids)).delete(
                synchronize_session=False
            )
        db.query(DocumentoLegajo).filter(DocumentoLegajo.credito_id == credito_id).delete(
            synchronize_session=False
        )
        db.query(Transferencia).filter(Transferencia.credito_id == credito_id).delete(
            synchronize_session=False
        )
        db.query(Cuota).filter(Cuota.credito_id == credito_id).delete(
            synchronize_session=False
        )
        db.query(HistorialEstadoCredito).filter(
            HistorialEstadoCredito.credito_id == credito_id
        ).delete(synchronize_session=False)
        db.query(Credito).filter(Credito.id == credito_id).delete(synchronize_session=False)

        db.flush()
        db.expire_all()

        if cliente_cuil:
            cliente = db.query(Cliente).filter(Cliente.cuil == cliente_cuil).first()
            if cliente:
                cliente.actualizar_estado()

        db.commit()
    except Exception as e:
        db.rollback()
        raise HTTPException(status_code=500, detail=f"Error eliminando el crédito: {str(e)}")

    for nombre_archivo, basename in doc_files:
        if not basename:
            continue
        still_referenced = (
            db.query(DocumentoLegajo)
            .filter(DocumentoLegajo.nombre_archivo == nombre_archivo)
            .first()
        )
        if still_referenced:
            continue
        full_path = os.path.join(UPLOAD_DIR, basename)
        if os.path.isfile(full_path):
            try:
                os.remove(full_path)
            except OSError:
                pass

    return {"status": "success", "message": "Crédito eliminado exitosamente."}

# --- LEGAJO DOCUMENTOS ENDPOINTS ---
def _assert_external_can_modify_legajo_documentos(
    user: Usuario, credito: Credito, estado_cred_str: str
) -> None:
    role = get_user_role_enum(user)
    if estado_cred_str not in (
        EstadoCredito.CARGANDO.value,
        EstadoCredito.OBSERVADO.value,
        EstadoCredito.PENDIENTE_ANALISIS.value,
        EstadoCredito.ANALIZADO.value,
    ):
        raise HTTPException(
            status_code=403,
            detail="Los usuarios externos no pueden modificar documentos en el estado actual del crédito.",
        )
    if estado_cred_str == EstadoCredito.CARGANDO.value and credito.creado_por_usuario_id != user.id:
        raise HTTPException(
            status_code=403,
            detail="En estado CARGANDO solo el creador puede subir documentos.",
        )
    if (
        estado_cred_str in (EstadoCredito.PENDIENTE_ANALISIS.value, EstadoCredito.ANALIZADO.value)
        and role == TipoRolEnum.COMERCIALIZADOR
    ):
        raise HTTPException(
            status_code=403,
            detail="El comercializador solo puede subir documentos mientras el crédito está en CARGANDO u OBSERVADO.",
        )


def _sort_documentos_legajo(docs: List[DocumentoLegajo]) -> List[DocumentoLegajo]:
    return sorted(
        docs,
        key=lambda d: (
            d.orden is None,
            d.orden if d.orden is not None else 0,
            1 if d.transferencia_id is not None else 0,
            d.fecha_subida.timestamp() if getattr(d, "fecha_subida", None) else 0.0,
            d.id or 0,
        ),
    )


@router.post("/api/v1/creditos/{credito_id:int}/documentos", response_model=DocumentoLegajoOut)
async def upload_documento(
    credito_id: int,
    file: UploadFile = File(...),
    transferencia_id: Optional[int] = Form(None),
    es_legajo_firmado: bool = Form(False),
    db: Session = Depends(get_db),
    current_user: Usuario = Depends(get_current_user),
):
    user = _resolve_user(current_user)
    try:
        credito = db.query(Credito).filter(Credito.id == credito_id).first()
        if not credito:
            raise HTTPException(status_code=404, detail="Crédito no encontrado")

        if user:
            assert_can_access_credito(db, user, credito)

        estado_cred_str = _estado_str(credito.estado)
        if estado_cred_str == EstadoCredito.RECHAZADO.value and transferencia_id is not None:
            raise HTTPException(
                status_code=400,
                detail="No se pueden subir comprobantes de transferencia mientras el crédito esté en estado RECHAZADO.",
            )

        if user and is_external_user(user):
            if transferencia_id is not None:
                raise HTTPException(
                    status_code=403,
                    detail="Los usuarios externos no pueden subir comprobantes de transferencia/desembolso.",
                )
            _assert_external_can_modify_legajo_documentos(user, credito, estado_cred_str)
        elif transferencia_id is not None and estado_cred_str in ESTADOS_PRE_APROBACION_VALUES:
            raise HTTPException(
                status_code=400,
                detail=f"No se pueden subir comprobantes de transferencia mientras el crédito esté en estado {estado_cred_str}.",
            )

        os.makedirs(UPLOAD_DIR, exist_ok=True)
        clean_filename = os.path.basename(file.filename or "documento.pdf")
        file_path = os.path.join(UPLOAD_DIR, f"{credito_id}_{clean_filename}")
        
        with open(file_path, "wb") as buffer:
            shutil.copyfileobj(file.file, buffer)
            
        doc_existente = db.query(DocumentoLegajo).filter(
            DocumentoLegajo.credito_id == credito_id,
            DocumentoLegajo.nombre_archivo == clean_filename
        ).first()

        if doc_existente:
            doc_existente.ruta_archivo = file_path
            doc_existente.tipo_archivo = file.content_type
            doc_existente.transferencia_id = transferencia_id
            doc_existente.es_legajo_firmado = bool(es_legajo_firmado)
            nuevo_doc = doc_existente
        else:
            max_orden = (
                db.query(func.max(DocumentoLegajo.orden))
                .filter(DocumentoLegajo.credito_id == credito_id)
                .scalar()
            )
            nuevo_doc = DocumentoLegajo(
                credito_id=credito_id,
                nombre_archivo=clean_filename,
                ruta_archivo=file_path,
                tipo_archivo=file.content_type,
                transferencia_id=transferencia_id,
                es_legajo_firmado=bool(es_legajo_firmado),
                orden=(max_orden + 1) if max_orden is not None else None,
            )
            db.add(nuevo_doc)
        
        if es_legajo_firmado and estado_cred_str == EstadoCredito.ANALIZADO.value:
            registrar_cambio_estado_credito(
                db=db,
                credito=credito,
                nuevo_estado=EstadoCredito.FIRMADO,
                usuario_id=user.id if user else None,
                origen="LEGAJO_FIRMA",
                motivo=f"Subida de legajo firmado: {file.filename}"
            )

        db.commit()
        db.refresh(nuevo_doc)

        if _estado_str(credito.estado) == EstadoCredito.APROBADO.value:
            transferencias = db.query(Transferencia).filter(Transferencia.credito_id == credito_id).all()
            if transferencias:
                todas_con_comprobante = True
                for t in transferencias:
                    doc_count = db.query(DocumentoLegajo).filter(DocumentoLegajo.transferencia_id == t.id).count()
                    if doc_count == 0:
                        todas_con_comprobante = False
                        break
                
                if todas_con_comprobante:
                    registrar_cambio_estado_credito(
                        db=db,
                        credito=credito,
                        nuevo_estado=EstadoCredito.ACTIVO,
                        usuario_id=user.id if user else None,
                        origen="DESEMBOLSO",
                        motivo="Comprobantes de transferencia completos (Crédito activado)"
                    )
                    db.commit()
                    db.refresh(credito)

        return nuevo_doc
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Error interno: {str(e)}")

@router.get("/api/v1/creditos/{credito_id:int}/documentos", response_model=List[DocumentoLegajoOut])
def get_documentos(
    credito_id: int,
    db: Session = Depends(get_db),
    current_user: Usuario = Depends(get_current_user),
):
    user = _resolve_user(current_user)
    if user:
        credito = db.query(Credito).filter(Credito.id == credito_id).first()
        if not credito:
            raise HTTPException(status_code=404, detail="Crédito no encontrado")
        assert_can_access_credito(db, user, credito)
    docs = db.query(DocumentoLegajo).filter(DocumentoLegajo.credito_id == credito_id).all()
    return _sort_documentos_legajo(docs)


@router.post("/api/v1/creditos/{credito_id:int}/documentos/reorder", response_model=List[DocumentoLegajoOut])
def reorder_documentos(
    credito_id: int,
    request: DocumentoLegajoReorderRequest,
    db: Session = Depends(get_db),
    current_user: Usuario = Depends(get_current_user),
):
    user = _resolve_user(current_user)
    credito = db.query(Credito).filter(Credito.id == credito_id).first()
    if not credito:
        raise HTTPException(status_code=404, detail="Crédito no encontrado")

    if user:
        assert_can_access_credito(db, user, credito)
        if is_external_user(user):
            _assert_external_can_modify_legajo_documentos(
                user, credito, _estado_str(credito.estado)
            )

    docs = db.query(DocumentoLegajo).filter(DocumentoLegajo.credito_id == credito_id).all()
    docs_by_id = {d.id: d for d in docs}

    seen_ids = set()
    for item in request.documentos:
        if item.id in seen_ids:
            raise HTTPException(
                status_code=400,
                detail="IDs de documento duplicados en el reordenamiento.",
            )
        if item.id not in docs_by_id:
            raise HTTPException(
                status_code=400,
                detail=f"El documento {item.id} no pertenece al crédito.",
            )
        seen_ids.add(item.id)

    ordered_items = sorted(
        enumerate(request.documentos),
        key=lambda pair: (pair[1].orden, pair[0]),
    )
    for idx, (_, item) in enumerate(ordered_items):
        docs_by_id[item.id].orden = idx

    remaining_docs = _sort_documentos_legajo([d for d in docs if d.id not in seen_ids])
    next_idx = len(ordered_items)
    for doc in remaining_docs:
        doc.orden = next_idx
        next_idx += 1

    db.commit()
    return _sort_documentos_legajo(list(docs_by_id.values()))

@router.delete("/api/v1/creditos/{credito_id:int}/documentos/{doc_id:int}")
def delete_documento(
    credito_id: int,
    doc_id: int,
    db: Session = Depends(get_db),
    current_user: Usuario = Depends(get_current_user),
):
    user = _resolve_user(current_user)
    if user:
        credito = db.query(Credito).filter(Credito.id == credito_id).first()
        if not credito:
            raise HTTPException(status_code=404, detail="Crédito no encontrado")
        assert_can_access_credito(db, user, credito)
        if is_external_user(user):
            estado_cred_str = _estado_str(credito.estado)
            if estado_cred_str == EstadoCredito.CARGANDO.value:
                if credito.creado_por_usuario_id != user.id:
                    raise HTTPException(
                        status_code=403,
                        detail="En estado CARGANDO solo el creador puede eliminar documentos.",
                    )
            elif estado_cred_str != EstadoCredito.OBSERVADO.value:
                raise HTTPException(
                    status_code=403,
                    detail="Los usuarios externos solo pueden eliminar documentos en estado CARGANDO u OBSERVADO.",
                )

    doc = db.query(DocumentoLegajo).filter(DocumentoLegajo.id == doc_id, DocumentoLegajo.credito_id == credito_id).first()
    if not doc:
        raise HTTPException(status_code=404, detail="Documento no encontrado")
        
    basename = os.path.basename(doc.ruta_archivo.replace('\\', '/'))
    full_path = os.path.join(UPLOAD_DIR, basename)
    
    if os.path.exists(full_path):
        os.remove(full_path)
        
    db.delete(doc)
    db.commit()
    return {"status": "success", "message": "Documento eliminado"}

def _merge_uploaded_docs_for_credito(credito_id: int, db: Session) -> BytesIO:
    docs = db.query(DocumentoLegajo).filter(DocumentoLegajo.credito_id == credito_id).all()
    if not docs:
        raise ValueError("No hay documentos para este crédito")

    docs = _sort_documentos_legajo(docs)

    merger = PdfWriter()
    
    for doc in docs:
        basename = os.path.basename(doc.ruta_archivo.replace('\\', '/'))
        full_path = os.path.join(UPLOAD_DIR, basename)
        
        if not os.path.exists(full_path):
            continue
            
        if doc.tipo_archivo.startswith('image/'):
            try:
                img = Image.open(full_path)
                if img.mode != 'RGB':
                    img = img.convert('RGB')
                
                img_pdf_io = BytesIO()
                img.save(img_pdf_io, format='PDF')
                img_pdf_io.seek(0)
                
                reader = PdfReader(img_pdf_io)
                merger.append(reader)
            except Exception as e:
                print(f"Error converting image {full_path}: {e}")
        elif doc.tipo_archivo == 'application/pdf' or doc.nombre_archivo.lower().endswith('.pdf'):
            try:
                merger.append(full_path)
            except Exception as e:
                print(f"Error appending PDF {full_path}: {e}")
                
    output_pdf = BytesIO()
    merger.write(output_pdf)
    output_pdf.seek(0)
    return output_pdf

@router.get("/api/v1/creditos/{credito_id:int}/documentos/merged/download")
def download_merged_pdf(
    credito_id: int,
    db: Session = Depends(get_db),
    current_user: Usuario = Depends(get_current_user),
):
    user = _resolve_user(current_user)
    if user:
        credito = db.query(Credito).filter(Credito.id == credito_id).first()
        if not credito:
            raise HTTPException(status_code=404, detail="Crédito no encontrado")
        assert_can_access_credito(db, user, credito)
    try:
        output_pdf = _merge_uploaded_docs_for_credito(credito_id, db)
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))


    
    return Response(
        content=output_pdf.getvalue(), 
        media_type="application/pdf", 
        headers={"Content-Disposition": f"attachment; filename=legajo_credito_{credito_id}.pdf"}
    )

@router.get("/api/v1/creditos/{credito_id:int}/documentos/{doc_id:int}/download")
def download_documento(
    credito_id: int,
    doc_id: int,
    db: Session = Depends(get_db),
    current_user: Usuario = Depends(get_current_user),
):
    user = _resolve_user(current_user)
    if user:
        credito = db.query(Credito).filter(Credito.id == credito_id).first()
        if not credito:
            raise HTTPException(status_code=404, detail="Crédito no encontrado")
        assert_can_access_credito(db, user, credito)
    doc = db.query(DocumentoLegajo).filter(DocumentoLegajo.id == doc_id, DocumentoLegajo.credito_id == credito_id).first()
    if not doc:
        raise HTTPException(status_code=404, detail="Documento no encontrado")
        
    basename = os.path.basename(doc.ruta_archivo.replace('\\', '/'))
    upload_base = Path(UPLOAD_DIR).resolve()
    full_path = (upload_base / basename).resolve()
    if not full_path.is_relative_to(upload_base):
        raise HTTPException(status_code=403, detail="Acceso denegado: ruta fuera del directorio permitido")
    if not full_path.is_file():
        raise HTTPException(status_code=404, detail="El archivo físico no existe")
        
    return FileResponse(str(full_path), filename=doc.nombre_archivo)

@router.post("/api/v1/creditos/procesos/upload-batch")
async def upload_batch_documentos(
    files: List[UploadFile] = File(...),
    db: Session = Depends(get_db),
    current_user: Usuario = Depends(get_current_user),
):
    _enforce_external_block(_resolve_user(current_user), "Los usuarios externos no pueden ejecutar carga masiva de documentos.")
    procesados = []
    errores = []

    os.makedirs(UPLOAD_DIR, exist_ok=True)
    
    # Pre-fetch all credits to match efficiently against filenames
    creditos_bd = db.query(Credito.id, Credito.id_externo).all()

    def process_file_logic(filename: str, file_bytes: bytes, content_type: str = "application/octet-stream"):
        try:
            name_without_ext = os.path.splitext(filename)[0]
            # 1. Match Transferencia -> T-{ID}-{NUM}.ext (tolerates spaces)
            transfer_match = re.search(r"^T\s*-\s*(.+?)\s*-\s*(\d+)$", name_without_ext, re.IGNORECASE)
            
            # 1.5 Match Sistema Venta -> Legajo Nro. {ID} - ...
            sistema_venta_match = re.search(r"^Legajo Nro\.?\s+(\d+)\s+-", name_without_ext, re.IGNORECASE)
            
            credito = None
            transferencia = None

            if transfer_match:
                cred_id_str = transfer_match.group(1)
                transf_index_str = transfer_match.group(2)
                transf_index = int(transf_index_str)

                # Find credit
                if cred_id_str.isdigit():
                    credito = db.query(Credito).filter(or_(Credito.id == int(cred_id_str), Credito.id_externo == cred_id_str)).first()
                else:
                    credito = db.query(Credito).filter(Credito.id_externo == cred_id_str).first()

                if not credito:
                    errores.append({"archivo": filename, "error": f"Crédito no encontrado para '{cred_id_str}'"})
                    return

                # Find transfer
                transferencias = db.query(Transferencia).filter(Transferencia.credito_id == credito.id).order_by(Transferencia.id).all()
                if 1 <= transf_index <= len(transferencias):
                    transferencia = transferencias[transf_index - 1]
                else:
                    errores.append({"archivo": filename, "error": f"Transferencia índice {transf_index} no válida para crédito {credito.id}"})
                    return

            elif sistema_venta_match:
                cred_id_str = sistema_venta_match.group(1)
                
                # Find credit
                if cred_id_str.isdigit():
                    credito = db.query(Credito).filter(or_(Credito.id == int(cred_id_str), Credito.id_externo == cred_id_str)).first()
                else:
                    credito = db.query(Credito).filter(Credito.id_externo == cred_id_str).first()
                    
                if not credito:
                    errores.append({"archivo": filename, "error": f"Crédito no encontrado para '{cred_id_str}' (Legajo Nro)"})
                    return

            else:
                # 2. Extract potential IDs from filename
                posibles_creditos = set()
                
                for c_id, c_id_ext in creditos_bd:
                    # Check by ID using word boundaries
                    if re.search(rf'\b{c_id}\b', name_without_ext):
                        posibles_creditos.add(c_id)
                    # Check by ID_externo
                    if c_id_ext and str(c_id_ext) in name_without_ext:
                        posibles_creditos.add(c_id)
                
                if len(posibles_creditos) == 1:
                    credito_id_encontrado = list(posibles_creditos)[0]
                    credito = db.query(Credito).filter(Credito.id == credito_id_encontrado).first()
                elif len(posibles_creditos) > 1:
                    errores.append({"archivo": filename, "error": f"Nombre ambiguo: coincide con {len(posibles_creditos)} créditos distintos ({list(posibles_creditos)})"})
                    return
                else:
                    errores.append({"archivo": filename, "error": "No se pudo inferir el ID de crédito en el nombre del archivo"})
                    return

            estado_cred_str = _estado_str(credito.estado)
            if transferencia is not None and estado_cred_str == EstadoCredito.RECHAZADO.value:
                errores.append({
                    "archivo": filename,
                    "error": f"No se pueden subir comprobantes de transferencia para el crédito {credito.id} porque está en estado RECHAZADO.",
                })
                return
            if transferencia is not None and estado_cred_str in ESTADOS_PRE_APROBACION_VALUES:
                errores.append({
                    "archivo": filename,
                    "error": f"No se pueden subir comprobantes de transferencia para el crédito {credito.id} porque está en estado {estado_cred_str}.",
                })
                return

            # File save
            file_path = os.path.join(UPLOAD_DIR, f"{credito.id}_{filename}")
            with open(file_path, "wb") as f:
                f.write(file_bytes)

            doc_existente = db.query(DocumentoLegajo).filter(
                DocumentoLegajo.credito_id == credito.id,
                DocumentoLegajo.nombre_archivo == filename
            ).first()

            if doc_existente:
                doc_existente.ruta_archivo = file_path
                doc_existente.tipo_archivo = content_type
                doc_existente.transferencia_id = transferencia.id if transferencia else None
                nuevo_doc = doc_existente
            else:
                nuevo_doc = DocumentoLegajo(
                    credito_id=credito.id,
                    nombre_archivo=filename,
                    ruta_archivo=file_path,
                    tipo_archivo=content_type,
                    transferencia_id=transferencia.id if transferencia else None
                )
                db.add(nuevo_doc)
                db.flush()
            
            # Check state transition to ACTIVO
            if _estado_str(credito.estado) == EstadoCredito.APROBADO.value:
                transf_todas = db.query(Transferencia).filter(Transferencia.credito_id == credito.id).all()
                if transf_todas:
                    todas_con_comprobante = True
                    # We might not have committed the new_doc yet, so check if all *other* transferencias have docs
                    for t in transf_todas:
                        if transferencia and t.id == transferencia.id:
                            continue # we are adding it right now
                        doc_count = db.query(DocumentoLegajo).filter(DocumentoLegajo.transferencia_id == t.id).count()
                        if doc_count == 0:
                            todas_con_comprobante = False
                            break
                    
                    if todas_con_comprobante:
                        registrar_cambio_estado_credito(
                            db=db,
                            credito=credito,
                            nuevo_estado=EstadoCredito.ACTIVO,
                            origen="DESEMBOLSO_MASIVO",
                            motivo="Comprobantes de transferencia completos (Lote)"
                        )
            
            db.commit()
            procesados.append({"archivo": filename, "credito_id": credito.id, "transferencia_id": transferencia.id if transferencia else None})
            
        except Exception as e:
            db.rollback()
            errores.append({"archivo": filename, "error": str(e)})

    for file in files:
        if file.filename.lower().endswith(".zip"):
            try:
                content = await file.read()
                with zipfile.ZipFile(BytesIO(content)) as zf:
                    for zip_info in zf.infolist():
                        if not zip_info.is_dir() and not zip_info.filename.startswith("__MACOSX/") and not zip_info.filename.startswith("."):
                            extracted_bytes = zf.read(zip_info.filename)
                            base_name = os.path.basename(zip_info.filename)
                            if base_name:
                                process_file_logic(base_name, extracted_bytes)
            except zipfile.BadZipFile:
                errores.append({"archivo": file.filename, "error": "El archivo ZIP es inválido o está corrupto"})
            except Exception as e:
                errores.append({"archivo": file.filename, "error": f"Error extrayendo ZIP: {str(e)}"})
        else:
            file_bytes = await file.read()
            process_file_logic(file.filename, file_bytes, file.content_type)

    return {"procesados": procesados, "errores": errores}


import pandas as pd
import base64
import tempfile
import importlib
import traceback
import tempfile
import zipfile
from src.logic.creditos.import_data import quota
from src.logic.creditos.import_data.web_carga import importar_datos_web_carga, ImportValidationError
from src.database.models import Relacion
from src.database.models.socios import SocioComercial

@router.post("/api/v1/creditos/importacion-masiva")
async def importacion_masiva_creditos(
    proveedor: str = Form("QUOTA_CFL"),
    clientes_file: UploadFile = File(default=None),
    creditos_file: UploadFile = File(default=None),
    transferencias_file: UploadFile = File(default=None),
    archivo_web_carga: UploadFile = File(default=None),
    archivos: List[UploadFile] = File(default=[]),
    db: Session = Depends(get_db),
    current_user: Usuario = Depends(get_current_user),
):
    _enforce_external_block(_resolve_user(current_user), "Los usuarios externos no pueden ejecutar importación masiva de créditos.")
    if proveedor not in ["QUOTA_CFL", "WEB_CARGA_CFL"]:
        raise HTTPException(status_code=400, detail="Proveedor no soportado actualmente.")

    try:
        errores_globales = []
        archivos_procesados = 0
        resumen = {}
        
        # Procesar extracción de archivos adjuntos (legajos)
        extracted_files = []
        tmpdirname = None
        if archivos:
            tmpdirname = tempfile.mkdtemp()
            for file in archivos:
                if file.filename.lower().endswith(".zip"):
                    content = await file.read()
                    with zipfile.ZipFile(BytesIO(content)) as zf:
                        for zip_info in zf.infolist():
                            if not zip_info.is_dir() and not zip_info.filename.startswith("__MACOSX/") and not zip_info.filename.startswith("."):
                                extracted_bytes = zf.read(zip_info.filename)
                                base_name = os.path.basename(zip_info.filename)
                                if base_name:
                                    file_path = os.path.join(tmpdirname, base_name)
                                    with open(file_path, "wb") as f:
                                        f.write(extracted_bytes)
                                    extracted_files.append(file_path)
                else:
                    file_bytes = await file.read()
                    file_path = os.path.join(tmpdirname, os.path.basename(file.filename or "adjunto"))
                    with open(file_path, "wb") as f:
                        f.write(file_bytes)
                    extracted_files.append(file_path)

        if proveedor == "QUOTA_CFL":
            if not clientes_file or not creditos_file or not transferencias_file:
                raise HTTPException(status_code=400, detail="Faltan archivos requeridos para Quota.")
                
            def _load_df(b_data):
                try:
                    return pd.read_excel(BytesIO(b_data))
                except Exception:
                    for enc in ['utf-8', 'latin-1']:
                        for sep in [',', ';', '\t']:
                            try:
                                d = pd.read_csv(BytesIO(b_data), sep=sep, encoding=enc)
                                if len(d.columns) > 1:
                                    return d
                            except Exception:
                                pass
                    return pd.read_csv(BytesIO(b_data), encoding='latin-1', on_bad_lines='skip')

            clts_bytes = await clientes_file.read()
            df_clts = _load_df(clts_bytes)
            df_clts.columns = [str(c).strip() for c in df_clts.columns]
            
            crts_bytes = await creditos_file.read()
            df_crts = _load_df(crts_bytes)
            df_crts.columns = [str(c).strip() for c in df_crts.columns]

            col_mappings = {
                'Credito': 'Crédito',
                'id externo': 'ID Externo',
                'id_externo': 'ID Externo',
                'ID EXTERNO': 'ID Externo',
                'Imp.Cuota': 'Imp. Cuota',
                'Imp Cuota': 'Imp. Cuota',
                'Emision': 'Emisión',
            }
            df_crts.rename(columns=col_mappings, inplace=True)
            
            transf_bytes = await transferencias_file.read()
            try:
                df_transf = pd.read_csv(BytesIO(transf_bytes), sep=";", header=None, names=["CBU/CVU", "Fecha", "Monto", "CUIT/CUIL", "ID Quota", "Razon Social"], encoding="utf-8")
            except Exception:
                df_transf = pd.read_csv(BytesIO(transf_bytes), sep=";", header=None, names=["CBU/CVU", "Fecha", "Monto", "CUIT/CUIL", "ID Quota", "Razon Social"], encoding="latin-1", on_bad_lines='skip')

            res_clts = quota.import_clients_from_dataframe(df_clts, db)
            if res_clts.get('errores'):
                errores_globales.extend([{"Etapa": "Clientes", "Error": err} for err in res_clts['errores']])
                
            quota_socio = db.query(SocioComercial).filter(SocioComercial.razon_social == 'SISTEMA QUOTA').first()
            quota_socio_id = quota_socio.id if quota_socio else 8
            map_socios_quota = Relacion.get_external_mapping_cache(quota_socio_id, "socios_comerciales", db)

            res_crts_upd = quota.update_clients_from_crts_dataframe(df_crts, db, map_socios=map_socios_quota)
            if res_crts_upd.get('errores'):
                errores_globales.extend([{"Etapa": "Actualización Clientes", "Error": err} for err in res_crts_upd['errores']])
            
            # Pre-validación de Líneas (Socio Originador)
            lineas_faltantes = set()
            for _, row in df_crts.iterrows():
                linea_val = str(row.get('Línea', row.get('Linea', ''))).strip()
                if linea_val and linea_val != 'nan' and linea_val not in map_socios_quota:
                    lineas_faltantes.add(linea_val)
                    
            if lineas_faltantes:
                errores_globales.append({"Etapa": "Validación Fase Cero", "Error": f"Faltan mapeos en la tabla Relaciones para el SISTEMA QUOTA (Línea -> Socio). Faltan: {', '.join(lineas_faltantes)}"})
            else:
                res_crts = quota.import_credits_from_dataframe(df_crts, db, map_socios=map_socios_quota)
                if res_crts.get('errores'):
                    errores_globales.extend([{"Etapa": "Créditos", "Error": err} for err in res_crts['errores']])
                if res_crts.get('observaciones'):
                    errores_globales.extend([{"Etapa": "Créditos (Alertas/Observaciones)", "Error": obs["Observaciones"], "ID Externo": obs["ID Externo"]} for obs in res_crts['observaciones']])
                    
                nuevos_ids = res_crts.get('nuevos_ids_externos', set())
                
                res_transf = quota.import_transfers_from_dataframe(df_transf, df_crts, db, nuevos_ids_externos=nuevos_ids)
                if res_transf.get('errores'):
                    errores_globales.extend([{"Etapa": "Transferencias", "Error": err} for err in res_transf['errores']])

                if extracted_files:
                    res_docs = quota.process_quota_documents(
                        file_paths=extracted_files,
                        df_crts=df_crts,
                        session=db,
                        upload_dir=UPLOAD_DIR,
                        nuevos_ids_externos=nuevos_ids
                    )
                    archivos_procesados = len(res_docs.get('procesados', []))
                    if res_docs.get('errores'):
                        errores_globales.extend([{"Etapa": "Documentos", "Error": str(err)} for err in res_docs['errores']])

                res_estados = quota.verify_and_update_credit_states(df_crts, db)
                if res_estados.get('errores'):
                    errores_globales.extend([{"Etapa": "Verificación Estados", "Error": err} for err in res_estados['errores']])

                resumen["nuevos_creditos"] = res_crts.get('nuevos_creditos', 0)
                resumen["creditos_existentes"] = res_crts.get('creditos_existentes', 0)
                resumen["transferencias_importadas"] = res_transf.get('importadas', 0)
                resumen["pasados_a_firmado"] = res_estados.get('pasados_a_firmado', 0)
                resumen["pasados_a_activo"] = res_estados.get('pasados_a_activo', 0)

            resumen["nuevos_clientes"] = res_clts.get('nuevos', 0)
            resumen["clientes_actualizados"] = res_clts.get('actualizados', 0) + res_crts_upd.get('actualizados', 0)
            resumen["archivos_procesados"] = archivos_procesados

        elif proveedor == "WEB_CARGA_CFL":
            if not archivo_web_carga:
                raise HTTPException(status_code=400, detail="Falta el archivo TXT para Web Carga.")
                
            if not tmpdirname:
                tmpdirname = tempfile.mkdtemp()
                
            txt_path = os.path.join(tmpdirname, os.path.basename(archivo_web_carga.filename or "web_carga.txt"))
            txt_content = await archivo_web_carga.read()
            with open(txt_path, "wb") as f:
                f.write(txt_content)
                
            try:
                res_wc = importar_datos_web_carga(
                    filepath=txt_path,
                    db_session=db,
                    socio_id_web_carga=7,  # ID hardcodeado a pedido del usuario (Socio = SISTEMA WEB CARGA)
                    file_paths_docs=extracted_files,
                    upload_dir=UPLOAD_DIR
                )
                db.commit()
                
                archivos_procesados = len(res_wc.get("documentos", {}).get("procesados", []))
                if res_wc.get("documentos", {}).get("errores"):
                    errores_globales.extend([{"Etapa": "Documentos Web Carga", "Error": err} for err in res_wc["documentos"]["errores"]])
                
                if res_wc.get("creditos", {}).get("errores"):
                    errores_globales.extend([{"Etapa": "Créditos Web Carga", "Error": err} for err in res_wc["creditos"]["errores"]])
                if res_wc.get("creditos", {}).get("observaciones"):
                    errores_globales.extend([{"Etapa": "Créditos Web Carga (Alertas/Observaciones)", "Error": obs["Observaciones"], "ID Externo": obs["ID Externo"]} for obs in res_wc["creditos"]["observaciones"]])
                    
                resumen = {
                    "nuevos_clientes": res_wc.get('clientes', {}).get('nuevos', 0),
                    "clientes_actualizados": res_wc.get('clientes', {}).get('actualizados', 0),
                    "nuevos_creditos": res_wc.get('creditos', {}).get('nuevos', 0),
                    "creditos_existentes": res_wc.get('creditos', {}).get('existentes', 0),
                    "transferencias_importadas": res_wc.get('creditos', {}).get('nuevos', 0), 
                    "archivos_procesados": archivos_procesados,
                    "pasados_a_firmado": res_wc.get("documentos", {}).get("pasados_a_firmado", 0),
                    "pasados_a_activo": res_wc.get("documentos", {}).get("pasados_a_activo", 0)
                }
            except ImportValidationError as e:
                db.rollback()
                errores_globales.append({"Etapa": "Validación Fase Cero", "Error": str(e)})

        if tmpdirname and os.path.exists(tmpdirname):
            import shutil
            shutil.rmtree(tmpdirname)

        excel_base64 = None
        if errores_globales:
            df_err = pd.DataFrame(errores_globales)
            out_stream = BytesIO()
            with pd.ExcelWriter(out_stream, engine='openpyxl') as writer:
                df_err.to_excel(writer, index=False, sheet_name='Errores')
            excel_base64 = base64.b64encode(out_stream.getvalue()).decode('utf-8')

        return {
            "status": "success",
            "message": "Importación procesada",
            "resumen": resumen,
            "errores_count": len(errores_globales),
            "excel_base64": excel_base64
        }
        
    except HTTPException:
        raise
    except Exception as e:
        db.rollback()
        raise HTTPException(status_code=500, detail=f"Error durante importación masiva: {str(e)}")
