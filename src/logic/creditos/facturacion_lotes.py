from __future__ import annotations

from contextlib import contextmanager
from datetime import date, datetime, timedelta, timezone
import logging
import os
import threading
from typing import Any
import uuid

from fastapi import HTTPException, status
from sqlalchemy import func, insert, or_, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload, sessionmaker

from src.database.connection import SessionLocal
from src.database.models.auth import TipoRolEnum, Usuario
from src.database.models.creditos.cobranzas import Cobranza, Proceso
from src.database.models.creditos.creditos import Credito, Cuota
from src.database.models.creditos.facturacion import (
    CODIGOS_NOTA_CREDITO,
    NC_CODE_BY_FACTURA,
    Factura,
    LoteFacturacion,
    LoteFacturacionItem,
    get_info_tipo_comprobante,
)
from src.logic.creditos.facturacion import (
    _es_error_estructural_arca,
    aplicar_reapertura_si_nc_cubre_100,
    build_cae_contingencia_extra_data,
    emitir_cobranza_en_arca,
    extract_cobranza_billing_snapshot,
    extract_factura_breakdown,
    facturar_cobranza_unica,
)
from src.services.arca_service import (
    ArcaService,
    _clean_cuit,
    registrar_cae_contingencia,
    resolve_condicion_iva_receptor_id,
)
from src.services.external_scope import get_user_role_enum

logger = logging.getLogger(__name__)

BATCH_HEARTBEAT_STALE_SECONDS = 180
COBRANZA_IN_CHUNK_SIZE = 500
COBRANZA_PAIR_IN_CHUNK_SIZE = 400
FACTURA_IN_CHUNK_SIZE = 500
ITEM_INSERT_CHUNK_SIZE = 200

COMPONENT_KEYS: tuple[str, ...] = (
    "importe_no_gravado",
    "importe_exento",
    "neto_gravado_0",
    "neto_gravado_21",
    "neto_gravado_105",
    "neto_gravado_27",
    "iva_21",
    "iva_105",
    "iva_27",
    "percepcion_iva",
    "percepcion_iibb",
    "otros_impuestos",
)

ACTIVE_BATCH_ESTADOS = ("PENDIENTE", "PROCESANDO")
TERMINAL_BATCH_ESTADOS = (
    "COMPLETADO",
    "COMPLETADO_CON_ERRORES",
    "CANCELADO",
    "ABORTADO_ARCA",
)

INTERNAL_ERROR_VISIBLE_ROLES = frozenset(
    {
        TipoRolEnum.ADMINISTRADOR,
        TipoRolEnum.GERENTE,
        TipoRolEnum.AUDITOR,
        TipoRolEnum.SOCIO,
        TipoRolEnum.RESPONSABLE_FINANZAS,
    }
)

