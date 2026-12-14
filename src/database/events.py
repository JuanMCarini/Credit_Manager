from sqlalchemy.event import listens_for
from sqlalchemy.orm import Session
from datetime import date, datetime
from src.database.models import (
    Cobranza,
    Cuota,
    Credito,
    EstadoCredito,
    EstadoCuota,
    TipoCobranzaEnum,
    HistorialEstadoCredito,
    HistorialEstadoCliente,
)
from src.database.models.auth import RegistroAuditoria
from src.utils.dates import normalize_date

IMMUTABLE_AUDIT_MODELS = (
    RegistroAuditoria,
    HistorialEstadoCredito,
    HistorialEstadoCliente,
)


def _prevent_audit_mutation(mapper, connection, target):
    """
    Garantiza que las tablas de auditoría e historial de estados sean estrictamente
    Append-Only (ISO/IEC 27001 Control 8.15 - Protección de registros de eventos).
    """
    raise ValueError(
        "Los registros de auditoría e historial son inmutables (Append-Only) y no pueden modificarse ni eliminarse."
    )


for _audit_model in IMMUTABLE_AUDIT_MODELS:
    listens_for(_audit_model, "before_update")(_prevent_audit_mutation)
    listens_for(_audit_model, "before_delete")(_prevent_audit_mutation)


# Umbral máximo permitido para considerar una diferencia como "error de redondeo"
ROUNDING_THRESHOLD = 0.05 

@listens_for(Session, "before_flush")
def auto_adjust_rounding_errors(session, flush_context, instances):
    """
    Trigger de aplicación que busca diferencias de redondeo inferiores al umbral
    después de aplicar cobranzas, y genera una cobranza correctora automática.
    """

    # 1. Identificar qué cuotas fueron afectadas por nuevas/modificadas cobranzas en este flush
    affected_cuotas_ids = set()
    
    # Combinamos session.new y session.dirty para buscar cobranzas
    pending_objects = session.new | session.dirty
    
    for obj in pending_objects:
        if isinstance(obj, Cobranza):
            if obj.cuota_id is not None:
                affected_cuotas_ids.add(obj.cuota_id)
            elif obj.cuota is not None and obj.cuota.id is not None:
                affected_cuotas_ids.add(obj.cuota.id)

    # Descartar None en caso de objetos nuevos sin ID persistido aún
    affected_cuotas_ids.discard(None)

    if not affected_cuotas_ids:
        return

    # 2. Procesar cada cuota afectada
    for cuota_id in affected_cuotas_ids:
        # Obtenemos la cuota desde la sesión
        if hasattr(session, "get"):
            cuota = session.get(Cuota, cuota_id)
        else:
            cuota = session.query(Cuota).filter(Cuota.id == cuota_id).first()
            
        if not cuota:
            continue

        cuota_estado_str = (
            cuota.estado.value if hasattr(cuota.estado, "value") else str(cuota.estado)
        )
        credito_estado_str = (
            cuota.credito.estado.value
            if cuota.credito and hasattr(cuota.credito.estado, "value")
            else (
                str(cuota.credito.estado)
                if cuota.credito and cuota.credito.estado is not None
                else None
            )
        )
        if (
            cuota_estado_str
            in (EstadoCuota.NO_COMPRADA.value, "NO_COMPRADA", EstadoCuota.ANULADA.value)
            or credito_estado_str == EstadoCredito.RECHAZADO.value
        ):
            continue

        # --- SINCRONIZACIÓN DE MEMORIA ---
        # Aseguramos que cuota.cobranzas tenga las cobranzas pendientes que están en la sesión
        # pero que aún no se han impactado en la base de datos (evitando que el lazy-load las ignore).
        for obj in pending_objects:
            if isinstance(obj, Cobranza) and (obj.cuota_id == cuota_id or obj.cuota == cuota):
                if obj not in session.deleted and obj not in cuota.cobranzas:
                    cuota.cobranzas.append(obj)

        # Evitamos loops si ya existe o se está agregando un ajuste de redondeo para esta cuota
        ya_tiene_ajuste = any(
            getattr(c.tipo_cobranza, "value", c.tipo_cobranza) == "AJUSTE" or getattr(c, "_is_rounding_adjustment", False)
            for c in cuota.cobranzas
        )
        if ya_tiene_ajuste:
            continue

        # 3. Calcular totales esperados de la cuota
        esperado_cap = round(float(cuota.capital or 0), 2)
        esperado_int = round(float(cuota.interes or 0), 2)
        esperado_iva = round(float(cuota.iva or 0), 2)
        esperado_total = round(esperado_cap + esperado_int + esperado_iva, 2)

        # 4. Calcular el acumulado cobrado usando la relación ya sincronizada
        cobrado_cap = round(sum(float(c.capital or 0) for c in cuota.cobranzas if c not in session.deleted), 2)
        cobrado_int = round(sum(float(c.interes or 0) for c in cuota.cobranzas if c not in session.deleted), 2)
        cobrado_iva = round(sum(float(c.iva or 0) for c in cuota.cobranzas if c not in session.deleted), 2)
        cobrado_total = round(cobrado_cap + cobrado_int + cobrado_iva, 2)

        # 5. Calcular la diferencia residual
        dif_total = round(esperado_total - cobrado_total, 2)

        # Si el error está dentro del umbral de redondeo aceptado (ej: entre -0.05 y 0.05)
        if 0 < abs(dif_total) <= ROUNDING_THRESHOLD:
            dif_cap = round(esperado_cap - cobrado_cap, 2)
            dif_int = round(esperado_int - cobrado_int, 2)
            dif_iva = round(esperado_iva - cobrado_iva, 2)

            # Determinamos la fecha del ajuste
            fecha_ajuste = datetime.today().date()
            valid_dates = [normalize_date(c.fecha, date) for c in cuota.cobranzas if c.fecha]
            if valid_dates:
                fecha_ajuste = max(valid_dates)

            # Determinamos el proceso_id a heredar (de las cobranzas que lo originaron)
            proceso_id_ajuste = next((c.proceso_id for c in cuota.cobranzas if getattr(c, "proceso_id", None) is not None), None)

            # 6. Crear la cobranza correctora
            cobranza_ajuste = Cobranza(
                tipo_cobranza=TipoCobranzaEnum.AJUSTE,
                proceso_id=proceso_id_ajuste,
                capital=dif_cap,
                interes=dif_int,
                iva=dif_iva,
                fecha=fecha_ajuste
            )
            # Flag temporal en memoria para evitar procesamiento recursivo
            cobranza_ajuste._is_rounding_adjustment = True
            
            # Asociamos a la relación para que cuota.cobranzas lo contenga
            cuota.cobranzas.append(cobranza_ajuste)
            
            # 7. Forzar la actualización de los estados en la entidad
            # Esto modificará el estado de la cuota a CANCELADA y actualizará el crédito
            cuota.actualizar_estado(fecha_ajuste)
            if cuota.credito:
                cuota.credito.actualizar_estado()