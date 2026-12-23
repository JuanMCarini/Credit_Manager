"""
Module: cobranza_reversion.py
Description: Servicio de reversión atómica de procesos de cobranza (INDIVIDUAL,
             MASIVO_CSV, RECURSO), protección fiscal ARCA unificada, generación de
             snapshot JSON de solo lectura y exportación a Excel (.xlsx).
"""

from __future__ import annotations

import io
import time
from datetime import date, datetime, timezone
from typing import Any, Optional

import pandas as pd
from fastapi import HTTPException
from sqlalchemy import func, or_
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session, joinedload

from src.database.models.auth import Usuario
from src.database.models.creditos.carteras import Cartera, OperacionCartera
from src.database.models.creditos.clientes import Cliente
from src.database.models.creditos.cobranzas import (
    Cobranza,
    EstadoProcesoEnum,
    LiquidacionCuotaCedida,
    Proceso,
    TipoCobranzaEnum,
    TipoProcesoEnum,
)
from src.database.models.creditos.creditos import (
    Credito,
    Cuota,
    DocumentoLegajo,
    TipoCredito,
    Transferencia,
)
from src.database.models.creditos.facturacion import CODIGOS_NOTA_CREDITO, Factura
from src.database.models.creditos.historial import HistorialEstadoCredito
from src.database.models.socios import AnticiposSinAplicar, SocioComercial
from src.services.estado_audit import (
    _to_estado_str,
    registrar_cambio_estado_cliente,
    registrar_cambio_estado_credito,
)

COLLECTION_PROCESO_TIPOS = {
    TipoProcesoEnum.INDIVIDUAL.value,
    TipoProcesoEnum.MASIVO_CSV.value,
    TipoProcesoEnum.RECURSO.value,
}

LIQUIDACIONES_PROCESO_TIPOS = {
    TipoProcesoEnum.LIQUIDACIONES_INDIVIDUALES.value,
    TipoProcesoEnum.LIQUIDACIONES_MASIVAS.value,
}


def _round2(val: Any) -> float:
    return round(float(val or 0.0), 2)


def _format_comprobante(punto_venta: Any, nro_comprobante: Any) -> str:
    return f"{int(punto_venta or 0):04d}-{int(nro_comprobante or 0):08d}"