_sqlite_db_lock = threading.RLock()
_WORKER_REGISTRY_LOCK = threading.Lock()
_WORKER_THREADS: dict[int, threading.Thread] = {}


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _ensure_utc(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _resolve_session_factory(db: Session | None, session_factory=None):
    if session_factory is not None:
        return session_factory
    if db is not None:
        bind = db.get_bind()
        if bind is not None:
            return sessionmaker(autocommit=False, autoflush=False, bind=bind)
    return SessionLocal


def _get_engine_from_factory(session_factory):
    kw = getattr(session_factory, "kw", None)
    if isinstance(kw, dict) and kw.get("bind") is not None:
        return kw["bind"]
    return getattr(session_factory, "bind", None)


@contextmanager
def _db_access_guard(engine):
    dialect_name = getattr(getattr(engine, "dialect", None), "name", None)
    if dialect_name == "sqlite":
        with _sqlite_db_lock:
            yield
    else:
        yield


def wait_for_lote_worker(lote_id: int, timeout: float = 10.0) -> bool:
    """Espera a que finalice el worker thread asociado a `lote_id`."""
    with _WORKER_REGISTRY_LOCK:
        thread = _WORKER_THREADS.get(int(lote_id))
    if thread is None:
        return True
    thread.join(timeout=timeout)
    return not thread.is_alive()


def stop_all_lote_workers(timeout: float = 5.0) -> None:
    """Espera ordenadamente a los worker threads registrados antes del shutdown."""
    with _WORKER_REGISTRY_LOCK:
        threads = list(_WORKER_THREADS.values())
    deadline = datetime.now(timezone.utc).timestamp() + max(0.0, float(timeout))
    for thread in threads:
        remaining = max(0.0, deadline - datetime.now(timezone.utc).timestamp())
        thread.join(timeout=remaining)


def start_lote_worker(
    lote_id: int,
    *,
    worker_id: str | None = None,
    expected_attempt: int | None = None,
    already_claimed: bool = False,
    session_factory=None,
) -> threading.Thread:
    sf = _resolve_session_factory(None, session_factory)
    target_lote_id = int(lote_id)

    def _runner():
        current_thread = threading.current_thread()
        try:
            ejecutar_lote_facturacion(
                target_lote_id,
                worker_id=worker_id,
                expected_attempt=expected_attempt,
                already_claimed=already_claimed,
                session_factory=sf,
            )
        finally:
            with _WORKER_REGISTRY_LOCK:
                if _WORKER_THREADS.get(target_lote_id) is current_thread:
                    _WORKER_THREADS.pop(target_lote_id, None)

    thread = threading.Thread(
        target=_runner,
        name=f"facturacion-lote-{target_lote_id}",
        daemon=True,
    )
    with _WORKER_REGISTRY_LOCK:
        _WORKER_THREADS[target_lote_id] = thread
    thread.start()
    return thread


def can_cancel_lote(lote: LoteFacturacion, current_user: Usuario | None) -> bool:
    if current_user is None or lote.estado not in ACTIVE_BATCH_ESTADOS:
        return False
    if current_user.id is not None and lote.iniciado_por_usuario_id == current_user.id:
        return True
    return get_user_role_enum(current_user) == TipoRolEnum.ADMINISTRADOR


def build_lote_external_projection(
    lote: LoteFacturacion,
    *,
    active: bool | None = None,
) -> dict[str, Any]:
    is_active = (lote.estado in ACTIVE_BATCH_ESTADOS) if active is None else bool(active)
    if is_active:
        mensaje = (
            "Proceso de facturación en curso. "
            "La aplicación permanecerá temporalmente bloqueada hasta su finalización."
        )
    else:
        mensaje = "El proceso de facturación masiva ha finalizado. La aplicación ya está disponible."

    return {
        "id": lote.id,
        "estado": lote.estado,
        "es_externo": True,
        "puede_cancelar": False,
        "activo": is_active,
        "finalizado": lote.estado in TERMINAL_BATCH_ESTADOS,
        "mensaje": mensaje,
    }


def build_lote_internal_projection(
    lote: LoteFacturacion,
    current_user: Usuario | None,
    *,
    include_errors: bool = False,
    db: Session | None = None,
) -> dict[str, Any]:
    total = int(lote.total_items or 0)
    procesadas = int(lote.procesadas or 0)
    if total > 0:
        porcentaje = max(0, min(100, int((procesadas * 100) // total)))
    else:
        porcentaje = 100 if lote.estado in TERMINAL_BATCH_ESTADOS else 0

    rol = get_user_role_enum(current_user)
    can_see_errors = current_user is not None and (
        (current_user.id is not None and current_user.id == lote.iniciado_por_usuario_id)
        or rol in INTERNAL_ERROR_VISIBLE_ROLES
    )

    motivo_aborto = lote.motivo_aborto if can_see_errors else None

    origen_label = None
    if lote.lote_origen_id is not None:
        origen_label = f"Lote #{int(lote.lote_origen_id)}"
    elif lote.proceso_origen_id is not None:
        proc_tipo = None
        try:
            if "proceso_origen" in lote.__dict__ and lote.__dict__["proceso_origen"] is not None:
                proc = lote.__dict__["proceso_origen"]
                proc_tipo = proc.tipo.value if hasattr(proc.tipo, "value") else str(proc.tipo)
            elif db is not None:
                proc_row = (
                    db.query(Proceso.tipo)
                    .filter(Proceso.id == lote.proceso_origen_id)
                    .first()
                )
                if proc_row is not None and proc_row[0] is not None:
                    proc_tipo = (
                        proc_row[0].value
                        if hasattr(proc_row[0], "value")
                        else str(proc_row[0])
                    )
        except Exception:
            proc_tipo = None
        origen_label = (
            f"Proceso #{int(lote.proceso_origen_id)} - {proc_tipo}"
            if proc_tipo
            else f"Proceso #{int(lote.proceso_origen_id)}"
        )

    payload: dict[str, Any] = {
        "id": lote.id,
        "tipo_lote": lote.tipo_lote or "EMISION",
        "motivo": lote.motivo,
        "proceso_origen_id": lote.proceso_origen_id,
        "lote_origen_id": lote.lote_origen_id,
        "origen_label": origen_label,
        "estado": lote.estado,
        "es_externo": False,
        "environment": lote.environment,
        "punto_venta": int(lote.punto_venta or 0),
        "tipo_comprobante": int(lote.tipo_comprobante or 0),
        "fecha_emision": str(lote.fecha_emision) if lote.fecha_emision else None,
        "total_items": total,
        "procesadas": procesadas,
        "emitidas_count": int(lote.emitidas_count or 0),
        "fallidas_count": int(lote.fallidas_count or 0),
        "canceladas_pendientes_count": int(lote.canceladas_pendientes_count or 0),
        "porcentaje": porcentaje,
        "iniciado_por_usuario_id": lote.iniciado_por_usuario_id,
        "iniciado_por_nombre": lote.iniciado_por_nombre,
        "puede_cancelar": can_cancel_lote(lote, current_user),
        "cancelacion_solicitada": bool(lote.cancelacion_solicitada),
        "lote_abortado": bool(lote.lote_abortado),
        "motivo_aborto": motivo_aborto,
        "creado_en": lote.creado_en.isoformat() if lote.creado_en else None,
        "iniciado_en": lote.iniciado_en.isoformat() if lote.iniciado_en else None,
        "finalizado_en": lote.finalizado_en.isoformat() if lote.finalizado_en else None,
    }

    if include_errors:
        errores: list[dict[str, Any]] = []
        if can_see_errors and db is not None:
            rows = (
                db.query(
                    LoteFacturacionItem.cobranza_id,
                    LoteFacturacionItem.factura_origen_id,
                    LoteFacturacionItem.error_mensaje,
                    Factura.punto_venta,
                    Factura.nro_comprobante,
                )
                .outerjoin(Factura, LoteFacturacionItem.factura_origen_id == Factura.id)
                .filter(
                    LoteFacturacionItem.lote_id == lote.id,
                    LoteFacturacionItem.estado == "FALLIDA",
                )
                .order_by(LoteFacturacionItem.orden.asc())
                .all()
            )
            is_anulacion = (lote.tipo_lote or "EMISION").strip().upper() == "ANULACION_NC"
            errores = [
                (
                    {
                        "cobranza_id": row[0],
                        "factura_origen_id": row[1],
                        "comprobante_original": (
                            f"{int(row[3]):04d}-{int(row[4]):08d}"
                            if row[1] is not None and row[3] is not None and row[4] is not None
                            else None
                        ),
                        "error": row[2],
                    }
                    if (is_anulacion or row[1] is not None)
                    else {
                        "cobranza_id": row[0],
                        "error": row[2],
                    }
                )
                for row in rows
            ]
        payload["errores"] = errores

    return payload


def _resolve_target_cobranza_ids(
    db: Session,
    cobranza_ids: list[int] | None,
) -> list[int]:
    if cobranza_ids is None:
        rows = (
            db.query(Cobranza.id)
            .filter(Cobranza.facturada == False)
            .order_by(Cobranza.id.asc())
            .all()
        )
        return [int(r[0]) for r in rows]

    dedup_ids = list(dict.fromkeys(int(cid) for cid in cobranza_ids))
    if not dedup_ids:
        return []

    valid_pending: set[int] = set()
    for idx in range(0, len(dedup_ids), COBRANZA_IN_CHUNK_SIZE):
        chunk = dedup_ids[idx : idx + COBRANZA_IN_CHUNK_SIZE]
        rows = (
            db.query(Cobranza.id)
            .filter(Cobranza.facturada == False, Cobranza.id.in_(chunk))
            .all()
        )
        valid_pending.update(int(r[0]) for r in rows)

    return [cid for cid in dedup_ids if cid in valid_pending]


def crear_y_lanzar_lote(
    db: Session,
    *,
    current_user: Usuario | None = None,
    cobranza_ids: list[int] | None = None,
    fecha_emision: date | None = None,
    punto_venta: int | None = None,
    tipo_comprobante: int | None = None,
    session_factory=None,
) -> LoteFacturacion:
    """
    Crea un nuevo `LoteFacturacion` persistido con `activo_lock=1` y lanza su
    procesamiento en segundo plano. Si ya existe un lote activo, retorna `423 Locked`.
    """
    sf = _resolve_session_factory(db, session_factory)
    recuperar_lotes_estancados(db, session_factory=sf)

    existente = (
        db.query(LoteFacturacion.id)
        .filter(LoteFacturacion.activo_lock == 1)
        .first()
    )
    if existente is not None:
        raise HTTPException(
            status_code=status.HTTP_423_LOCKED,
            detail="Operación bloqueada temporalmente: existe un lote de facturación masiva en curso.",
            headers={"X-Facturacion-Lote-Activo": "true"},
        )

    target_ids = _resolve_target_cobranza_ids(db, cobranza_ids)
    if not target_ids:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No hay cobranzas pendientes para facturar.",
        )

    arca_service = ArcaService()
    cfg = arca_service.config
    pv_eff = (
        int(punto_venta)
        if punto_venta is not None
        else int(cfg.get("punto_venta_default", 1) or 1)
    )
    if tipo_comprobante is not None:
        tipo_eff = int(tipo_comprobante)
    else:
        cond_emisor = cfg.get("condicion_iva_emisor", "RESPONSABLE_INSCRIPTO")
        tipo_eff = 11 if cond_emisor in ("MONOTRIBUTISTA", "EXENTO") else 6

    user_id = current_user.id if current_user is not None else None
    user_name = (
        (current_user.nombre_completo or current_user.email)
        if current_user is not None
        else "Sistema"
    )

    now = _utcnow()
    lote = LoteFacturacion(
        estado="PENDIENTE",
        activo_lock=1,
        iniciado_por_usuario_id=user_id,
        iniciado_por_nombre=user_name,
        cancelacion_solicitada=False,
        environment=arca_service.environment,
        punto_venta=pv_eff,
        tipo_comprobante=tipo_eff,
        fecha_emision=fecha_emision,
        total_items=len(target_ids),
        procesadas=0,
        emitidas_count=0,
        fallidas_count=0,
        canceladas_pendientes_count=0,
        lote_abortado=False,
        attempt=0,
        heartbeat_at=now,
    )

    try:
        db.add(lote)
        db.flush()

        item_rows = [
            {
                "lote_id": lote.id,
                "orden": idx,
                "cobranza_id": cob_id,
                "estado": "PENDIENTE",
            }
            for idx, cob_id in enumerate(target_ids)
        ]
        for idx in range(0, len(item_rows), ITEM_INSERT_CHUNK_SIZE):
            db.execute(
                insert(LoteFacturacionItem),
                item_rows[idx : idx + ITEM_INSERT_CHUNK_SIZE],
            )
        db.commit()
        db.refresh(lote)
    except IntegrityError:
        db.rollback()
        has_active_lock = (
            db.query(LoteFacturacion.id)
            .filter(LoteFacturacion.activo_lock == 1)
            .first()
            is not None
        )
        if has_active_lock:
            raise HTTPException(
                status_code=status.HTTP_423_LOCKED,
                detail="Operación bloqueada temporalmente: existe un lote de facturación masiva en curso.",
                headers={"X-Facturacion-Lote-Activo": "true"},
            )
        raise

    start_lote_worker(lote.id, expected_attempt=0, session_factory=sf)
    return lote


def compute_nc_prorated_breakdown(
    factura_orig: Factura,
    saldo_pendiente_nc: float,
    cobranza_orig: Cobranza | None = None,
) -> dict[str, float]:
    """
    Prorratea los componentes impositivos de `factura_orig` según `saldo_pendiente_nc`
    y reconcilia centavos de redondeo para que la suma coincida al centavo exacto.
    """
    bd = extract_factura_breakdown(factura_orig, cobranza_origen=cobranza_orig)
    t_orig = round(float(bd["importe_total"]), 2)
    target_total = round(float(saldo_pendiente_nc), 2)
    info = get_info_tipo_comprobante(factura_orig.tipo_comprobante)
    letra = str(info.get("letra") or "B").upper()

    prorated: dict[str, float] = {k: round(float(bd[k]), 2) for k in COMPONENT_KEYS}
    if t_orig > 0 and abs(target_total - t_orig) > 0.005:
        ratio = target_total / t_orig
        for k in COMPONENT_KEYS:
            prorated[k] = round(float(bd[k]) * ratio, 2)

    if letra in ("C", "E"):
        prorated["iva_21"] = 0.0
        prorated["iva_105"] = 0.0
        prorated["iva_27"] = 0.0

    sum_parts = round(sum(prorated[k] for k in COMPONENT_KEYS), 2)
    if sum_parts == 0.0 and target_total > 0:
        if letra in ("C", "E"):
            prorated["importe_exento"] = target_total
        else:
            neto = round(target_total / 1.21, 2)
            prorated["neto_gravado_21"] = neto
            prorated["iva_21"] = round(target_total - neto, 2)
        sum_parts = round(sum(prorated[k] for k in COMPONENT_KEYS), 2)

    diff = round(target_total - sum_parts, 2)
    if diff != 0:
        if letra in ("C", "E"):
            candidates = (
                "importe_exento",
                "neto_gravado_0",
                "importe_no_gravado",
                "otros_impuestos",
                "percepcion_iibb",
                "percepcion_iva",
            )
            valid = [k for k in candidates if prorated[k] > 0 and round(prorated[k] + diff, 2) >= 0]
            target_key = max(valid, key=lambda k: prorated[k]) if valid else "importe_exento"
            prorated[target_key] = round(prorated[target_key] + diff, 2)
        else:
            non_iva_buckets = ("importe_no_gravado", "importe_exento", "neto_gravado_0")
            valid_non_iva = [
                k for k in non_iva_buckets if prorated[k] > 0 and round(prorated[k] + diff, 2) >= 0
            ]
            if valid_non_iva:
                target_key = max(valid_non_iva, key=lambda k: prorated[k])
                prorated[target_key] = round(prorated[target_key] + diff, 2)
            else:
                iva_buckets = ("iva_21", "iva_105", "iva_27")
                valid_iva = [
                    k for k in iva_buckets if prorated[k] > 0 and round(prorated[k] + diff, 2) >= 0
                ]
                if valid_iva:
                    target_key = max(valid_iva, key=lambda k: prorated[k])
                    prorated[target_key] = round(prorated[target_key] + diff, 2)
                else:
                    valid_any = [
                        k for k in COMPONENT_KEYS if prorated[k] > 0 and round(prorated[k] + diff, 2) >= 0
                    ]
                    target_key = (
                        max(valid_any, key=lambda k: prorated[k])
                        if valid_any
                        else "importe_no_gravado"
                    )
                    prorated[target_key] = round(prorated[target_key] + diff, 2)

    prorated["importe_total"] = target_total
    return prorated


def _resolve_target_facturas_nc(
    db: Session,
    *,
    lote_origen_id: int | None = None,
    proceso_origen_id: int | None = None,
) -> dict[str, Any]:
    if (lote_origen_id is None) == (proceso_origen_id is None):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Debe indicar exactamente uno de los orígenes: 'lote_origen_id' o 'proceso_origen_id'.",
        )

    omitted_sin_factura = 0
    omitted_ya_anuladas = 0
    facturas_by_id: dict[int, Factura] = {}

    if lote_origen_id is not None:
        lote_orig = (
            db.query(LoteFacturacion)
            .filter(LoteFacturacion.id == int(lote_origen_id))
            .first()
        )
        if lote_orig is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Lote de facturación #{lote_origen_id} no encontrado.",
            )
        if (lote_orig.tipo_lote or "EMISION") != "EMISION":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"El lote #{lote_origen_id} es de tipo '{lote_orig.tipo_lote}' y no puede anularse como lote de emisión.",
            )

        item_fids = (
            db.query(LoteFacturacionItem.factura_id)
            .filter(LoteFacturacionItem.lote_id == int(lote_origen_id))
            .all()
        )
        raw_fids: list[int] = []
        for (fid,) in item_fids:
            if fid is None:
                omitted_sin_factura += 1
            else:
                raw_fids.append(int(fid))

        dedup_fids = list(dict.fromkeys(raw_fids))
        for idx in range(0, len(dedup_fids), FACTURA_IN_CHUNK_SIZE):
            chunk = dedup_fids[idx : idx + FACTURA_IN_CHUNK_SIZE]
            rows = (
                db.query(Factura)
                .filter(
                    Factura.id.in_(chunk),
                    Factura.tipo_comprobante.notin_(CODIGOS_NOTA_CREDITO),
                )
                .all()
            )
            for f in rows:
                facturas_by_id[int(f.id)] = f
    else:
        proc = db.query(Proceso).filter(Proceso.id == int(proceso_origen_id)).first()
        if proc is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Proceso de cobranza #{proceso_origen_id} no encontrado.",
            )

        cob_ids = [
            int(r[0])
            for r in db.query(Cobranza.id)
            .filter(Cobranza.proceso_id == int(proceso_origen_id))
            .order_by(Cobranza.id.asc())
            .all()
        ]
        matched_cob_ids: set[int] = set()
        for idx in range(0, len(cob_ids), COBRANZA_PAIR_IN_CHUNK_SIZE):
            chunk = cob_ids[idx : idx + COBRANZA_PAIR_IN_CHUNK_SIZE]
            rows = (
                db.query(Factura)
                .filter(
                    or_(
                        Factura.cobranza_id.in_(chunk),
                        Factura.cobranza_id_origen.in_(chunk),
                    ),
                    Factura.tipo_comprobante.notin_(CODIGOS_NOTA_CREDITO),
                )
                .all()
            )
            for f in rows:
                facturas_by_id[int(f.id)] = f
                if f.cobranza_id is not None:
                    matched_cob_ids.add(int(f.cobranza_id))
                if f.cobranza_id_origen is not None:
                    matched_cob_ids.add(int(f.cobranza_id_origen))

        omitted_sin_factura = sum(1 for cid in cob_ids if cid not in matched_cob_ids)

    candidate_facturas = sorted(facturas_by_id.values(), key=lambda f: int(f.id))
    candidate_ids = [int(f.id) for f in candidate_facturas]

    nc_totals: dict[int, float] = {}
    for idx in range(0, len(candidate_ids), FACTURA_IN_CHUNK_SIZE):
        chunk = candidate_ids[idx : idx + FACTURA_IN_CHUNK_SIZE]
        rows = (
            db.query(Factura.comprobante_asociado_id, Factura.importe_total)
            .filter(
                Factura.comprobante_asociado_id.in_(chunk),
                Factura.tipo_comprobante.in_(CODIGOS_NOTA_CREDITO),
            )
            .all()
        )
        for comp_id, imp in rows:
            if comp_id is not None:
                nc_totals[int(comp_id)] = round(
                    nc_totals.get(int(comp_id), 0.0) + float(imp or 0.0), 2
                )

    targets: list[tuple[Factura, float, float]] = []
    for f in candidate_facturas:
        ya_acreditado = round(nc_totals.get(int(f.id), 0.0), 2)
        importe_total = round(float(f.importe_total or 0.0), 2)
        saldo_pendiente = round(max(0.0, importe_total - ya_acreditado), 2)
        if saldo_pendiente <= 0.01:
            omitted_ya_anuladas += 1
            continue
        targets.append((f, saldo_pendiente, ya_acreditado))

    cobranzas_reabrir_ids = {
        int(f.cobranza_id)
        for f, _, _ in targets
        if f.cobranza_id is not None
    }
    return {
        "targets": targets,
        "omitted_sin_factura": omitted_sin_factura,
        "omitted_ya_anuladas": omitted_ya_anuladas,
        "cobranzas_a_reabrir": len(cobranzas_reabrir_ids),
    }


