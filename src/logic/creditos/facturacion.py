from datetime import date
import logging
from typing import Any
from sqlalchemy.orm import Session, joinedload
from src.database.models.creditos.cobranzas import Cobranza
from src.database.models.creditos.creditos import Credito, Cuota
from src.database.models.creditos.facturacion import CODIGOS_NOTA_CREDITO, Factura
from src.services.arca_service import (
    ArcaService,
    ArcaServiceError,
    _clean_cuit,
    registrar_cae_contingencia,
)

logger = logging.getLogger(__name__)

STRUCTURAL_ARCA_CODES = {"600", "601", "602", "11002", "10004", "10005", "10049", "10152", "CLASE_E_NO_SOPORTADA"}
STRUCTURAL_ARCA_MSG_PATTERNS = (
    "faltan los archivos de certificado",
    "no coincide matemáticamente con la clave privada",
    "certificado almacenado",
    "error soap wsaa",
    "error de red al conectar",
    "solo puede emitir comprobantes clase c",
    "10049",
    "10152",
)


def _es_error_estructural_arca(exc: Exception) -> bool:
    """
    Determina si un fallo al emitir en ARCA es global/estructural (red caída,
    autenticación WSAA/certificado inválido, punto de venta no habilitado o fecha
    del lote rechazada) en cuyo caso no tiene sentido reintentar el resto del lote.
    """
    if isinstance(exc, ArcaServiceError):
        if exc.status_http == 502:
            return True
        if str(exc.code or "").strip() in STRUCTURAL_ARCA_CODES:
            return True

    msg_lower = str(exc).lower()
    return any(pattern in msg_lower for pattern in STRUCTURAL_ARCA_MSG_PATTERNS)


def extract_cobranza_billing_snapshot(cobranza: Cobranza) -> dict[str, Any]:
    """
    Extrae un snapshot plano (sin referencias ORM) con los datos fiscales del
    receptor y los importes de una cobranza, seguro para usar fuera de la sesión DB.
    """
    cuit_cliente = None
    razon_social_receptor = "Consumidor Final"
    domicilio_receptor = None
    provincia_id = None

    if cobranza.cuota and cobranza.cuota.credito and cobranza.cuota.credito.cliente:
        cli = cobranza.cuota.credito.cliente
        cuit_cliente = cli.cuil or cli.documento
        razon_social_receptor = f"{cli.apellido}, {cli.nombre}"
        provincia_id = cli.id_provincia
        if cli.calle:
            domicilio_receptor = (
                f"{cli.calle} {cli.calle_nro or ''}, {cli.localidad or ''}".strip(", ")
            )

    clean_doc = _clean_cuit(cuit_cliente)
    if len(clean_doc) == 11:
        tipo_doc_rec = "CUIL"
    elif len(clean_doc) >= 7:
        tipo_doc_rec = "DNI"
    else:
        tipo_doc_rec = "CF"

    return {
        "cobranza_id": cobranza.id,
        "cuit_cliente": cuit_cliente,
        "clean_doc": clean_doc,
        "tipo_doc_rec": tipo_doc_rec,
        "razon_social_receptor": razon_social_receptor,
        "domicilio_receptor": domicilio_receptor,
        "provincia_id": provincia_id,
        "capital_val": round(float(cobranza.capital or 0.0), 2),
        "interes_val": round(float(cobranza.interes or 0.0), 2),
        "iva_val": round(float(cobranza.iva or 0.0), 2),
        "total_val": round(float(cobranza.importe_total or 0.0), 2),
    }


def build_cae_contingencia_extra_data(
    snapshot: dict[str, Any],
    arca_service: ArcaService,
    fecha_emision: date | None = None,
) -> dict[str, Any]:
    return {
        "origen": "COBRANZA",
        "cobranza_id": snapshot["cobranza_id"],
        "cobranza_id_origen": snapshot["cobranza_id"],
        "concepto_arca": 2,
        "fecha_vencimiento_pago": max(fecha_emision or date.today(), date.today()),
        "tipo_doc_receptor": snapshot["tipo_doc_rec"],
        "razon_social_receptor": snapshot["razon_social_receptor"],
        "domicilio_receptor": snapshot["domicilio_receptor"],
        "condicion_iva_receptor": "Consumidor Final",
        "condicion_iva_receptor_id": 5,
        "provincia_id": snapshot["provincia_id"],
        "importe_no_gravado": snapshot["capital_val"],
        "neto_gravado_21": snapshot["interes_val"],
        "iva_21": snapshot["iva_val"],
        "estado_arca": "MOCK"
        if arca_service.use_mock
        else f"AUTORIZADA_{arca_service.environment.upper()}",
    }