def validar_y_desvincular_facturas_arca(
    db: Session,
    cobranzas: list[Cobranza],
    dry_run: bool = False,
) -> dict[str, list[dict[str, Any]]]:
    """
    Valida la protección fiscal ARCA sobre un conjunto de cobranzas:
    - Si existe alguna Factura electrónica (no Nota de Crédito) vinculada sin anulación
      total mediante Nota(s) de Crédito, clasifica como bloqueante (y si dry_run=False,
      lanza HTTPException 400).
    - Si todas poseen Nota de Crédito total y dry_run=False:
      backfilla desglose impositivo (si own_sum == 0.0) y datos del receptor (si faltan)
      y desvincula `Factura.cobranza_id = None` SIN eliminar ninguna fila de `facturas`.
    """
    cobranza_ids = [c.id for c in cobranzas if c is not None and c.id is not None]
    if not cobranza_ids:
        return {"bloqueantes": [], "desvinculables": []}

    facturas = (
        db.query(Factura)
        .options(
            joinedload(Factura.cobranza)
            .joinedload(Cobranza.cuota)
            .joinedload(Cuota.credito)
            .joinedload(Credito.cliente)
        )
        .filter(
            Factura.cobranza_id.in_(cobranza_ids),
            Factura.tipo_comprobante.notin_(CODIGOS_NOTA_CREDITO),
        )
        .order_by(Factura.id.asc())
        .all()
    )

    bloqueantes_pairs: list[tuple[Factura, dict[str, Any]]] = []
    desvinculables_pairs: list[tuple[Factura, dict[str, Any]]] = []

    for f in facturas:
        ncs = (
            db.query(Factura)
            .filter(
                Factura.comprobante_asociado_id == f.id,
                Factura.tipo_comprobante.in_(CODIGOS_NOTA_CREDITO),
            )
            .all()
        )
        monto_nc = round(sum(float(nc.importe_total or 0.0) for nc in ncs), 2)
        importe_total = round(float(f.importe_total or 0.0), 2)
        saldo_pendiente = round(max(0.0, importe_total - monto_nc), 2)
        anulada_totalmente = (
            importe_total > 0 and saldo_pendiente <= 0.01
        ) or (importe_total == 0 and len(ncs) > 0)

        comp_fmt = _format_comprobante(f.punto_venta, f.nro_comprobante)
        info = {
            "factura_id": f.id,
            "cobranza_id": f.cobranza_id,
            "punto_venta": int(f.punto_venta or 0),
            "tipo_comprobante": int(f.tipo_comprobante or 0),
            "nro_comprobante": int(f.nro_comprobante or 0),
            "comprobante": comp_fmt,
            "importe_total": importe_total,
            "monto_nc": monto_nc,
            "saldo_pendiente": saldo_pendiente,
            "cae": f.cae,
            "anulada_por_nc": anulada_totalmente,
        }
        if anulada_totalmente:
            desvinculables_pairs.append((f, info))
        else:
            bloqueantes_pairs.append((f, info))

    if not dry_run and bloqueantes_pairs:
        resumen_bloqueo = "; ".join(
            f"{b['comprobante']} (CAE: {b['cae'] or 'N/A'}, pendiente: ${b['saldo_pendiente']:,.2f})"
            for _, b in bloqueantes_pairs
        )
        raise HTTPException(
            status_code=400,
            detail=(
                "No se puede revertir, eliminar ni modificar porque existen comprobantes electrónicos ARCA "
                f"vigentes sin Nota de Crédito total: {resumen_bloqueo}. "
                "Debe emitir la(s) Nota(s) de Crédito correspondiente(s) en Facturación antes de continuar."
            ),
        )

    if not dry_run and not bloqueantes_pairs:
        for f, _ in desvinculables_pairs:
            cob_obj = f.cobranza
            if cob_obj is not None:
                own_sum = (
                    float(f.importe_no_gravado or 0.0)
                    + float(f.importe_exento or 0.0)
                    + float(getattr(f, "neto_gravado_0", 0.0) or 0.0)
                    + float(f.neto_gravado_21 or 0.0)
                    + float(f.neto_gravado_105 or 0.0)
                    + float(f.neto_gravado_27 or 0.0)
                    + float(f.iva_21 or 0.0)
                    + float(f.iva_105 or 0.0)
                    + float(f.iva_27 or 0.0)
                    + float(f.percepcion_iva or 0.0)
                    + float(f.percepcion_iibb or 0.0)
                    + float(f.otros_impuestos or 0.0)
                )
                if own_sum == 0.0:
                    f.importe_no_gravado = round(float(cob_obj.capital or 0.0), 2)
                    f.neto_gravado_21 = round(float(cob_obj.interes or 0.0), 2)
                    f.iva_21 = round(float(cob_obj.iva or 0.0), 2)

                cli = (
                    cob_obj.cuota.credito.cliente
                    if (
                        cob_obj.cuota
                        and cob_obj.cuota.credito
                        and cob_obj.cuota.credito.cliente
                    )
                    else None
                )
                if cli is not None:
                    if not (f.razon_social_receptor or "").strip():
                        f.razon_social_receptor = f"{cli.apellido}, {cli.nombre}"
                    if not (f.cuit_cliente or "").strip():
                        f.cuit_cliente = cli.cuil
                    if not (f.tipo_doc_receptor or "").strip():
                        f.tipo_doc_receptor = "CUIL"
                    if not (f.domicilio_receptor or "").strip() and cli.calle:
                        f.domicilio_receptor = (
                            f"{cli.calle} {cli.calle_nro or ''}, {cli.localidad or ''}".strip(", ")
                        )
                    if not (f.condicion_iva_receptor or "").strip():
                        f.condicion_iva_receptor = "Consumidor Final"

            f.cobranza_id_origen = f.cobranza_id_origen or f.cobranza_id
            f.cobranza_id = None

        db.flush()

        # Resguardo adicional ante cualquier otra fila de Factura que apuntara a cobranza_ids
        db.query(Factura).filter(
            Factura.cobranza_id.in_(cobranza_ids),
            Factura.cobranza_id_origen.is_(None),
        ).update(
            {Factura.cobranza_id_origen: Factura.cobranza_id},
            synchronize_session=False,
        )
        db.query(Factura).filter(Factura.cobranza_id.in_(cobranza_ids)).update(
            {Factura.cobranza_id: None}, synchronize_session=False
        )
        db.flush()

        for c in cobranzas:
            if c is not None:
                db.expire(c, ["factura"])
        for f, _ in desvinculables_pairs:
            db.expire(f, ["cobranza"])

    return {
        "bloqueantes": [b for _, b in bloqueantes_pairs],
        "desvinculables": [d for _, d in desvinculables_pairs],
    }


def _resolve_proceso_descripcion(
    db: Session,
    proceso: Proceso,
    cobranzas: list[Cobranza],
    anticipos_linked: list[tuple[AnticiposSinAplicar, Optional[str]]],
) -> str:
    tipo_str = _to_estado_str(proceso.tipo) or ""
    raw_desc = (proceso.descripcion or "").strip()
    if tipo_str != TipoProcesoEnum.RECURSO.value:
        return raw_desc or "-"

    upper_desc = raw_desc.upper()
    is_legacy_or_empty = (
        not raw_desc
        or raw_desc == "-"
        or upper_desc.startswith("PROVEEDOR_CUIT:")
        or upper_desc.startswith("CARTERA_ID:")
    )
    if not is_legacy_or_empty:
        return raw_desc

    socios_from_cobs = sorted(
        {
            c.cuota.credito.cartera.socio.razon_social
            for c in cobranzas
            if c.cuota
            and c.cuota.credito
            and c.cuota.credito.cartera
            and c.cuota.credito.cartera.socio
            and c.cuota.credito.cartera.socio.razon_social
        }
    )
    if socios_from_cobs:
        return ", ".join(socios_from_cobs)

    socios_from_ant = sorted({rs for _, rs in anticipos_linked if rs})
    if socios_from_ant:
        return ", ".join(socios_from_ant)

    if upper_desc.startswith("PROVEEDOR_CUIT:"):
        cuit_raw = raw_desc.split(":", 1)[1].strip()
        cuit_digits = "".join(filter(str.isdigit, cuit_raw))
        socio = (
            db.query(SocioComercial)
            .filter(or_(SocioComercial.cuit == cuit_raw, SocioComercial.cuit == cuit_digits))
            .first()
        )
        if socio and socio.razon_social:
            return socio.razon_social
    elif upper_desc.startswith("CARTERA_ID:"):
        cartera_raw = raw_desc.split(":", 1)[1].strip()
        if cartera_raw.isdigit():
            cartera = (
                db.query(Cartera)
                .options(joinedload(Cartera.socio))
                .filter(Cartera.id == int(cartera_raw))
                .first()
            )
            if cartera and cartera.socio and cartera.socio.razon_social:
                return cartera.socio.razon_social

    return raw_desc or "-"