def _validate_nc_environment(target_facturas: list[Factura], active_env: str) -> str | None:
    env_norm = str(active_env or "mock").strip().lower()
    for f in target_facturas:
        estado = (f.estado_arca or ("MOCK" if env_norm == "mock" else "")).strip().upper()
        if env_norm == "mock":
            expected = "MOCK"
        elif env_norm == "homologacion":
            expected = "AUTORIZADA_HOMOLOGACION"
        elif env_norm == "produccion":
            expected = "AUTORIZADA_PRODUCCION"
        else:
            expected = env_norm.upper()

        if estado != expected:
            comp_fmt = f"{int(f.punto_venta or 0):04d}-{int(f.nro_comprobante or 0):08d}"
            return (
                f"No se puede mezclar entornos: el entorno activo es '{env_norm}' "
                f"pero el comprobante {comp_fmt} pertenece a '{f.estado_arca or 'SIN_ESTADO'}'."
            )
    return None


def _validate_nc_tipos_and_dates(
    db: Session,
    target_facturas: list[Factura],
    active_env: str,
    fecha_emision: date | None,
) -> dict[str, Any]:
    hoy = date.today()
    fecha_eff = fecha_emision or hoy
    env_norm = str(active_env or "mock").strip().lower()

    if not target_facturas:
        min_10d = hoy - timedelta(days=10)
        fecha_error = None
        if fecha_eff > hoy:
            fecha_error = (
                f"La fecha de emisión ({fecha_eff.isoformat()}) no puede ser mayor a hoy ({hoy.isoformat()}). "
                f"Fecha mínima válida: {min_10d.isoformat()}."
            )
        elif fecha_eff < min_10d:
            fecha_error = (
                f"Fecha de emisión inválida ({fecha_eff.isoformat()}). "
                f"La fecha mínima válida según ARCA es {min_10d.isoformat()}."
            )
        return {
            "fecha_emision_evaluada": fecha_eff,
            "fecha_emision_sugerida": max(min_10d, min(fecha_eff, hoy)),
            "fecha_minima_valida": min_10d,
            "fecha_maxima_valida": hoy,
            "fecha_valida": fecha_error is None,
            "fecha_error": fecha_error,
            "pairs": set(),
        }

    pairs: set[tuple[int, int]] = set()
    for f in target_facturas:
        tipo_orig = int(f.tipo_comprobante)
        tipo_nc = NC_CODE_BY_FACTURA.get(tipo_orig)
        if tipo_nc is None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"El tipo de comprobante {tipo_orig} no tiene un código de Nota de Crédito asociado.",
            )
        pairs.add((int(f.punto_venta or 1), int(tipo_nc)))

    min_10d_servicios = hoy - timedelta(days=10)
    max_factura_fecha = max(f.fecha_emision for f in target_facturas if f.fecha_emision is not None)

    ultima_dates: list[date] = []
    for pv, t_nc in pairs:
        q = db.query(func.max(Factura.fecha_emision)).filter(
            Factura.punto_venta == pv,
            Factura.tipo_comprobante == t_nc,
        )
        if env_norm == "mock":
            q = q.filter(or_(Factura.estado_arca.is_(None), Factura.estado_arca == "MOCK"))
        elif env_norm == "homologacion":
            q = q.filter(
                or_(
                    Factura.estado_arca.is_(None),
                    ~Factura.estado_arca.in_(["MOCK", "AUTORIZADA_PRODUCCION"]),
                )
            )
        elif env_norm == "produccion":
            q = q.filter(
                or_(
                    Factura.estado_arca.is_(None),
                    ~Factura.estado_arca.in_(["MOCK", "AUTORIZADA_HOMOLOGACION"]),
                )
            )
        last_dt = q.scalar()
        if last_dt is not None:
            ultima_dates.append(last_dt)

    min_valid_date = max([min_10d_servicios, max_factura_fecha] + ultima_dates)
    fecha_sugerida = max(min_valid_date, min(fecha_eff, hoy)) if min_valid_date <= hoy else hoy

    fecha_error: str | None = None
    if min_valid_date > hoy:
        fecha_error = (
            f"La fecha mínima válida ({min_valid_date.isoformat()}) supera la fecha actual ({hoy.isoformat()})."
        )
    elif fecha_eff > hoy:
        fecha_error = (
            f"La fecha de emisión ({fecha_eff.isoformat()}) no puede ser mayor a hoy ({hoy.isoformat()}). "
            f"Fecha mínima válida: {min_valid_date.isoformat()}."
        )
    elif fecha_eff < min_valid_date:
        fecha_error = (
            f"Fecha de emisión inválida ({fecha_eff.isoformat()}). "
            f"La fecha mínima válida según ARCA y los comprobantes asociados es {min_valid_date.isoformat()}."
        )

    return {
        "fecha_emision_evaluada": fecha_eff,
        "fecha_emision_sugerida": fecha_sugerida,
        "fecha_minima_valida": min_valid_date,
        "fecha_maxima_valida": hoy,
        "fecha_valida": fecha_error is None,
        "fecha_error": fecha_error,
        "pairs": pairs,
    }