def emitir_cobranza_en_arca(
    arca_service: ArcaService,
    snapshot: dict[str, Any],
    pv_eff: int,
    tipo_eff: int,
    fecha_emision: date | None = None,
    *,
    db: Session | None = None,
    ultimo_nro: int | None = None,
) -> dict[str, Any]:
    """
    Ejecuta `ArcaService.emitir_factura` para una cobranza a partir de su snapshot.
    Cuando se invoca desde el runner en segundo plano (`db=None`), no retiene
    ninguna sesión ni transacción abierta durante la llamada a ARCA.
    """
    return arca_service.emitir_factura(
        punto_venta=pv_eff,
        tipo_comprobante=tipo_eff,
        importe_total=snapshot["total_val"],
        cuit_cliente=snapshot["clean_doc"] or None,
        fecha_emision=fecha_emision,
        ultimo_nro=ultimo_nro,
        db=db,
        concepto_arca=2,
        tipo_doc_receptor=snapshot["tipo_doc_rec"],
        condicion_iva_receptor="Consumidor Final",
        condicion_iva_receptor_id=5,
        importe_no_gravado=snapshot["capital_val"],
        importe_exento=0.0,
        neto_gravado_21=snapshot["interes_val"],
        iva_21=snapshot["iva_val"],
        fecha_vencimiento_pago=max(fecha_emision or date.today(), date.today()),
    )


def facturar_cobranza_unica(
    db: Session,
    cobranza_id_or_data: Cobranza | int | dict[str, Any],
    arca_service: ArcaService,
    pv_eff: int,
    tipo_eff: int,
    fecha_emision: date | None = None,
    auto_commit: bool = True,
    arca_result: dict[str, Any] | None = None,
    snapshot: dict[str, Any] | None = None,
) -> tuple[Factura, dict[str, Any]]:
    """
    Emite (si `arca_result` no fue pre-obtenido) y persiste una `Factura` para una
    única `Cobranza`, marcando `cobranza.facturada = True`.
    Con `auto_commit=False` realiza `db.flush()` para integrarse en una transacción
    atómica controlada por el caller (ej. `ejecutar_lote_facturacion`).
    """
    if isinstance(cobranza_id_or_data, Cobranza):
        cobranza = cobranza_id_or_data
    elif isinstance(cobranza_id_or_data, dict):
        cob_id = int(cobranza_id_or_data["cobranza_id"])
        cobranza = db.query(Cobranza).filter(Cobranza.id == cob_id).first()
        if snapshot is None:
            snapshot = cobranza_id_or_data
    else:
        cobranza = db.query(Cobranza).filter(Cobranza.id == int(cobranza_id_or_data)).first()

    if cobranza is None:
        raise ValueError("Cobranza no encontrada para facturar.")

    snap = snapshot if snapshot is not None else extract_cobranza_billing_snapshot(cobranza)
    res = arca_result
    if res is None:
        res = emitir_cobranza_en_arca(
            arca_service,
            snap,
            pv_eff,
            tipo_eff,
            fecha_emision,
            db=db,
        )

    estado_arca_val = (
        "MOCK"
        if arca_service.use_mock
        else f"AUTORIZADA_{arca_service.environment.upper()}"
    )
    nueva_factura = Factura(
        cobranza_id=cobranza.id,
        cobranza_id_origen=cobranza.id,
        origen="COBRANZA",
        punto_venta=res["punto_venta"],
        tipo_comprobante=res["tipo_comprobante"],
        nro_comprobante=res["nro_comprobante"],
        fecha_emision=res["fecha_emision"],
        concepto_arca=2,
        tipo_doc_receptor=snap["tipo_doc_rec"],
        cuit_cliente=res["cuit_cliente"],
        razon_social_receptor=snap["razon_social_receptor"],
        domicilio_receptor=snap["domicilio_receptor"],
        condicion_iva_receptor="Consumidor Final",
        condicion_iva_receptor_id=5,
        provincia_id=snap["provincia_id"],
        importe_no_gravado=snap["capital_val"],
        importe_exento=0.0,
        neto_gravado_0=0.0,
        neto_gravado_21=snap["interes_val"],
        neto_gravado_105=0.0,
        neto_gravado_27=0.0,
        iva_21=snap["iva_val"],
        iva_105=0.0,
        iva_27=0.0,
        percepcion_iva=0.0,
        percepcion_iibb=0.0,
        otros_impuestos=0.0,
        importe_total=res["importe_total"],
        cae=res["cae"],
        vencimiento_cae=res["vencimiento_cae"],
        estado_arca=estado_arca_val,
    )

    try:
        db.add(nueva_factura)
        cobranza.facturada = True
        if auto_commit:
            db.commit()
            db.refresh(nueva_factura)
        else:
            db.flush()
    except Exception as db_exc:
        if auto_commit:
            db.rollback()
            if isinstance(res, dict) and res.get("cae"):
                registrar_cae_contingencia(
                    res,
                    str(db_exc),
                    extra_data=build_cae_contingencia_extra_data(snap, arca_service, fecha_emision),
                )
                logger.critical(
                    f"[ARCA CRITICAL] CAE {res.get('cae')} otorgado para cobranza {snap['cobranza_id']} "
                    f"pero falló commit en BD: {db_exc}"
                )
        raise

    emitida_info = {
        "factura_id": nueva_factura.id,
        "cobranza_id": cobranza.id,
        "comprobante": f"{nueva_factura.punto_venta:04d}-{nueva_factura.nro_comprobante:08d}",
        "cae": nueva_factura.cae,
        "importe_total": float(nueva_factura.importe_total),
    }
    return nueva_factura, emitida_info