def _analyze_batch_for_snapshot(
    db: Session,
    proceso: Proceso,
    current_user: Optional[Usuario] = None,
    motivo: Optional[str] = None,
    fecha_reversion: Optional[datetime] = None,
) -> dict[str, Any]:
    tipo_str = _to_estado_str(proceso.tipo) or ""
    estado_str = _to_estado_str(proceso.estado) or ""

    cobranzas = (
        db.query(Cobranza)
        .options(
            joinedload(Cobranza.cuota)
            .joinedload(Cuota.credito)
            .joinedload(Credito.cliente),
            joinedload(Cobranza.cuota)
            .joinedload(Cuota.credito)
            .joinedload(Credito.cartera)
            .joinedload(Cartera.socio),
            joinedload(Cobranza.liquidaciones),
            joinedload(Cobranza.factura),
        )
        .filter(Cobranza.proceso_id == proceso.id)
        .order_by(Cobranza.id.asc())
        .all()
    )

    cobranza_ids = [c.id for c in cobranzas if c.id is not None]
    has_liq = any(len(c.liquidaciones) > 0 for c in cobranzas)
    if not has_liq and cobranza_ids:
        has_liq = (
            db.query(LiquidacionCuotaCedida.id)
            .filter(LiquidacionCuotaCedida.cobranza_id.in_(cobranza_ids))
            .first()
            is not None
        )

    arca_res = validar_y_desvincular_facturas_arca(db, cobranzas, dry_run=True)
    factura_info_by_cob = {
        item["cobranza_id"]: item
        for item in (arca_res["bloqueantes"] + arca_res["desvinculables"])
        if item.get("cobranza_id") is not None
    }

    # Identificar créditos PENALTY exclusivos de este lote
    candidate_penalty_cids: set[int] = set()
    for c in cobranzas:
        t_cob = _to_estado_str(c.tipo_cobranza)
        if t_cob == TipoCobranzaEnum.PENALTY.value and c.cuota and c.cuota.credito:
            if _to_estado_str(c.cuota.credito.tipo_credito) == TipoCredito.PENALTY.value:
                candidate_penalty_cids.add(c.cuota.credito_id)

    penalty_credit_ids: list[int] = []
    if candidate_penalty_cids:
        other_rows = (
            db.query(Cuota.credito_id)
            .join(Cobranza, Cobranza.cuota_id == Cuota.id)
            .filter(
                Cuota.credito_id.in_(list(candidate_penalty_cids)),
                or_(Cobranza.proceso_id != proceso.id, Cobranza.proceso_id.is_(None)),
            )
            .distinct()
            .all()
        )
        shared_cids = {r[0] for r in other_rows}
        penalty_credit_ids = sorted(candidate_penalty_cids - shared_cids)

    penalty_set = set(penalty_credit_ids)

    affected_cuota_ids: set[int] = set()
    affected_credito_ids: set[int] = set()
    affected_cliente_cuils: set[str] = set()
    penalty_agg: dict[int, dict[str, Any]] = {}

    items: list[dict[str, Any]] = []
    fechas_cobro: list[date] = []
    total_cap = 0.0
    total_int = 0.0
    total_iva = 0.0

    for c in cobranzas:
        cuota = c.cuota
        credito = cuota.credito if cuota else None
        cliente = credito.cliente if credito else None

        cap = _round2(c.capital)
        inte = _round2(c.interes)
        iva = _round2(c.iva)
        tot = _round2(cap + inte + iva)
        total_cap = _round2(total_cap + cap)
        total_int = _round2(total_int + inte)
        total_iva = _round2(total_iva + iva)

        if c.fecha:
            fechas_cobro.append(c.fecha)

        es_penalty = bool(credito and credito.id in penalty_set)
        if cuota:
            if not es_penalty:
                affected_cuota_ids.add(cuota.id)
        if credito:
            if not es_penalty:
                affected_credito_ids.add(credito.id)
            else:
                if credito.id not in penalty_agg:
                    penalty_agg[credito.id] = {
                        "credito_id": credito.id,
                        "id_externo": credito.id_externo,
                        "cliente_cuil": credito.cliente_cuil,
                        "capital": 0.0,
                        "interes": 0.0,
                        "iva": 0.0,
                        "total": 0.0,
                    }
                penalty_agg[credito.id]["capital"] = _round2(penalty_agg[credito.id]["capital"] + cap)
                penalty_agg[credito.id]["interes"] = _round2(penalty_agg[credito.id]["interes"] + inte)
                penalty_agg[credito.id]["iva"] = _round2(penalty_agg[credito.id]["iva"] + iva)
                penalty_agg[credito.id]["total"] = _round2(penalty_agg[credito.id]["total"] + tot)
            if credito.cliente_cuil:
                affected_cliente_cuils.add(credito.cliente_cuil)

        f_info = factura_info_by_cob.get(c.id)
        factura_asoc = (
            {
                "factura_id": f_info["factura_id"],
                "comprobante": f_info["comprobante"],
                "cae": f_info["cae"],
                "anulada_por_nc": f_info["anulada_por_nc"],
            }
            if f_info
            else None
        )

        items.append(
            {
                "cobranza_id": c.id,
                "cuota_id": c.cuota_id,
                "credito_id": credito.id if credito else None,
                "id_externo": credito.id_externo if credito else None,
                "cliente_cuil": credito.cliente_cuil if credito else None,
                "cliente_nombre": f"{cliente.apellido}, {cliente.nombre}" if cliente else None,
                "nro_cuota": int(cuota.nro_cuota) if cuota else None,
                "fecha_vencimiento": cuota.fecha_vencimiento.isoformat() if cuota and cuota.fecha_vencimiento else None,
                "fecha_cobro": c.fecha.isoformat() if c.fecha else None,
                "tipo_cobranza": _to_estado_str(c.tipo_cobranza) or "",
                "capital": cap,
                "interes": inte,
                "iva": iva,
                "total": tot,
                "es_penalty": es_penalty,
                "factura_asociada": factura_asoc,
            }
        )

    total_general = _round2(total_cap + total_int + total_iva)
    fecha_min_date = min(fechas_cobro) if fechas_cobro else None
    fecha_max_date = max(fechas_cobro) if fechas_cobro else None

    # Anticipos vinculados al proceso (RECURSO)
    anticipos_rows = (
        db.query(AnticiposSinAplicar, SocioComercial.razon_social)
        .outerjoin(SocioComercial, AnticiposSinAplicar.socio_id == SocioComercial.id)
        .filter(AnticiposSinAplicar.proceso_id == proceso.id)
        .order_by(AnticiposSinAplicar.id.asc())
        .all()
    )

    anticipos_revertidos = [
        {
            "anticipo_id": ant.id,
            "socio_id": ant.socio_id,
            "socio_razon_social": rs,
            "fecha": ant.fecha.isoformat() if ant.fecha else None,
            "monto": _round2(ant.monto),
        }
        for ant, rs in anticipos_rows
    ]

    warnings: list[str] = []
    if anticipos_rows:
        deltas_por_socio: dict[int, float] = {}
        rs_por_socio: dict[int, str] = {}
        for ant, rs in anticipos_rows:
            deltas_por_socio[ant.socio_id] = _round2(
                deltas_por_socio.get(ant.socio_id, 0.0) + float(ant.monto or 0.0)
            )
            if rs:
                rs_por_socio[ant.socio_id] = rs

        for s_id, delta_a_revertir in deltas_por_socio.items():
            saldo_actual = (
                db.query(func.sum(AnticiposSinAplicar.monto))
                .filter(AnticiposSinAplicar.socio_id == s_id)
                .scalar()
                or 0.0
            )
            saldo_resultante = _round2(float(saldo_actual) - delta_a_revertir)
            if saldo_resultante < -0.005:
                socio_label = rs_por_socio.get(s_id) or f"ID #{s_id}"
                warnings.append(
                    f"Advertencia: revertir el anticipo vinculado (${delta_a_revertir:,.2f}) del socio "
                    f"{socio_label} dejará el saldo de anticipos en negativo (${saldo_resultante:,.2f}) "
                    "porque parte de ese saldo ya fue utilizado en operaciones posteriores."
                )

    is_tracked_zero_recurso = isinstance(proceso.snapshot_json, dict) and bool(
        proceso.snapshot_json.get("recurso_anticipo_tracked")
    )
    if (
        tipo_str == TipoProcesoEnum.RECURSO.value
        and not anticipos_rows
        and not is_tracked_zero_recurso
    ):
        warnings.append(
            "Proceso RECURSO histórico sin vínculo (proceso_id) en anticipos_socios: "
            "el anticipo asociado no pudo revertirse automáticamente y debe verificarse manualmente."
        )

    motivos_bloqueo: list[str] = []
    if has_liq:
        motivos_bloqueo.append(
            "No se puede revertir el proceso porque tiene liquidaciones de cartera asociadas a sus cobranzas."
        )
    for b in arca_res["bloqueantes"]:
        motivos_bloqueo.append(
            f"Comprobante ARCA vigente sin Nota de Crédito total: {b['comprobante']} "
            f"(CAE: {b['cae'] or 'N/A'}, pendiente: ${b['saldo_pendiente']:,.2f})."
        )

    resolved_desc = _resolve_proceso_descripcion(db, proceso, cobranzas, anticipos_rows)

    facturas_desvinculadas = [
        {
            "factura_id": d["factura_id"],
            "cobranza_id_anterior": d["cobranza_id"],
            "punto_venta": d["punto_venta"],
            "tipo_comprobante": d["tipo_comprobante"],
            "nro_comprobante": d["nro_comprobante"],
            "comprobante": d["comprobante"],
            "importe_total": d["importe_total"],
            "cae": d["cae"],
        }
        for d in arca_res["desvinculables"]
    ]

    penalties_eliminados = [penalty_agg[cid] for cid in penalty_credit_ids if cid in penalty_agg]

    auditoria_reversion = None
    if motivo is not None or fecha_reversion is not None or current_user is not None:
        auditoria_reversion = {
            "motivo": motivo,
            "usuario_id": current_user.id if current_user else None,
            "usuario_nombre": (
                (
                    getattr(current_user, "nombre_completo", None)
                    or getattr(current_user, "email", None)
                )
                if current_user
                else None
            ),
            "fecha_reversion": fecha_reversion.isoformat() if fecha_reversion else None,
        }

    snapshot_dict = {
        "version": 1,
        "proceso_id": proceso.id,
        "tipo": tipo_str,
        "descripcion": resolved_desc,
        "fecha_ejecucion": proceso.fecha_ejecucion.isoformat() if proceso.fecha_ejecucion else None,
        "fecha_cobro_min": fecha_min_date.isoformat() if fecha_min_date else None,
        "fecha_cobro_max": fecha_max_date.isoformat() if fecha_max_date else None,
        "totales": {
            "cantidad_cobranzas": len(items),
            "cantidad_cuotas_afectadas": len(affected_cuota_ids),
            "cantidad_creditos_afectados": len(affected_credito_ids),
            "cantidad_clientes_afectados": len(affected_cliente_cuils),
            "cantidad_penalties_eliminados": len(penalties_eliminados),
            "capital": total_cap,
            "interes": total_int,
            "iva": total_iva,
            "total": total_general,
        },
        "items": items,
        "penalties_eliminados": penalties_eliminados,
        "facturas_desvinculadas": facturas_desvinculadas,
        "anticipos_revertidos": anticipos_revertidos,
        "warnings": warnings,
        "auditoria_reversion": auditoria_reversion,
    }

    puede_revertir = (
        estado_str == EstadoProcesoEnum.COMPLETADO.value and len(motivos_bloqueo) == 0
    )

    return {
        "snapshot": snapshot_dict,
        "puede_revertir": puede_revertir,
        "motivos_bloqueo": motivos_bloqueo,
        "has_liq": has_liq,
        "arca_res": arca_res,
        "cobranzas": cobranzas,
        "penalty_credit_ids": penalty_credit_ids,
        "affected_cuota_ids": sorted(affected_cuota_ids),
        "affected_credito_ids": sorted(affected_credito_ids),
        "affected_cliente_cuils": sorted(affected_cliente_cuils),
        "anticipos_linked_ids": [ant.id for ant, _ in anticipos_rows],
        "fecha_min_date": fecha_min_date,
        "fecha_max_date": fecha_max_date,
    }