def preview_lote_anulacion_nc(
    db: Session,
    *,
    lote_origen_id: int | None = None,
    proceso_origen_id: int | None = None,
    fecha_emision: date | None = None,
) -> dict[str, Any]:
    resolved = _resolve_target_facturas_nc(
        db,
        lote_origen_id=lote_origen_id,
        proceso_origen_id=proceso_origen_id,
    )
    targets: list[tuple[Factura, float, float]] = resolved["targets"]
    target_facturas = [f for f, _, _ in targets]

    arca_service = ArcaService()
    active_env = str(arca_service.environment or "mock").lower()

    entorno_error = _validate_nc_environment(target_facturas, active_env)
    date_info = _validate_nc_tipos_and_dates(db, target_facturas, active_env, fecha_emision)

    desglose_map: dict[tuple[int, int, int], dict[str, Any]] = {}
    importe_total = 0.0
    for f, saldo, _ in targets:
        importe_total = round(importe_total + saldo, 2)
        pv = int(f.punto_venta or 1)
        t_orig = int(f.tipo_comprobante)
        t_nc = int(NC_CODE_BY_FACTURA[t_orig])
        key = (pv, t_orig, t_nc)
        if key not in desglose_map:
            info_nc = get_info_tipo_comprobante(t_nc)
            desglose_map[key] = {
                "punto_venta": pv,
                "tipo_comprobante_origen": t_orig,
                "tipo_nc": t_nc,
                "nombre_nc": info_nc["nombre"],
                "cantidad": 0,
                "importe_total": 0.0,
            }
        desglose_map[key]["cantidad"] += 1
        desglose_map[key]["importe_total"] = round(desglose_map[key]["importe_total"] + saldo, 2)

    desglose_por_tipo = [
        desglose_map[k] for k in sorted(desglose_map.keys())
    ]

    return {
        "cantidad_facturas": len(targets),
        "importe_total": importe_total,
        "cobranzas_a_reabrir": resolved["cobranzas_a_reabrir"],
        "omitted_sin_factura": resolved["omitted_sin_factura"],
        "omitted_ya_anuladas": resolved["omitted_ya_anuladas"],
        "environment": active_env,
        "permite_confirmar_real": active_env in ("homologacion", "produccion"),
        "fecha_emision_evaluada": str(date_info["fecha_emision_evaluada"]),
        "fecha_emision_sugerida": str(date_info["fecha_emision_sugerida"]),
        "fecha_minima_valida": str(date_info["fecha_minima_valida"]),
        "fecha_maxima_valida": str(date_info["fecha_maxima_valida"]),
        "entorno_valido": entorno_error is None,
        "entorno_error": entorno_error,
        "fecha_valida": date_info["fecha_valida"],
        "fecha_error": date_info["fecha_error"],
        "desglose_por_tipo": desglose_por_tipo,
    }


def iniciar_lote_anulacion_nc(
    db: Session,
    *,
    current_user: Usuario | None = None,
    lote_origen_id: int | None = None,
    proceso_origen_id: int | None = None,
    fecha_emision: date | None = None,
    motivo: str | None = None,
    session_factory=None,
) -> LoteFacturacion:
    """
    Crea y lanza un `LoteFacturacion(tipo_lote='ANULACION_NC')` en segundo plano
    con exclusión mutua global (`activo_lock=1`) y validaciones previas de alcance,
    entorno ARCA y fechas válidas.
    """
    sf = _resolve_session_factory(db, session_factory)
    recuperar_lotes_estancados(db, session_factory=sf)

    existente = (
        db.query(LoteFacturacion.id)
        .filter(LoteFacturacion.activo_lock == 1)
        .first()
    )
    if existente is not None:
        raise HTTPException(
            status_code=status.HTTP_423_LOCKED,
            detail="Operación bloqueada temporalmente: existe un lote de facturación masiva en curso.",
            headers={"X-Facturacion-Lote-Activo": "true"},
        )

    resolved = _resolve_target_facturas_nc(
        db,
        lote_origen_id=lote_origen_id,
        proceso_origen_id=proceso_origen_id,
    )
    targets: list[tuple[Factura, float, float]] = resolved["targets"]
    if not targets:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No hay comprobantes con saldo pendiente para anular mediante Notas de Crédito.",
        )

    target_facturas = [f for f, _, _ in targets]
    arca_service = ArcaService()
    active_env = str(arca_service.environment or "mock").lower()

    entorno_error = _validate_nc_environment(target_facturas, active_env)
    if entorno_error is not None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=entorno_error,
        )

    date_info = _validate_nc_tipos_and_dates(db, target_facturas, active_env, fecha_emision)
    if not date_info["fecha_valida"]:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=date_info["fecha_error"],
        )

    pvs = {int(f.punto_venta or 1) for f in target_facturas}
    nc_types = {int(NC_CODE_BY_FACTURA[int(f.tipo_comprobante)]) for f in target_facturas}
    header_pv = next(iter(pvs)) if len(pvs) == 1 else 0
    header_tipo_nc = next(iter(nc_types)) if len(nc_types) == 1 else 0

    motivo_clean = (motivo or "").strip()[:500] or None
    user_id = current_user.id if current_user is not None else None
    user_name = (
        (current_user.nombre_completo or current_user.email)
        if current_user is not None
        else "Sistema"
    )
    now = _utcnow()

    lote = LoteFacturacion(
        tipo_lote="ANULACION_NC",
        motivo=motivo_clean,
        proceso_origen_id=int(proceso_origen_id) if proceso_origen_id is not None else None,
        lote_origen_id=int(lote_origen_id) if lote_origen_id is not None else None,
        estado="PENDIENTE",
        activo_lock=1,
        iniciado_por_usuario_id=user_id,
        iniciado_por_nombre=user_name,
        cancelacion_solicitada=False,
        environment=active_env,
        punto_venta=header_pv,
        tipo_comprobante=header_tipo_nc,
        fecha_emision=date_info["fecha_emision_evaluada"],
        total_items=len(targets),
        procesadas=0,
        emitidas_count=0,
        fallidas_count=0,
        canceladas_pendientes_count=0,
        lote_abortado=False,
        attempt=0,
        heartbeat_at=now,
    )

    try:
        db.add(lote)
        db.flush()

        origen_cob_ids = list(
            {
                int(f.cobranza_id_origen)
                for f, _, _ in targets
                if f.cobranza_id is None and f.cobranza_id_origen is not None
            }
        )
        existing_cob_ids: set[int] = set()
        for idx in range(0, len(origen_cob_ids), COBRANZA_IN_CHUNK_SIZE):
            chunk = origen_cob_ids[idx : idx + COBRANZA_IN_CHUNK_SIZE]
            rows = db.query(Cobranza.id).filter(Cobranza.id.in_(chunk)).all()
            existing_cob_ids.update(int(r[0]) for r in rows)

        item_rows = [
            {
                "lote_id": lote.id,
                "orden": idx,
                "cobranza_id": (
                    int(f.cobranza_id)
                    if f.cobranza_id is not None
                    else (
                        int(f.cobranza_id_origen)
                        if f.cobranza_id_origen is not None
                        and int(f.cobranza_id_origen) in existing_cob_ids
                        else None
                    )
                ),
                "factura_origen_id": int(f.id),
                "estado": "PENDIENTE",
            }
            for idx, (f, _, _) in enumerate(targets)
        ]
        for idx in range(0, len(item_rows), ITEM_INSERT_CHUNK_SIZE):
            db.execute(
                insert(LoteFacturacionItem),
                item_rows[idx : idx + ITEM_INSERT_CHUNK_SIZE],
            )
        db.commit()
        db.refresh(lote)
    except IntegrityError:
        db.rollback()
        has_active_lock = (
            db.query(LoteFacturacion.id)
            .filter(LoteFacturacion.activo_lock == 1)
            .first()
            is not None
        )
        if has_active_lock:
            raise HTTPException(
                status_code=status.HTTP_423_LOCKED,
                detail="Operación bloqueada temporalmente: existe un lote de facturación masiva en curso.",
                headers={"X-Facturacion-Lote-Activo": "true"},
            )
        raise

    start_lote_worker(lote.id, expected_attempt=0, session_factory=sf)
    return lote


def _mark_remaining_items_cancelled(session: Session, lote_id: int, now: datetime) -> int:
    session.execute(
        update(LoteFacturacionItem)
        .where(
            LoteFacturacionItem.lote_id == lote_id,
            LoteFacturacionItem.estado == "PENDIENTE",
        )
        .values(estado="CANCELADA", procesado_en=now)
    )
    cancelled_count = (
        session.query(func.count(LoteFacturacionItem.id))
        .filter(
            LoteFacturacionItem.lote_id == lote_id,
            LoteFacturacionItem.estado == "CANCELADA",
        )
        .scalar()
    )
    return int(cancelled_count or 0)


def _record_item_failure_or_abort(
    *,
    sf,
    engine,
    lote_id: int,
    item_id: int,
    my_worker_id: str,
    my_attempt: int,
    exc: Exception,
) -> bool:
    """
    Persiste un fallo individual o ejecuta el circuit breaker `ABORTADO_ARCA`.
    Retorna `True` si el worker debe detenerse (aborto o pérdida de lease),
    o `False` si debe continuar con el siguiente ítem.
    """
    err_msg = str(exc)[:1000]
    es_estructural = _es_error_estructural_arca(exc)
    now = _utcnow()

    with _db_access_guard(engine):
        session = sf()
        try:
            lote_row = (
                session.query(LoteFacturacion)
                .filter(
                    LoteFacturacion.id == lote_id,
                    LoteFacturacion.worker_id == my_worker_id,
                    LoteFacturacion.attempt == my_attempt,
                    LoteFacturacion.estado.in_(ACTIVE_BATCH_ESTADOS),
                )
                .first()
            )
            if lote_row is None:
                session.rollback()
                return True

            item = (
                session.query(LoteFacturacionItem)
                .filter(LoteFacturacionItem.id == item_id)
                .first()
            )
            if item is not None and item.estado == "PENDIENTE":
                item.estado = "FALLIDA"
                item.error_mensaje = err_msg
                item.procesado_en = now
                lote_row.procesadas = int(lote_row.procesadas or 0) + 1
                lote_row.fallidas_count = int(lote_row.fallidas_count or 0) + 1

            lote_row.heartbeat_at = now

            if es_estructural:
                session.flush()
                cancelled_total = _mark_remaining_items_cancelled(session, lote_id, now)
                lote_row.canceladas_pendientes_count = cancelled_total
                lote_row.lote_abortado = True
                lote_row.motivo_aborto = err_msg
                lote_row.estado = "ABORTADO_ARCA"
                lote_row.activo_lock = None
                lote_row.finalizado_en = now
                session.commit()
                logger.warning(
                    f"Lote #{lote_id} abortado automáticamente por error estructural de ARCA: {err_msg}"
                )
                return True

            session.commit()
            return False
        except Exception:
            session.rollback()
            raise
        finally:
            session.close()