def procesar_facturacion_pendiente(
    db: Session,
    cobranza_ids: list[int] | None = None,
    fecha_emision: date | None = None,
    punto_venta: int | None = None,
    tipo_comprobante: int | None = None,
    retornar_detalle: bool = False,
) -> int | dict[str, Any]:
    """
    Busca todas las cobranzas que tienen facturada=False y emite la
    factura correspondiente en ARCA respetando el entorno configurado (mock,
    homologacion o produccion).
    Realiza commit individual por cada comprobante autorizado en ARCA para
    evitar perder CAEs otorgados si un ítem posterior del lote falla.
    """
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

    query = db.query(Cobranza).filter(Cobranza.facturada == False)
    if cobranza_ids is not None:
        if not cobranza_ids:
            if retornar_detalle:
                return {
                    "procesadas": 0,
                    "emitidas": [],
                    "errores": [],
                    "lote_abortado": False,
                    "motivo_aborto": None,
                    "environment": arca_service.environment,
                    "punto_venta": pv_eff,
                    "tipo_comprobante": tipo_eff,
                }
            return 0
        query = query.filter(Cobranza.id.in_(cobranza_ids))

    cobranzas_pendientes = query.all()

    if not cobranzas_pendientes:
        logger.info("No hay cobranzas pendientes de facturar.")
        if retornar_detalle:
            return {
                "procesadas": 0,
                "emitidas": [],
                "errores": [],
                "lote_abortado": False,
                "motivo_aborto": None,
                "environment": arca_service.environment,
                "punto_venta": pv_eff,
                "tipo_comprobante": tipo_eff,
            }
        return 0

    facturadas = 0
    emitidas_list: list[dict[str, Any]] = []
    errores_list: list[dict[str, Any]] = []
    lote_abortado = False
    motivo_aborto: str | None = None

    for cobranza in cobranzas_pendientes:
        cob_id = cobranza.id
        try:
            _, emitida_info = facturar_cobranza_unica(
                db=db,
                cobranza_id_or_data=cobranza,
                arca_service=arca_service,
                pv_eff=pv_eff,
                tipo_eff=tipo_eff,
                fecha_emision=fecha_emision,
                auto_commit=True,
            )
            facturadas += 1
            emitidas_list.append(emitida_info)

        except Exception as e:
            db.rollback()
            err_msg = str(e)
            logger.error(f"Error facturando cobranza {cob_id}: {err_msg}")
            errores_list.append(
                {
                    "cobranza_id": cob_id,
                    "error": err_msg,
                }
            )
            if _es_error_estructural_arca(e):
                lote_abortado = True
                motivo_aborto = err_msg
                logger.warning(
                    f"Lote de facturación detenido automáticamente tras fallo estructural en cobranza {cob_id}: {err_msg}"
                )
                break
            continue

    logger.info(
        f"Se facturaron exitosamente {facturadas} cobranzas (errores: {len(errores_list)}, abortado: {lote_abortado})."
    )

    if retornar_detalle:
        return {
            "procesadas": facturadas,
            "emitidas": emitidas_list,
            "errores": errores_list,
            "lote_abortado": lote_abortado,
            "motivo_aborto": motivo_aborto,
            "environment": arca_service.environment,
            "punto_venta": pv_eff,
            "tipo_comprobante": tipo_eff,
        }

    return facturadas