def revertir_proceso_cobranza(
    db: Session,
    proceso_id: int,
    motivo: str,
    current_user: Usuario,
) -> dict[str, Any]:
    """
    Ejecuta la reversión atómica de un proceso de cobranza COMPLETADO
    (INDIVIDUAL, MASIVO_CSV o RECURSO), conservando la cabecera con auditoría
    y snapshot JSON en `procesos`, eliminando físicamente las cobranzas y
    créditos PENALTY del lote, desvinculando facturas ARCA anuladas por NC,
    revirtiendo anticipos vinculados y recalculando cuotas, créditos y clientes.
    """
    motivo_clean = (motivo or "").strip()
    if not motivo_clean:
        raise HTTPException(
            status_code=400,
            detail="El motivo de reversión es obligatorio y no puede estar vacío.",
        )
    if len(motivo_clean) > 500:
        raise HTTPException(
            status_code=400,
            detail="El motivo de reversión no puede superar los 500 caracteres.",
        )

    # 1. Row-level lock on Proceso (PostgreSQL) or serialized read (SQLite)
    proceso_query = db.query(Proceso).filter(Proceso.id == proceso_id)
    if db.bind is not None and db.bind.dialect.name == "postgresql":
        proceso_query = proceso_query.with_for_update()
    proceso = proceso_query.first()

    if not proceso:
        raise HTTPException(status_code=404, detail="Proceso no encontrado")

    tipo_str = _to_estado_str(proceso.tipo) or ""
    if tipo_str not in COLLECTION_PROCESO_TIPOS:
        raise HTTPException(
            status_code=400,
            detail=(
                f"El proceso #{proceso_id} es de tipo '{tipo_str}' y no puede revertirse "
                "mediante reversión de cobranzas."
            ),
        )

    estado_str = _to_estado_str(proceso.estado) or ""
    if estado_str == EstadoProcesoEnum.REVERTIDO.value:
        raise HTTPException(status_code=400, detail="El proceso ya fue revertido.")
    if estado_str != EstadoProcesoEnum.COMPLETADO.value:
        raise HTTPException(
            status_code=400,
            detail=f"Solo pueden revertirse procesos en estado COMPLETADO (estado actual: {estado_str}).",
        )

    fecha_reversion = datetime.now(timezone.utc)

    # 2 & 3. Analizar lote, validar bloqueos y construir snapshot completo antes de mutar
    analysis = _analyze_batch_for_snapshot(
        db=db,
        proceso=proceso,
        current_user=current_user,
        motivo=motivo_clean,
        fecha_reversion=fecha_reversion,
    )

    if analysis["has_liq"]:
        raise HTTPException(
            status_code=400,
            detail="No se puede revertir el proceso porque tiene liquidaciones de cartera asociadas a sus cobranzas.",
        )

    if analysis["arca_res"]["bloqueantes"]:
        resumen_bloqueo = "; ".join(
            f"{b['comprobante']} (CAE: {b['cae'] or 'N/A'}, pendiente: ${b['saldo_pendiente']:,.2f})"
            for b in analysis["arca_res"]["bloqueantes"]
        )
        raise HTTPException(
            status_code=400,
            detail=(
                "No se puede revertir el proceso porque existen comprobantes electrónicos ARCA "
                f"vigentes sin Nota de Crédito total: {resumen_bloqueo}. "
                "Debe emitir las Notas de Crédito correspondientes en Facturación antes de continuar."
            ),
        )

    snapshot = analysis["snapshot"]
    cobranzas = analysis["cobranzas"]
    penalty_credit_ids = analysis["penalty_credit_ids"]
    affected_cuota_ids = analysis["affected_cuota_ids"]
    affected_credito_ids = analysis["affected_credito_ids"]
    affected_cliente_cuils = analysis["affected_cliente_cuils"]
    anticipos_linked_ids = analysis["anticipos_linked_ids"]

    # 4. Transacción atómica
    try:
        # 4.0 Claim atómico condicional antes de cualquier mutación del lote
        claimed = 0
        for attempt in range(10):
            try:
                claimed = (
                    db.query(Proceso)
                    .filter(
                        Proceso.id == proceso_id,
                        Proceso.estado == EstadoProcesoEnum.COMPLETADO.value,
                    )
                    .update(
                        {Proceso.estado: EstadoProcesoEnum.REVERTIDO.value},
                        synchronize_session=False,
                    )
                )
                break
            except OperationalError:
                db.rollback()
                if attempt == 9:
                    raise
                time.sleep(0.05 * (attempt + 1))

        if claimed != 1:
            db.rollback()
            raise HTTPException(status_code=400, detail="El proceso ya fue revertido.")

        # 4.1 Desvincular facturas ARCA anuladas por NC (con backfill si aplica)
        validar_y_desvincular_facturas_arca(db, cobranzas, dry_run=False)

        # 4.2 Eliminar físicamente las cobranzas del lote
        cobranzas_eliminadas = (
            db.query(Cobranza)
            .filter(Cobranza.proceso_id == proceso_id)
            .delete(synchronize_session=False)
        )

        # 4.3 Eliminar físicamente créditos PENALTY exclusivos del lote en orden de FK
        if penalty_credit_ids:
            pen_cuota_ids = [
                r[0]
                for r in db.query(Cuota.id)
                .filter(Cuota.credito_id.in_(penalty_credit_ids))
                .all()
            ]
            if pen_cuota_ids:
                db.query(OperacionCartera).filter(
                    OperacionCartera.cuota_id.in_(pen_cuota_ids)
                ).delete(synchronize_session=False)
            db.query(DocumentoLegajo).filter(
                DocumentoLegajo.credito_id.in_(penalty_credit_ids)
            ).delete(synchronize_session=False)
            db.query(Transferencia).filter(
                Transferencia.credito_id.in_(penalty_credit_ids)
            ).delete(synchronize_session=False)
            db.query(Cuota).filter(
                Cuota.credito_id.in_(penalty_credit_ids)
            ).delete(synchronize_session=False)
            db.query(HistorialEstadoCredito).filter(
                HistorialEstadoCredito.credito_id.in_(penalty_credit_ids)
            ).delete(synchronize_session=False)
            db.query(Credito).filter(
                Credito.id.in_(penalty_credit_ids)
            ).delete(synchronize_session=False)

        # 4.4 Eliminar físicamente anticipos vinculados al proceso (RECURSO)
        anticipos_revertidos_count = 0
        if anticipos_linked_ids:
            anticipos_revertidos_count = (
                db.query(AnticiposSinAplicar)
                .filter(AnticiposSinAplicar.id.in_(anticipos_linked_ids))
                .delete(synchronize_session=False)
            )

        db.flush()
        db.expire_all()

        # 4.5 Recalcular cuotas afectadas
        hoy = date.today()
        if affected_cuota_ids:
            cuotas_db = (
                db.query(Cuota)
                .options(joinedload(Cuota.cobranzas), joinedload(Cuota.credito))
                .filter(Cuota.id.in_(affected_cuota_ids))
                .all()
            )
            for cuota in cuotas_db:
                cuota.actualizar_estado(hoy)
            db.flush()

        # 4.6 Recalcular créditos afectados (preservando estados manuales y registrando auditoría)
        motivo_auditoria = f"Reversión de Proceso #{proceso_id}: {motivo_clean}"[:255]
        usuario_id = current_user.id if current_user else None
        if affected_credito_ids:
            creditos_db = (
                db.query(Credito)
                .options(joinedload(Credito.cuotas))
                .filter(Credito.id.in_(affected_credito_ids))
                .all()
            )
            for credito in creditos_db:
                prev_estado = credito.estado
                prev_estado_str = _to_estado_str(prev_estado)
                nuevo_estado = credito.actualizar_estado()
                if _to_estado_str(nuevo_estado) != prev_estado_str:
                    credito.estado = prev_estado
                    registrar_cambio_estado_credito(
                        db=db,
                        credito=credito,
                        nuevo_estado=nuevo_estado,
                        usuario_id=usuario_id,
                        origen="REVERSION_PROCESO",
                        motivo=motivo_auditoria,
                    )
            db.flush()

        # 4.7 Recalcular clientes afectados (registrando auditoría si cambia estado)
        if affected_cliente_cuils:
            clientes_db = (
                db.query(Cliente)
                .options(joinedload(Cliente.creditos))
                .filter(Cliente.cuil.in_(affected_cliente_cuils))
                .all()
            )
            for cliente in clientes_db:
                prev_cli_estado = cliente.estado
                prev_cli_str = _to_estado_str(prev_cli_estado)
                nuevo_cli_estado = cliente.actualizar_estado()
                if _to_estado_str(nuevo_cli_estado) != prev_cli_str:
                    cliente.estado = prev_cli_estado
                    registrar_cambio_estado_cliente(
                        db=db,
                        cliente=cliente,
                        nuevo_estado=nuevo_cli_estado,
                        usuario_id=usuario_id,
                        origen="REVERSION_PROCESO",
                        motivo=motivo_auditoria,
                    )

        # 4.8 Actualizar cabecera de Proceso a REVERTIDO con totales, auditoría y snapshot
        proceso = db.query(Proceso).filter(Proceso.id == proceso_id).first()
        proceso.estado = EstadoProcesoEnum.REVERTIDO.value
        proceso.total_capital = snapshot["totales"]["capital"]
        proceso.total_interes = snapshot["totales"]["interes"]
        proceso.total_iva = snapshot["totales"]["iva"]
        proceso.total_general = snapshot["totales"]["total"]
        proceso.fecha_cobro_min = analysis["fecha_min_date"]
        proceso.fecha_cobro_max = analysis["fecha_max_date"]
        proceso.motivo_reversion = motivo_clean
        proceso.usuario_reversion_id = usuario_id
        proceso.fecha_reversion = fecha_reversion
        proceso.snapshot_json = snapshot

        db.commit()

        return {
            "status": "success",
            "message": f"Proceso #{proceso_id} revertido exitosamente.",
            "proceso_id": proceso_id,
            "estado": EstadoProcesoEnum.REVERTIDO.value,
            "cobranzas_eliminadas": int(cobranzas_eliminadas or 0),
            "penalties_eliminados": len(penalty_credit_ids),
            "facturas_desvinculadas": len(snapshot["facturas_desvinculadas"]),
            "anticipos_revertidos": int(anticipos_revertidos_count or 0),
            "warnings": snapshot["warnings"],
            "snapshot": snapshot,
        }
    except HTTPException:
        db.rollback()
        raise
    except Exception as exc:
        db.rollback()
        raise HTTPException(
            status_code=500,
            detail=f"Error al revertir el proceso #{proceso_id}: {str(exc)}",
        )