def ejecutar_lote_facturacion(
    lote_id: int,
    *,
    worker_id: str | None = None,
    expected_attempt: int | None = None,
    already_claimed: bool = False,
    session_factory=None,
) -> None:
    """
    Ejecuta en segundo plano el procesamiento completo de un `LoteFacturacion`.
    Mantiene transacciones cortas (nunca sostiene una sesión DB abierta durante
    la llamada a ARCA) y usa fencing por `(worker_id, attempt)` para evitar
    escrituras de workers desplazados tras stale heartbeat recovery.
    """
    sf = _resolve_session_factory(None, session_factory)
    engine = _get_engine_from_factory(sf)
    my_worker_id = worker_id or f"pid-{os.getpid()}-{uuid.uuid4().hex[:8]}"
    my_attempt: int

    # 1. Reclamo inicial / verificación de lease
    with _db_access_guard(engine):
        session = sf()
        try:
            now = _utcnow()
            if already_claimed:
                if expected_attempt is None:
                    return
                my_attempt = int(expected_attempt)
                lote_row = (
                    session.query(LoteFacturacion)
                    .filter(
                        LoteFacturacion.id == lote_id,
                        LoteFacturacion.worker_id == my_worker_id,
                        LoteFacturacion.attempt == my_attempt,
                        LoteFacturacion.estado.in_(ACTIVE_BATCH_ESTADOS),
                    )
                    .first()
                )
                if lote_row is None:
                    return
                if lote_row.iniciado_en is None:
                    lote_row.iniciado_en = now
                lote_row.heartbeat_at = now
                session.commit()
            else:
                where_clauses = [
                    LoteFacturacion.id == lote_id,
                    LoteFacturacion.estado.in_(ACTIVE_BATCH_ESTADOS),
                ]
                if expected_attempt is not None:
                    where_clauses.append(LoteFacturacion.attempt == int(expected_attempt))

                res = session.execute(
                    update(LoteFacturacion)
                    .where(*where_clauses)
                    .values(
                        estado="PROCESANDO",
                        worker_id=my_worker_id,
                        attempt=LoteFacturacion.attempt + 1,
                        heartbeat_at=now,
                        iniciado_en=func.coalesce(LoteFacturacion.iniciado_en, now),
                    )
                )
                if res.rowcount != 1:
                    session.rollback()
                    return
                session.commit()

                lote_row = (
                    session.query(LoteFacturacion)
                    .filter(LoteFacturacion.id == lote_id)
                    .first()
                )
                if lote_row is None or lote_row.worker_id != my_worker_id:
                    return
                my_attempt = int(lote_row.attempt)

            pv_eff = int(lote_row.punto_venta or 1)
            tipo_eff = int(lote_row.tipo_comprobante or 6)
            fecha_emision_lote = lote_row.fecha_emision
            tipo_lote = (lote_row.tipo_lote or "EMISION").strip().upper()
            motivo_lote = lote_row.motivo

            pending_items = (
                session.query(
                    LoteFacturacionItem.id,
                    LoteFacturacionItem.cobranza_id,
                    LoteFacturacionItem.factura_origen_id,
                )
                .filter(
                    LoteFacturacionItem.lote_id == lote_id,
                    LoteFacturacionItem.estado == "PENDIENTE",
                )
                .order_by(LoteFacturacionItem.orden.asc())
                .all()
            )
            pending_pairs = [
                (
                    int(r[0]),
                    int(r[1]) if r[1] is not None else None,
                    int(r[2]) if r[2] is not None else None,
                )
                for r in pending_items
            ]
        finally:
            session.close()

    arca_service = ArcaService()

    try:
        for item_id, cob_id, fact_orig_id in pending_pairs:
            if tipo_lote == "ANULACION_NC":
                nc_snapshot: dict[str, Any] | None = None
                ultimo_nro_nc: int | None = None

                # 2. Lectura corta (ANULACION_NC): fencing, cancelación, idempotencia y snapshot
                with _db_access_guard(engine):
                    session = sf()
                    try:
                        lote_row = (
                            session.query(LoteFacturacion)
                            .filter(LoteFacturacion.id == lote_id)
                            .first()
                        )
                        if (
                            lote_row is None
                            or lote_row.estado not in ACTIVE_BATCH_ESTADOS
                            or lote_row.worker_id != my_worker_id
                            or int(lote_row.attempt or 0) != my_attempt
                        ):
                            return

                        now = _utcnow()
                        if lote_row.cancelacion_solicitada:
                            cancelled_total = _mark_remaining_items_cancelled(session, lote_id, now)
                            res_cancel = session.execute(
                                update(LoteFacturacion)
                                .where(
                                    LoteFacturacion.id == lote_id,
                                    LoteFacturacion.worker_id == my_worker_id,
                                    LoteFacturacion.attempt == my_attempt,
                                    LoteFacturacion.estado.in_(ACTIVE_BATCH_ESTADOS),
                                )
                                .values(
                                    estado="CANCELADO",
                                    activo_lock=None,
                                    canceladas_pendientes_count=cancelled_total,
                                    finalizado_en=now,
                                    heartbeat_at=now,
                                )
                            )
                            if res_cancel.rowcount == 1:
                                session.commit()
                            else:
                                session.rollback()
                            return

                        item = (
                            session.query(LoteFacturacionItem)
                            .filter(LoteFacturacionItem.id == item_id)
                            .first()
                        )
                        if item is None or item.estado != "PENDIENTE":
                            continue

                        if fact_orig_id is None:
                            item.estado = "FALLIDA"
                            item.error_mensaje = "Ítem sin factura origen asociada."
                            item.procesado_en = now
                            lote_row.procesadas = int(lote_row.procesadas or 0) + 1
                            lote_row.fallidas_count = int(lote_row.fallidas_count or 0) + 1
                            lote_row.heartbeat_at = now
                            session.commit()
                            continue

                        factura_orig = (
                            session.query(Factura)
                            .options(
                                joinedload(Factura.cobranza)
                                .joinedload(Cobranza.cuota)
                                .joinedload(Cuota.credito)
                                .joinedload(Credito.cliente)
                            )
                            .filter(Factura.id == fact_orig_id)
                            .first()
                        )
                        if factura_orig is None:
                            item.estado = "FALLIDA"
                            item.error_mensaje = f"Factura origen #{fact_orig_id} no encontrada."
                            item.procesado_en = now
                            lote_row.procesadas = int(lote_row.procesadas or 0) + 1
                            lote_row.fallidas_count = int(lote_row.fallidas_count or 0) + 1
                            lote_row.heartbeat_at = now
                            session.commit()
                            continue

                        if int(factura_orig.tipo_comprobante) in CODIGOS_NOTA_CREDITO:
                            item.estado = "FALLIDA"
                            item.error_mensaje = "No se puede emitir Nota de Crédito sobre otra Nota de Crédito."
                            item.procesado_en = now
                            lote_row.procesadas = int(lote_row.procesadas or 0) + 1
                            lote_row.fallidas_count = int(lote_row.fallidas_count or 0) + 1
                            lote_row.heartbeat_at = now
                            session.commit()
                            continue

                        ncs_previas = (
                            session.query(Factura)
                            .filter(
                                Factura.comprobante_asociado_id == factura_orig.id,
                                Factura.tipo_comprobante.in_(CODIGOS_NOTA_CREDITO),
                            )
                            .order_by(Factura.id.desc())
                            .all()
                        )
                        ya_acreditado = round(
                            sum(float(nc.importe_total or 0.0) for nc in ncs_previas), 2
                        )
                        saldo_pendiente_nc = round(
                            max(0.0, float(factura_orig.importe_total or 0.0) - ya_acreditado),
                            2,
                        )
                        if saldo_pendiente_nc <= 0.01:
                            aplicar_reapertura_si_nc_cubre_100(session, factura_orig, None)
                            item.estado = "EMITIDA"
                            item.factura_id = ncs_previas[0].id if ncs_previas else None
                            item.procesado_en = now
                            lote_row.procesadas = int(lote_row.procesadas or 0) + 1
                            lote_row.emitidas_count = int(lote_row.emitidas_count or 0) + 1
                            lote_row.heartbeat_at = now
                            session.commit()
                            continue

                        env_err = _validate_nc_environment(
                            [factura_orig], arca_service.environment
                        )
                        if env_err is not None:
                            item.estado = "FALLIDA"
                            item.error_mensaje = env_err[:1000]
                            item.procesado_en = now
                            lote_row.procesadas = int(lote_row.procesadas or 0) + 1
                            lote_row.fallidas_count = int(lote_row.fallidas_count or 0) + 1
                            lote_row.heartbeat_at = now
                            session.commit()
                            continue

                        tipo_nc_eff = NC_CODE_BY_FACTURA.get(int(factura_orig.tipo_comprobante))
                        if tipo_nc_eff is None:
                            item.estado = "FALLIDA"
                            item.error_mensaje = f"Tipo de comprobante {factura_orig.tipo_comprobante} sin código NC."
                            item.procesado_en = now
                            lote_row.procesadas = int(lote_row.procesadas or 0) + 1
                            lote_row.fallidas_count = int(lote_row.fallidas_count or 0) + 1
                            lote_row.heartbeat_at = now
                            session.commit()
                            continue

                        cob_origen_id = (
                            factura_orig.cobranza_id
                            or factura_orig.cobranza_id_origen
                            or cob_id
                        )
                        cob_orig = factura_orig.cobranza
                        if cob_orig is None and cob_origen_id is not None:
                            cob_orig = (
                                session.query(Cobranza)
                                .options(
                                    joinedload(Cobranza.cuota)
                                    .joinedload(Cuota.credito)
                                    .joinedload(Credito.cliente)
                                )
                                .filter(Cobranza.id == int(cob_origen_id))
                                .first()
                            )

                        nc_bd = compute_nc_prorated_breakdown(
                            factura_orig, saldo_pendiente_nc, cob_orig
                        )
                        pv_item = int(factura_orig.punto_venta or 1)

                        cli = (
                            cob_orig.cuota.credito.cliente
                            if (
                                cob_orig is not None
                                and cob_orig.cuota
                                and cob_orig.cuota.credito
                                and cob_orig.cuota.credito.cliente
                            )
                            else None
                        )
                        razon_social = (factura_orig.razon_social_receptor or "").strip()
                        if not razon_social and cli is not None:
                            razon_social = f"{cli.apellido}, {cli.nombre}"
                        razon_social = razon_social or "Consumidor Final"

                        cuit_raw = (factura_orig.cuit_cliente or "").strip() or (
                            (cli.cuil or cli.documento or "").strip()
                            if cli is not None
                            else ""
                        )
                        clean_doc = _clean_cuit(cuit_raw)
                        tipo_doc = (factura_orig.tipo_doc_receptor or "").strip()
                        if not tipo_doc:
                            if len(clean_doc) == 11:
                                tipo_doc = "CUIL"
                            elif len(clean_doc) >= 7:
                                tipo_doc = "DNI"
                            else:
                                tipo_doc = "CF"

                        domicilio = (factura_orig.domicilio_receptor or "").strip() or None
                        if not domicilio and cli is not None and cli.calle:
                            domicilio = (
                                f"{cli.calle} {cli.calle_nro or ''}, {cli.localidad or ''}".strip(", ")
                            )

                        provincia_id = factura_orig.provincia_id
                        if provincia_id is None and cli is not None:
                            provincia_id = cli.id_provincia

                        info_nc = get_info_tipo_comprobante(tipo_nc_eff)
                        cond_iva_rec = (factura_orig.condicion_iva_receptor or "").strip() or (
                            "Responsable Inscripto"
                            if info_nc["letra"] in ("A", "M")
                            else (
                                "Cliente del Exterior"
                                if info_nc["letra"] == "E"
                                else "Consumidor Final"
                            )
                        )
                        doc_tipo_num = (
                            80 if len(clean_doc) == 11 else (96 if len(clean_doc) >= 7 else 99)
                        )
                        cond_iva_id = (
                            int(factura_orig.condicion_iva_receptor_id)
                            if factura_orig.condicion_iva_receptor_id is not None
                            else resolve_condicion_iva_receptor_id(
                                cond_iva_rec,
                                tipo_comprobante=tipo_nc_eff,
                                doc_tipo=doc_tipo_num,
                            )
                        )

                        info_orig = get_info_tipo_comprobante(factura_orig.tipo_comprobante)
                        comp_asoc_str = (
                            f"{info_orig['nombre']} {pv_item:04d}-{int(factura_orig.nro_comprobante):08d}"
                        )
                        comp_asoc_dict = {
                            "tipo_comprobante": int(factura_orig.tipo_comprobante),
                            "punto_venta": pv_item,
                            "nro_comprobante": int(factura_orig.nro_comprobante),
                            "fecha_emision": factura_orig.fecha_emision,
                        }

                        motivo_clean = (motivo_lote or "").strip()
                        obs_val = (
                            f"{motivo_clean} ({comp_asoc_str})"[:500]
                            if motivo_clean
                            else f"Anulación s/ {comp_asoc_str}"[:500]
                        )

                        concepto_arca = int(factura_orig.concepto_arca or 2)
                        fecha_eff_nc = fecha_emision_lote or date.today()
                        fecha_serv_desde = fecha_eff_nc if concepto_arca in (2, 3) else None
                        fecha_serv_hasta = fecha_eff_nc if concepto_arca in (2, 3) else None
                        fecha_vto_pago = (
                            max(fecha_eff_nc, date.today())
                            if concepto_arca in (2, 3)
                            else None
                        )

                        nc_snapshot = {
                            "factura_origen_id": int(factura_orig.id),
                            "cobranza_id_origen": int(cob_origen_id)
                            if cob_origen_id is not None
                            else None,
                            "origen": (
                                "COBRANZA"
                                if cob_origen_id is not None
                                else (factura_orig.origen or "FINANZAS")
                            ),
                            "pv_eff": pv_item,
                            "tipo_nc_eff": int(tipo_nc_eff),
                            "concepto_arca": concepto_arca,
                            "fecha_eff": fecha_eff_nc,
                            "fecha_servicio_desde": fecha_serv_desde,
                            "fecha_servicio_hasta": fecha_serv_hasta,
                            "fecha_vencimiento_pago": fecha_vto_pago,
                            "tipo_doc_receptor": tipo_doc,
                            "cuit_cliente": clean_doc or cuit_raw or None,
                            "razon_social_receptor": razon_social,
                            "domicilio_receptor": domicilio,
                            "condicion_iva_receptor": cond_iva_rec,
                            "condicion_iva_receptor_id": cond_iva_id,
                            "provincia_id": provincia_id,
                            "comprobante_asociado": comp_asoc_dict,
                            "comprobante_asociado_str": comp_asoc_str,
                            "observaciones": obs_val,
                            "breakdown": nc_bd,
                        }

                        if arca_service.use_mock or arca_service.environment == "mock":
                            max_nro = (
                                session.query(func.max(Factura.nro_comprobante))
                                .filter(
                                    Factura.punto_venta == pv_item,
                                    Factura.tipo_comprobante == int(tipo_nc_eff),
                                )
                                .scalar()
                            )
                            ultimo_nro_nc = int(max_nro or 0)
                    finally:
                        session.close()

                if nc_snapshot is None:
                    continue

                nc_bd_snap = nc_snapshot["breakdown"]
                estado_arca_nc = (
                    "MOCK"
                    if arca_service.use_mock
                    else f"AUTORIZADA_{arca_service.environment.upper()}"
                )
                extra_contingencia_nc = {
                    "origen": nc_snapshot["origen"],
                    "cobranza_id": None,
                    "cobranza_id_origen": nc_snapshot["cobranza_id_origen"],
                    "concepto_arca": nc_snapshot["concepto_arca"],
                    "fecha_servicio_desde": nc_snapshot["fecha_servicio_desde"],
                    "fecha_servicio_hasta": nc_snapshot["fecha_servicio_hasta"],
                    "fecha_vencimiento_pago": nc_snapshot["fecha_vencimiento_pago"],
                    "tipo_doc_receptor": nc_snapshot["tipo_doc_receptor"],
                    "razon_social_receptor": nc_snapshot["razon_social_receptor"],
                    "domicilio_receptor": nc_snapshot["domicilio_receptor"],
                    "condicion_iva_receptor": nc_snapshot["condicion_iva_receptor"],
                    "condicion_iva_receptor_id": nc_snapshot["condicion_iva_receptor_id"],
                    "provincia_id": nc_snapshot["provincia_id"],
                    "comprobante_asociado_id": nc_snapshot["factura_origen_id"],
                    "comprobante_asociado_str": nc_snapshot["comprobante_asociado_str"],
                    "importe_no_gravado": nc_bd_snap["importe_no_gravado"],
                    "importe_exento": nc_bd_snap["importe_exento"],
                    "neto_gravado_0": nc_bd_snap["neto_gravado_0"],
                    "neto_gravado_21": nc_bd_snap["neto_gravado_21"],
                    "neto_gravado_105": nc_bd_snap["neto_gravado_105"],
                    "neto_gravado_27": nc_bd_snap["neto_gravado_27"],
                    "iva_21": nc_bd_snap["iva_21"],
                    "iva_105": nc_bd_snap["iva_105"],
                    "iva_27": nc_bd_snap["iva_27"],
                    "percepcion_iva": nc_bd_snap["percepcion_iva"],
                    "percepcion_iibb": nc_bd_snap["percepcion_iibb"],
                    "otros_impuestos": nc_bd_snap["otros_impuestos"],
                    "estado_arca": estado_arca_nc,
                    "observaciones": nc_snapshot["observaciones"],
                }

                # 3. Llamada externa a ARCA (ANULACION_NC) sin sesión DB abierta
                res_arca_nc: dict[str, Any] | None = None
                try:
                    res_arca_nc = arca_service.emitir_factura(
                        punto_venta=nc_snapshot["pv_eff"],
                        tipo_comprobante=nc_snapshot["tipo_nc_eff"],
                        importe_total=nc_bd_snap["importe_total"],
                        cuit_cliente=nc_snapshot["cuit_cliente"],
                        fecha_emision=nc_snapshot["fecha_eff"],
                        ultimo_nro=ultimo_nro_nc,
                        db=None,
                        concepto_arca=nc_snapshot["concepto_arca"],
                        tipo_doc_receptor=nc_snapshot["tipo_doc_receptor"],
                        condicion_iva_receptor=nc_snapshot["condicion_iva_receptor"],
                        condicion_iva_receptor_id=nc_snapshot["condicion_iva_receptor_id"],
                        comprobante_asociado=nc_snapshot["comprobante_asociado"],
                        comprobante_asociado_str=nc_snapshot["comprobante_asociado_str"],
                        fce_anulacion="N",
                        importe_no_gravado=nc_bd_snap["importe_no_gravado"],
                        importe_exento=nc_bd_snap["importe_exento"],
                        neto_gravado_0=nc_bd_snap["neto_gravado_0"],
                        neto_gravado_21=nc_bd_snap["neto_gravado_21"],
                        neto_gravado_105=nc_bd_snap["neto_gravado_105"],
                        neto_gravado_27=nc_bd_snap["neto_gravado_27"],
                        iva_21=nc_bd_snap["iva_21"],
                        iva_105=nc_bd_snap["iva_105"],
                        iva_27=nc_bd_snap["iva_27"],
                        percepcion_iva=nc_bd_snap["percepcion_iva"],
                        percepcion_iibb=nc_bd_snap["percepcion_iibb"],
                        otros_impuestos=nc_bd_snap["otros_impuestos"],
                        otros_tributos=round(
                            nc_bd_snap["percepcion_iva"]
                            + nc_bd_snap["percepcion_iibb"]
                            + nc_bd_snap["otros_impuestos"],
                            2,
                        ),
                        fecha_servicio_desde=nc_snapshot["fecha_servicio_desde"],
                        fecha_servicio_hasta=nc_snapshot["fecha_servicio_hasta"],
                        fecha_vencimiento_pago=nc_snapshot["fecha_vencimiento_pago"],
                    )
                except Exception as arca_exc:
                    should_stop = _record_item_failure_or_abort(
                        sf=sf,
                        engine=engine,
                        lote_id=lote_id,
                        item_id=item_id,
                        my_worker_id=my_worker_id,
                        my_attempt=my_attempt,
                        exc=arca_exc,
                    )
                    if should_stop:
                        return
                    continue

                # 4. Persistencia atómica (ANULACION_NC) + reapertura 100%
                db_persist_exc_nc: Exception | None = None
                with _db_access_guard(engine):
                    session = sf()
                    try:
                        now = _utcnow()
                        lote_row = (
                            session.query(LoteFacturacion)
                            .filter(
                                LoteFacturacion.id == lote_id,
                                LoteFacturacion.worker_id == my_worker_id,
                                LoteFacturacion.attempt == my_attempt,
                                LoteFacturacion.estado.in_(ACTIVE_BATCH_ESTADOS),
                            )
                            .first()
                        )
                        if lote_row is None:
                            session.rollback()
                            if isinstance(res_arca_nc, dict) and res_arca_nc.get("cae"):
                                registrar_cae_contingencia(
                                    res_arca_nc,
                                    "Worker desplazado antes de persistir CAE de NC",
                                    extra_data=extra_contingencia_nc,
                                )
                                logger.critical(
                                    f"[ARCA CRITICAL] CAE {res_arca_nc.get('cae')} otorgado para NC de factura {fact_orig_id} "
                                    f"pero worker {my_worker_id} fue desplazado antes de commit."
                                )
                            return

                        item = (
                            session.query(LoteFacturacionItem)
                            .filter(LoteFacturacionItem.id == item_id)
                            .first()
                        )
                        if item is None or item.estado != "PENDIENTE":
                            continue

                        factura_orig = (
                            session.query(Factura)
                            .filter(Factura.id == nc_snapshot["factura_origen_id"])
                            .first()
                        )
                        if factura_orig is None:
                            item.estado = "FALLIDA"
                            item.error_mensaje = f"Factura origen #{nc_snapshot['factura_origen_id']} no encontrada."
                            item.procesado_en = now
                            lote_row.procesadas = int(lote_row.procesadas or 0) + 1
                            lote_row.fallidas_count = int(lote_row.fallidas_count or 0) + 1
                            lote_row.heartbeat_at = now
                            session.commit()
                            continue

                        nueva_nc = Factura(
                            cobranza_id=None,
                            cobranza_id_origen=nc_snapshot["cobranza_id_origen"],
                            origen=nc_snapshot["origen"],
                            punto_venta=res_arca_nc["punto_venta"],
                            tipo_comprobante=res_arca_nc["tipo_comprobante"],
                            nro_comprobante=res_arca_nc["nro_comprobante"],
                            fecha_emision=res_arca_nc["fecha_emision"],
                            concepto_arca=nc_snapshot["concepto_arca"],
                            fecha_servicio_desde=nc_snapshot["fecha_servicio_desde"],
                            fecha_servicio_hasta=nc_snapshot["fecha_servicio_hasta"],
                            fecha_vencimiento_pago=nc_snapshot["fecha_vencimiento_pago"],
                            tipo_doc_receptor=nc_snapshot["tipo_doc_receptor"],
                            cuit_cliente=res_arca_nc["cuit_cliente"],
                            razon_social_receptor=nc_snapshot["razon_social_receptor"],
                            domicilio_receptor=nc_snapshot["domicilio_receptor"],
                            condicion_iva_receptor=nc_snapshot["condicion_iva_receptor"],
                            condicion_iva_receptor_id=nc_snapshot["condicion_iva_receptor_id"],
                            provincia_id=nc_snapshot["provincia_id"],
                            comprobante_asociado_id=factura_orig.id,
                            comprobante_asociado_str=nc_snapshot["comprobante_asociado_str"],
                            importe_no_gravado=nc_bd_snap["importe_no_gravado"],
                            importe_exento=nc_bd_snap["importe_exento"],
                            neto_gravado_0=nc_bd_snap["neto_gravado_0"],
                            neto_gravado_21=nc_bd_snap["neto_gravado_21"],
                            neto_gravado_105=nc_bd_snap["neto_gravado_105"],
                            neto_gravado_27=nc_bd_snap["neto_gravado_27"],
                            iva_21=nc_bd_snap["iva_21"],
                            iva_105=nc_bd_snap["iva_105"],
                            iva_27=nc_bd_snap["iva_27"],
                            percepcion_iva=nc_bd_snap["percepcion_iva"],
                            percepcion_iibb=nc_bd_snap["percepcion_iibb"],
                            otros_impuestos=nc_bd_snap["otros_impuestos"],
                            importe_total=nc_bd_snap["importe_total"],
                            cae=res_arca_nc["cae"],
                            vencimiento_cae=res_arca_nc["vencimiento_cae"],
                            estado_arca=estado_arca_nc,
                            observaciones=nc_snapshot["observaciones"],
                        )
                        session.add(nueva_nc)
                        session.flush()
                        aplicar_reapertura_si_nc_cubre_100(session, factura_orig, nueva_nc)

                        item.estado = "EMITIDA"
                        item.factura_id = nueva_nc.id
                        item.procesado_en = now
                        lote_row.procesadas = int(lote_row.procesadas or 0) + 1
                        lote_row.emitidas_count = int(lote_row.emitidas_count or 0) + 1
                        lote_row.heartbeat_at = now
                        session.commit()
                    except Exception as db_exc:
                        session.rollback()
                        db_persist_exc_nc = db_exc
                        if isinstance(res_arca_nc, dict) and res_arca_nc.get("cae"):
                            registrar_cae_contingencia(
                                res_arca_nc,
                                str(db_exc),
                                extra_data=extra_contingencia_nc,
                            )
                            logger.critical(
                                f"[ARCA CRITICAL] CAE {res_arca_nc.get('cae')} otorgado para NC de factura {fact_orig_id} "
                                f"pero falló commit en BD: {db_exc}"
                            )
                    finally:
                        session.close()

                if db_persist_exc_nc is not None:
                    should_stop = _record_item_failure_or_abort(
                        sf=sf,
                        engine=engine,
                        lote_id=lote_id,
                        item_id=item_id,
                        my_worker_id=my_worker_id,
                        my_attempt=my_attempt,
                        exc=db_persist_exc_nc,
                    )
                    if should_stop:
                        return
                continue

            if cob_id is None:
                continue

            snapshot: dict[str, Any] | None = None
            ultimo_nro: int | None = None

            # 2. Lectura corta: verificar fencing, cancelación, idempotencia y extraer snapshot
            with _db_access_guard(engine):
                session = sf()
                try:
                    lote_row = (
                        session.query(LoteFacturacion)
                        .filter(LoteFacturacion.id == lote_id)
                        .first()
                    )
                    if (
                        lote_row is None
                        or lote_row.estado not in ACTIVE_BATCH_ESTADOS
                        or lote_row.worker_id != my_worker_id
                        or int(lote_row.attempt or 0) != my_attempt
                    ):
                        return

                    now = _utcnow()
                    if lote_row.cancelacion_solicitada:
                        cancelled_total = _mark_remaining_items_cancelled(session, lote_id, now)
                        res_cancel = session.execute(
                            update(LoteFacturacion)
                            .where(
                                LoteFacturacion.id == lote_id,
                                LoteFacturacion.worker_id == my_worker_id,
                                LoteFacturacion.attempt == my_attempt,
                                LoteFacturacion.estado.in_(ACTIVE_BATCH_ESTADOS),
                            )
                            .values(
                                estado="CANCELADO",
                                activo_lock=None,
                                canceladas_pendientes_count=cancelled_total,
                                finalizado_en=now,
                                heartbeat_at=now,
                            )
                        )
                        if res_cancel.rowcount == 1:
                            session.commit()
                        else:
                            session.rollback()
                        return

                    item = (
                        session.query(LoteFacturacionItem)
                        .filter(LoteFacturacionItem.id == item_id)
                        .first()
                    )
                    if item is None or item.estado != "PENDIENTE":
                        continue

                    cobranza = (
                        session.query(Cobranza)
                        .options(
                            joinedload(Cobranza.cuota)
                            .joinedload(Cuota.credito)
                            .joinedload(Credito.cliente)
                        )
                        .filter(Cobranza.id == cob_id)
                        .first()
                    )
                    existing_factura = (
                        session.query(Factura)
                        .filter(Factura.cobranza_id == cob_id)
                        .first()
                    )

                    if cobranza is None:
                        item.estado = "FALLIDA"
                        item.error_mensaje = f"Cobranza {cob_id} no encontrada."
                        item.procesado_en = now
                        lote_row.procesadas = int(lote_row.procesadas or 0) + 1
                        lote_row.fallidas_count = int(lote_row.fallidas_count or 0) + 1
                        lote_row.heartbeat_at = now
                        session.commit()
                        continue

                    if cobranza.facturada or existing_factura is not None:
                        if not cobranza.facturada:
                            cobranza.facturada = True
                        item.estado = "EMITIDA"
                        item.factura_id = existing_factura.id if existing_factura else None
                        item.procesado_en = now
                        lote_row.procesadas = int(lote_row.procesadas or 0) + 1
                        lote_row.emitidas_count = int(lote_row.emitidas_count or 0) + 1
                        lote_row.heartbeat_at = now
                        session.commit()
                        continue

                    snapshot = extract_cobranza_billing_snapshot(cobranza)
                    if arca_service.use_mock or arca_service.environment == "mock":
                        max_nro = (
                            session.query(func.max(Factura.nro_comprobante))
                            .filter(
                                Factura.punto_venta == pv_eff,
                                Factura.tipo_comprobante == tipo_eff,
                            )
                            .scalar()
                        )
                        ultimo_nro = int(max_nro or 0)
                finally:
                    session.close()

            if snapshot is None:
                continue

            # 3. Llamada externa a ARCA sin ninguna sesión DB abierta
            res_arca: dict[str, Any] | None = None
            try:
                res_arca = emitir_cobranza_en_arca(
                    arca_service,
                    snapshot,
                    pv_eff,
                    tipo_eff,
                    fecha_emision_lote,
                    db=None,
                    ultimo_nro=ultimo_nro,
                )
            except Exception as arca_exc:
                should_stop = _record_item_failure_or_abort(
                    sf=sf,
                    engine=engine,
                    lote_id=lote_id,
                    item_id=item_id,
                    my_worker_id=my_worker_id,
                    my_attempt=my_attempt,
                    exc=arca_exc,
                )
                if should_stop:
                    return
                continue

            # 4. Persistencia atómica con verificación de fencing
            db_persist_exc: Exception | None = None
            with _db_access_guard(engine):
                session = sf()
                try:
                    now = _utcnow()
                    lote_row = (
                        session.query(LoteFacturacion)
                        .filter(
                            LoteFacturacion.id == lote_id,
                            LoteFacturacion.worker_id == my_worker_id,
                            LoteFacturacion.attempt == my_attempt,
                            LoteFacturacion.estado.in_(ACTIVE_BATCH_ESTADOS),
                        )
                        .first()
                    )
                    if lote_row is None:
                        session.rollback()
                        if isinstance(res_arca, dict) and res_arca.get("cae"):
                            registrar_cae_contingencia(
                                res_arca,
                                "Worker desplazado antes de persistir CAE",
                                extra_data=build_cae_contingencia_extra_data(
                                    snapshot, arca_service, fecha_emision_lote
                                ),
                            )
                            logger.critical(
                                f"[ARCA CRITICAL] CAE {res_arca.get('cae')} otorgado para cobranza {cob_id} "
                                f"pero worker {my_worker_id} fue desplazado antes de commit."
                            )
                        return

                    item = (
                        session.query(LoteFacturacionItem)
                        .filter(LoteFacturacionItem.id == item_id)
                        .first()
                    )
                    if item is None or item.estado != "PENDIENTE":
                        continue

                    cobranza = (
                        session.query(Cobranza)
                        .filter(Cobranza.id == cob_id)
                        .first()
                    )
                    existing_factura = (
                        session.query(Factura)
                        .filter(Factura.cobranza_id == cob_id)
                        .first()
                    )
                    if cobranza is None:
                        item.estado = "FALLIDA"
                        item.error_mensaje = f"Cobranza {cob_id} no encontrada."
                        item.procesado_en = now
                        lote_row.procesadas = int(lote_row.procesadas or 0) + 1
                        lote_row.fallidas_count = int(lote_row.fallidas_count or 0) + 1
                        lote_row.heartbeat_at = now
                        session.commit()
                        continue

                    if cobranza.facturada or existing_factura is not None:
                        if not cobranza.facturada:
                            cobranza.facturada = True
                        item.estado = "EMITIDA"
                        item.factura_id = existing_factura.id if existing_factura else None
                        item.procesado_en = now
                        lote_row.procesadas = int(lote_row.procesadas or 0) + 1
                        lote_row.emitidas_count = int(lote_row.emitidas_count or 0) + 1
                        lote_row.heartbeat_at = now
                        session.commit()
                        continue

                    nueva_factura, _ = facturar_cobranza_unica(
                        db=session,
                        cobranza_id_or_data=cobranza,
                        arca_service=arca_service,
                        pv_eff=pv_eff,
                        tipo_eff=tipo_eff,
                        fecha_emision=fecha_emision_lote,
                        auto_commit=False,
                        arca_result=res_arca,
                        snapshot=snapshot,
                    )
                    item.estado = "EMITIDA"
                    item.factura_id = nueva_factura.id
                    item.procesado_en = now
                    lote_row.procesadas = int(lote_row.procesadas or 0) + 1
                    lote_row.emitidas_count = int(lote_row.emitidas_count or 0) + 1
                    lote_row.heartbeat_at = now
                    session.commit()
                except Exception as db_exc:
                    session.rollback()
                    db_persist_exc = db_exc
                    if isinstance(res_arca, dict) and res_arca.get("cae"):
                        registrar_cae_contingencia(
                            res_arca,
                            str(db_exc),
                            extra_data=build_cae_contingencia_extra_data(
                                snapshot, arca_service, fecha_emision_lote
                            ),
                        )
                        logger.critical(
                            f"[ARCA CRITICAL] CAE {res_arca.get('cae')} otorgado para cobranza {cob_id} "
                            f"pero falló commit en BD: {db_exc}"
                        )
                finally:
                    session.close()

            if db_persist_exc is not None:
                should_stop = _record_item_failure_or_abort(
                    sf=sf,
                    engine=engine,
                    lote_id=lote_id,
                    item_id=item_id,
                    my_worker_id=my_worker_id,
                    my_attempt=my_attempt,
                    exc=db_persist_exc,
                )
                if should_stop:
                    return

        # 5. Finalización normal del lote
        with _db_access_guard(engine):
            session = sf()
            try:
                now = _utcnow()
                lote_row = (
                    session.query(LoteFacturacion)
                    .filter(
                        LoteFacturacion.id == lote_id,
                        LoteFacturacion.worker_id == my_worker_id,
                        LoteFacturacion.attempt == my_attempt,
                        LoteFacturacion.estado.in_(ACTIVE_BATCH_ESTADOS),
                    )
                    .first()
                )
                if lote_row is not None:
                    final_estado = (
                        "COMPLETADO_CON_ERRORES"
                        if int(lote_row.fallidas_count or 0) > 0
                        else "COMPLETADO"
                    )
                    lote_row.estado = final_estado
                    lote_row.activo_lock = None
                    lote_row.finalizado_en = now
                    lote_row.heartbeat_at = now
                    session.commit()
            except Exception:
                session.rollback()
                raise
            finally:
                session.close()

    except Exception as fatal_exc:
        logger.exception(
            f"Error interno inesperado en worker de facturación del lote #{lote_id}: {fatal_exc}"
        )
        with _db_access_guard(engine):
            session = sf()
            try:
                now = _utcnow()
                res_abort = session.execute(
                    update(LoteFacturacion)
                    .where(
                        LoteFacturacion.id == lote_id,
                        LoteFacturacion.worker_id == my_worker_id,
                        LoteFacturacion.attempt == my_attempt,
                        LoteFacturacion.estado.in_(ACTIVE_BATCH_ESTADOS),
                    )
                    .values(
                        estado="ABORTADO_ARCA",
                        activo_lock=None,
                        lote_abortado=True,
                        motivo_aborto=f"Error interno inesperado en worker: {fatal_exc}"[:1000],
                        finalizado_en=now,
                        heartbeat_at=now,
                    )
                )
                if res_abort.rowcount != 1:
                    session.rollback()
                else:
                    cancelled_total = _mark_remaining_items_cancelled(session, lote_id, now)
                    session.execute(
                        update(LoteFacturacion)
                        .where(LoteFacturacion.id == lote_id)
                        .values(canceladas_pendientes_count=cancelled_total)
                    )
                    session.commit()
            except Exception:
                session.rollback()
            finally:
                session.close()