def extract_factura_breakdown(
    f: Factura,
    cobranza_origen: Cobranza | None = None,
) -> dict[str, float]:
    """
    Obtiene el desglose impositivo de una Factura.
    Si es una factura histórica de cobranza sin desglose propio cargado en las nuevas
    columnas, toma capital/interés/iva de la Cobranza vinculada o de `cobranza_origen`.
    """
    no_gravado = float(f.importe_no_gravado or 0.0)
    exento = float(f.importe_exento or 0.0)
    neto_0 = float(getattr(f, "neto_gravado_0", 0.0) or 0.0)
    neto_21 = float(f.neto_gravado_21 or 0.0)
    neto_105 = float(f.neto_gravado_105 or 0.0)
    neto_27 = float(f.neto_gravado_27 or 0.0)
    iva_21 = float(f.iva_21 or 0.0)
    iva_105 = float(f.iva_105 or 0.0)
    iva_27 = float(f.iva_27 or 0.0)
    perc_iva = float(f.percepcion_iva or 0.0)
    perc_iibb = float(f.percepcion_iibb or 0.0)
    otros_imp = float(f.otros_impuestos or 0.0)

    own_sum = (
        no_gravado + exento + neto_0 + neto_21 + neto_105 + neto_27
        + iva_21 + iva_105 + iva_27 + perc_iva + perc_iibb + otros_imp
    )
    cob_ref = f.cobranza if f.cobranza is not None else cobranza_origen
    if own_sum == 0.0 and cob_ref is not None:
        no_gravado = float(cob_ref.capital or 0.0)
        neto_21 = float(cob_ref.interes or 0.0)
        iva_21 = float(cob_ref.iva or 0.0)

    neto_gravado_total = round(neto_0 + neto_21 + neto_105 + neto_27, 2)
    iva_total = round(iva_21 + iva_105 + iva_27, 2)
    otros_tributos_total = round(perc_iva + perc_iibb + otros_imp, 2)
    importe_total = round(float(f.importe_total or 0.0), 2)

    return {
        "importe_no_gravado": round(no_gravado, 2),
        "importe_exento": round(exento, 2),
        "neto_gravado_0": round(neto_0, 2),
        "neto_gravado_21": round(neto_21, 2),
        "neto_gravado_105": round(neto_105, 2),
        "neto_gravado_27": round(neto_27, 2),
        "neto_gravado_total": neto_gravado_total,
        "iva_21": round(iva_21, 2),
        "iva_105": round(iva_105, 2),
        "iva_27": round(iva_27, 2),
        "iva_total": iva_total,
        "percepcion_iva": round(perc_iva, 2),
        "percepcion_iibb": round(perc_iibb, 2),
        "otros_impuestos": round(otros_imp, 2),
        "otros_tributos_total": otros_tributos_total,
        "importe_total": importe_total,
    }