def obtener_detalle_proceso(db: Session, proceso_id: int) -> dict[str, Any]:
    """
    Retorna el detalle de solo lectura y previsualización de validaciones para un
    proceso de cobranzas (COMPLETADO, REVERTIDO, PENDIENTE o FALLIDO).
    Rechaza procesos LIQUIDACIONES_* o en estado PROCESANDO con HTTP 400.
    """
    proceso = (
        db.query(Proceso)
        .options(joinedload(Proceso.usuario_reversion))
        .filter(Proceso.id == proceso_id)
        .first()
    )
    if not proceso:
        raise HTTPException(status_code=404, detail="Proceso no encontrado")

    tipo_str = _to_estado_str(proceso.tipo) or ""
    estado_str = _to_estado_str(proceso.estado) or ""

    if tipo_str in LIQUIDACIONES_PROCESO_TIPOS:
        raise HTTPException(
            status_code=400,
            detail="Los procesos de liquidaciones de cartera no utilizan el detalle de cobranzas.",
        )

    if estado_str == EstadoProcesoEnum.PROCESANDO.value:
        raise HTTPException(
            status_code=400,
            detail="El proceso está en ejecución (PROCESANDO) y no puede consultarse ni revertirse aún.",
        )

    if estado_str == EstadoProcesoEnum.REVERTIDO.value:
        if isinstance(proceso.snapshot_json, dict) and "items" in proceso.snapshot_json:
            snapshot = proceso.snapshot_json
        else:
            cap = _round2(proceso.total_capital)
            inte = _round2(proceso.total_interes)
            iva = _round2(proceso.total_iva)
            tot = (
                _round2(proceso.total_general)
                if proceso.total_general is not None
                else _round2(cap + inte + iva)
            )
            f_min_str = proceso.fecha_cobro_min.isoformat() if proceso.fecha_cobro_min else None
            f_max_str = proceso.fecha_cobro_max.isoformat() if proceso.fecha_cobro_max else None
            usuario_nombre = (
                (
                    getattr(proceso.usuario_reversion, "nombre_completo", None)
                    or getattr(proceso.usuario_reversion, "email", None)
                )
                if proceso.usuario_reversion
                else None
            )
            fecha_rev_iso = (
                proceso.fecha_reversion.isoformat() if proceso.fecha_reversion else None
            )
            auditoria = (
                {
                    "motivo": proceso.motivo_reversion,
                    "usuario_id": proceso.usuario_reversion_id,
                    "usuario_nombre": usuario_nombre,
                    "fecha_reversion": fecha_rev_iso,
                }
                if (
                    proceso.motivo_reversion
                    or proceso.usuario_reversion_id
                    or proceso.fecha_reversion
                )
                else None
            )
            snapshot = {
                "version": 1,
                "proceso_id": proceso.id,
                "tipo": tipo_str,
                "descripcion": proceso.descripcion or "-",
                "fecha_ejecucion": (
                    proceso.fecha_ejecucion.isoformat() if proceso.fecha_ejecucion else None
                ),
                "fecha_cobro_min": f_min_str,
                "fecha_cobro_max": f_max_str,
                "totales": {
                    "cantidad_cobranzas": 0,
                    "cantidad_cuotas_afectadas": 0,
                    "cantidad_creditos_afectados": 0,
                    "cantidad_clientes_afectados": 0,
                    "cantidad_penalties_eliminados": 0,
                    "capital": cap,
                    "interes": inte,
                    "iva": iva,
                    "total": tot,
                },
                "items": [],
                "penalties_eliminados": [],
                "facturas_desvinculadas": [],
                "anticipos_revertidos": [],
                "warnings": ["Proceso revertido históricamente sin snapshot detallado."],
                "auditoria_reversion": auditoria,
            }

        return {
            "proceso_id": proceso.id,
            "tipo": tipo_str,
            "estado": estado_str,
            "descripcion": snapshot.get("descripcion") or proceso.descripcion or "-",
            "fecha_ejecucion": snapshot.get("fecha_ejecucion"),
            "puede_revertir": False,
            "motivos_bloqueo": ["El proceso ya se encuentra en estado REVERTIDO."],
            "warnings": list(snapshot.get("warnings") or []),
            "snapshot": snapshot,
        }

    analysis = _analyze_batch_for_snapshot(db=db, proceso=proceso)
    motivos_bloqueo = list(analysis["motivos_bloqueo"])
    puede_revertir = bool(analysis["puede_revertir"])
    if estado_str != EstadoProcesoEnum.COMPLETADO.value:
        puede_revertir = False
        motivos_bloqueo.insert(
            0,
            f"Solo pueden revertirse procesos en estado COMPLETADO (estado actual: {estado_str}).",
        )

    return {
        "proceso_id": proceso.id,
        "tipo": tipo_str,
        "estado": estado_str,
        "descripcion": analysis["snapshot"]["descripcion"],
        "fecha_ejecucion": analysis["snapshot"]["fecha_ejecucion"],
        "puede_revertir": puede_revertir,
        "motivos_bloqueo": motivos_bloqueo,
        "warnings": list(analysis["snapshot"]["warnings"]),
        "snapshot": analysis["snapshot"],
    }