def recuperar_lotes_estancados(
    db: Session,
    stale_seconds: int | None = None,
    session_factory=None,
) -> list[int]:
    """
    Detecta lotes activos cuyo `heartbeat_at` haya excedido el umbral
    `BATCH_HEARTBEAT_STALE_SECONDS` y realiza un takeover atómico CAS usando
    el contador entero `attempt`.
    """
    threshold_sec = int(
        stale_seconds if stale_seconds is not None else BATCH_HEARTBEAT_STALE_SECONDS
    )
    now = _utcnow()
    cutoff = now - timedelta(seconds=threshold_sec)

    recovered_ids: list[int] = []
    to_spawn: list[tuple[int, str, int]] = []
    sf = _resolve_session_factory(db, session_factory)
    engine = db.get_bind()

    with _db_access_guard(engine):
        activos = (
            db.query(LoteFacturacion)
            .filter(LoteFacturacion.estado.in_(ACTIVE_BATCH_ESTADOS))
            .all()
        )

        for lote in activos:
            hb = _ensure_utc(lote.heartbeat_at)
            if hb is None or hb > cutoff:
                continue

            lote_id = int(lote.id)
            expected_attempt = int(lote.attempt or 0)
            new_worker_id = f"recover-pid-{os.getpid()}-{uuid.uuid4().hex[:8]}"

            res = db.execute(
                update(LoteFacturacion)
                .where(
                    LoteFacturacion.id == lote_id,
                    LoteFacturacion.estado.in_(ACTIVE_BATCH_ESTADOS),
                    LoteFacturacion.attempt == expected_attempt,
                )
                .values(
                    worker_id=new_worker_id,
                    attempt=expected_attempt + 1,
                    heartbeat_at=now,
                    estado="PROCESANDO",
                    iniciado_en=func.coalesce(LoteFacturacion.iniciado_en, now),
                )
            )
            if res.rowcount == 1:
                db.commit()
                to_spawn.append((lote_id, new_worker_id, expected_attempt + 1))
                recovered_ids.append(lote_id)
            else:
                db.rollback()

    for lote_id, new_worker_id, next_attempt in to_spawn:
        start_lote_worker(
            lote_id,
            worker_id=new_worker_id,
            expected_attempt=next_attempt,
            already_claimed=True,
            session_factory=sf,
        )

    return recovered_ids