def aplicar_reapertura_si_nc_cubre_100(
    db: Session,
    factura_original: Factura | None,
    nc_factura: Factura | None = None,
) -> bool:
    """
    Si la suma de Notas de Crédito asociadas a `factura_original` cubre el 100%
    de su importe (saldo pendiente <= 0.01), conserva trazabilidad (`cobranza_id_origen`,
    backfill fiscal y receptor sin borrar filas), desvincula `Factura.cobranza_id = None`
    y reabre la cobranza (`Cobranza.facturada = False`) si no fue re-facturada.
    Retorna True si la factura quedó cubierta al 100%, False en caso contrario.
    """
    if factura_original is None or int(factura_original.tipo_comprobante) in CODIGOS_NOTA_CREDITO:
        return False

    cob_id = factura_original.cobranza_id or factura_original.cobranza_id_origen
    if cob_id is not None:
        cob_id = int(cob_id)
        if factura_original.cobranza_id_origen is None:
            factura_original.cobranza_id_origen = cob_id
        if nc_factura is not None:
            nc_factura.cobranza_id = None
            nc_factura.cobranza_id_origen = cob_id
            nc_factura.origen = "COBRANZA"

    db.flush()

    ncs = (
        db.query(Factura)
        .filter(
            Factura.comprobante_asociado_id == factura_original.id,
            Factura.tipo_comprobante.in_(CODIGOS_NOTA_CREDITO),
        )
        .all()
    )
    monto_nc = round(sum(float(nc.importe_total or 0.0) for nc in ncs), 2)
    importe_total = round(float(factura_original.importe_total or 0.0), 2)
    saldo_pendiente = round(max(0.0, importe_total - monto_nc), 2)
    cubierta_100 = (importe_total > 0 and saldo_pendiente <= 0.01) or (
        importe_total == 0 and len(ncs) > 0
    )
    if not cubierta_100:
        return False

    if cob_id is not None:
        for nc in ncs:
            if nc.cobranza_id_origen is None:
                nc.cobranza_id_origen = cob_id
            if nc.origen != "COBRANZA":
                nc.origen = "COBRANZA"
            if nc.cobranza_id is not None:
                nc.cobranza_id = None

        cob = (
            db.query(Cobranza)
            .options(
                joinedload(Cobranza.cuota)
                .joinedload(Cuota.credito)
                .joinedload(Credito.cliente)
            )
            .filter(Cobranza.id == cob_id)
            .first()
        )

        if cob is not None:
            own_sum = (
                float(factura_original.importe_no_gravado or 0.0)
                + float(factura_original.importe_exento or 0.0)
                + float(getattr(factura_original, "neto_gravado_0", 0.0) or 0.0)
                + float(factura_original.neto_gravado_21 or 0.0)
                + float(factura_original.neto_gravado_105 or 0.0)
                + float(factura_original.neto_gravado_27 or 0.0)
                + float(factura_original.iva_21 or 0.0)
                + float(factura_original.iva_105 or 0.0)
                + float(factura_original.iva_27 or 0.0)
                + float(factura_original.percepcion_iva or 0.0)
                + float(factura_original.percepcion_iibb or 0.0)
                + float(factura_original.otros_impuestos or 0.0)
            )
            if own_sum == 0.0:
                factura_original.importe_no_gravado = round(float(cob.capital or 0.0), 2)
                factura_original.neto_gravado_21 = round(float(cob.interes or 0.0), 2)
                factura_original.iva_21 = round(float(cob.iva or 0.0), 2)

            cli = (
                cob.cuota.credito.cliente
                if (cob.cuota and cob.cuota.credito and cob.cuota.credito.cliente)
                else None
            )
            if cli is not None:
                if not (factura_original.razon_social_receptor or "").strip():
                    factura_original.razon_social_receptor = f"{cli.apellido}, {cli.nombre}"
                if not (factura_original.cuit_cliente or "").strip():
                    factura_original.cuit_cliente = cli.cuil or cli.documento
                if not (factura_original.tipo_doc_receptor or "").strip():
                    clean_doc = _clean_cuit(cli.cuil or cli.documento)
                    if len(clean_doc) == 11:
                        factura_original.tipo_doc_receptor = "CUIL"
                    elif len(clean_doc) >= 7:
                        factura_original.tipo_doc_receptor = "DNI"
                    else:
                        factura_original.tipo_doc_receptor = "CF"
                if not (factura_original.domicilio_receptor or "").strip() and cli.calle:
                    factura_original.domicilio_receptor = (
                        f"{cli.calle} {cli.calle_nro or ''}, {cli.localidad or ''}".strip(", ")
                    )
                if not (factura_original.condicion_iva_receptor or "").strip():
                    factura_original.condicion_iva_receptor = "Consumidor Final"
                if factura_original.provincia_id is None and cli.id_provincia is not None:
                    factura_original.provincia_id = cli.id_provincia

        was_attached = factura_original.cobranza_id == cob_id
        factura_original.cobranza_id = None
        db.flush()

        if cob is not None and (
            was_attached
            or db.query(Factura.id)
            .filter(Factura.cobranza_id == cob_id, Factura.id != factura_original.id)
            .first()
            is None
        ):
            cob.facturada = False

        db.flush()
        db.expire(factura_original, ["cobranza"])
        if cob is not None:
            db.expire(cob, ["factura"])

    return True