def exportar_proceso_snapshot_excel(db: Session, proceso_id: int) -> bytes:
    """
    Genera un libro Excel (.xlsx) en memoria con dos hojas:
    - 'Resumen y Auditoría'
    - 'Detalle del Lote'
    """
    detalle = obtener_detalle_proceso(db=db, proceso_id=proceso_id)
    snapshot = detalle["snapshot"]
    totales = snapshot.get("totales") or {}
    auditoria = snapshot.get("auditoria_reversion") or {}
    warnings_list = snapshot.get("warnings") or []

    resumen_rows = [
        {"Campo": "Proceso ID", "Valor": detalle["proceso_id"]},
        {"Campo": "Tipo", "Valor": detalle["tipo"]},
        {"Campo": "Estado", "Valor": detalle["estado"]},
        {"Campo": "Descripción", "Valor": detalle["descripcion"]},
        {"Campo": "Fecha Ejecución", "Valor": snapshot.get("fecha_ejecucion") or "-"},
        {"Campo": "Fecha Cobro Mínima", "Valor": snapshot.get("fecha_cobro_min") or "-"},
        {"Campo": "Fecha Cobro Máxima", "Valor": snapshot.get("fecha_cobro_max") or "-"},
        {"Campo": "Cantidad Cobranzas", "Valor": totales.get("cantidad_cobranzas", 0)},
        {"Campo": "Cuotas Afectadas", "Valor": totales.get("cantidad_cuotas_afectadas", 0)},
        {"Campo": "Créditos Afectados", "Valor": totales.get("cantidad_creditos_afectados", 0)},
        {"Campo": "Clientes Afectados", "Valor": totales.get("cantidad_clientes_afectados", 0)},
        {"Campo": "Penalties Eliminados", "Valor": totales.get("cantidad_penalties_eliminados", 0)},
        {"Campo": "Capital", "Valor": float(totales.get("capital", 0.0) or 0.0)},
        {"Campo": "Interés", "Valor": float(totales.get("interes", 0.0) or 0.0)},
        {"Campo": "IVA", "Valor": float(totales.get("iva", 0.0) or 0.0)},
        {"Campo": "Total", "Valor": float(totales.get("total", 0.0) or 0.0)},
        {"Campo": "Motivo Reversión", "Valor": auditoria.get("motivo") or "-"},
        {"Campo": "Usuario Reversión", "Valor": auditoria.get("usuario_nombre") or "-"},
        {"Campo": "Fecha Reversión", "Valor": auditoria.get("fecha_reversion") or "-"},
        {
            "Campo": "Advertencias",
            "Valor": " | ".join(warnings_list) if warnings_list else "-",
        },
    ]
    df_resumen = pd.DataFrame(resumen_rows)

    detalle_cols = [
        "Cobranza ID",
        "Cuota ID",
        "Crédito ID",
        "ID Externo",
        "Cliente CUIL",
        "Cliente Nombre",
        "Nro. Cuota",
        "Fecha Vencimiento",
        "Fecha Cobro",
        "Tipo Cobranza",
        "Capital",
        "Interés",
        "IVA",
        "Total",
        "Es Penalty",
        "Factura ARCA",
        "CAE Factura",
        "Anulada por NC",
    ]

    detalle_rows = []
    for item in snapshot.get("items") or []:
        fac = item.get("factura_asociada") or {}
        detalle_rows.append(
            {
                "Cobranza ID": item.get("cobranza_id"),
                "Cuota ID": item.get("cuota_id"),
                "Crédito ID": item.get("credito_id"),
                "ID Externo": item.get("id_externo") or "-",
                "Cliente CUIL": item.get("cliente_cuil") or "-",
                "Cliente Nombre": item.get("cliente_nombre") or "-",
                "Nro. Cuota": item.get("nro_cuota"),
                "Fecha Vencimiento": item.get("fecha_vencimiento") or "-",
                "Fecha Cobro": item.get("fecha_cobro") or "-",
                "Tipo Cobranza": item.get("tipo_cobranza") or "-",
                "Capital": float(item.get("capital", 0.0) or 0.0),
                "Interés": float(item.get("interes", 0.0) or 0.0),
                "IVA": float(item.get("iva", 0.0) or 0.0),
                "Total": float(item.get("total", 0.0) or 0.0),
                "Es Penalty": "Sí" if item.get("es_penalty") else "No",
                "Factura ARCA": fac.get("comprobante") or "-",
                "CAE Factura": fac.get("cae") or "-",
                "Anulada por NC": (
                    "Sí" if fac.get("anulada_por_nc") else "No"
                )
                if fac
                else "-",
            }
        )

    df_detalle = (
        pd.DataFrame(detalle_rows, columns=detalle_cols)
        if detalle_rows
        else pd.DataFrame(columns=detalle_cols)
    )

    output = io.BytesIO()
    with pd.ExcelWriter(output, engine="openpyxl") as writer:
        df_resumen.to_excel(writer, index=False, sheet_name="Resumen y Auditoría")
        df_detalle.to_excel(writer, index=False, sheet_name="Detalle del Lote")

    output.seek(0)
    return output.getvalue()
