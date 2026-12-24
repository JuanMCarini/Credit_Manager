import io
import threading
from datetime import date, datetime, timezone
from types import SimpleNamespace

import openpyxl
import pandas as pd
import pytest
from fastapi import HTTPException, UploadFile
from pydantic import ValidationError
from sqlalchemy import create_engine, event, inspect, text
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from src.api.dependencies.auth import create_access_token, enforce_rbac, require_role
from src.api.routes.cobranzas import (
    PagoProcesoRequest,
    delete_cobranza,
    delete_proceso,
    export_proceso_snapshot,
    get_proceso_detalle,
    get_procesos,
    modificar_cobranza,
    pagar_proceso_liquidaciones,
    procesar_cobranza_individual,
    procesar_cobranza_masiva,
    procesar_cobranza_recurso,
    revertir_pago_proceso_liquidaciones,
    revertir_proceso,
    update_proceso,
)
from src.api.routes.facturacion import descargar_libro_iva, get_facturas_emitidas
from src.api.schemas.cobranzas import (
    CobranzaIndividual,
    CobranzaRecurso,
    ProcesoRevertirRequest,
    ProcesoUpdate,
)
from src.database import Base
from src.database.models import (
    AnticiposSinAplicar,
    Cartera,
    Cliente,
    Cobranza,
    Credito,
    Cuota,
    EstadoCartera,
    EstadoClienteEnum,
    EstadoCredito,
    EstadoCuota,
    EstadoCuotaCedida,
    Factura,
    HistorialEstadoCliente,
    HistorialEstadoCredito,
    LiquidacionCuotaCedida,
    Proceso,
    SocioComercial,
    TipoCobranzaEnum,
    TipoCredito,
    TipoLiquidacionEnum,
    TipoOperacionCartera,
)
from src.database.models.auth import Rol, TipoRolEnum, Usuario
from src.database.models.creditos.cobranzas import (
    EstadoProcesoEnum,
    TipoProcesoEnum,
    ensure_procesos_schema,
)
from src.database.models.socios import ensure_socios_anticipos_schema
from src.logic.creditos.collections import CollectionManager


def _run_coro_sync(coro):
    """Ejecuta una corrutina sin depender de socketpair de asyncio en Windows."""
    try:
        while True:
            coro.send(None)
    except StopIteration as stop:
        return stop.value


def _make_fake_request(
    method: str,
    path: str,
    token: str | None = None,
    json_body: dict | None = None,
):
    raw_headers = {}
    if token:
        raw_headers["authorization"] = f"Bearer {token}"
    if json_body is not None:
        raw_headers["content-type"] = "application/json"

    class _Headers:
        def get(self, key: str, default=None):
            return raw_headers.get(key.lower(), default)

    async def _json():
        if json_body is None:
            raise ValueError("No JSON body")
        return json_body

    return SimpleNamespace(
        method=method,
        url=SimpleNamespace(path=path),
        headers=_Headers(),
        cookies={},
        query_params={},
        client=SimpleNamespace(host="127.0.0.1"),
        json=_json,
    )


def _create_user_with_role(db_session, email: str, rol_enum: TipoRolEnum) -> Usuario:
    rol = db_session.query(Rol).filter(Rol.nombre == rol_enum).first()
    if not rol:
        rol = Rol(nombre=rol_enum, descripcion=rol_enum.value)
        db_session.add(rol)
        db_session.flush()
    user = db_session.query(Usuario).filter(Usuario.email == email).first()
    if not user:
        user = Usuario(
            email=email,
            hashed_password="hashed_password_placeholder",
            nombre_completo=f"Usuario {rol_enum.value}",
            rol_id=rol.id,
            is_active=True,
        )
        db_session.add(user)
        db_session.commit()
        db_session.refresh(user)
    return user


def _create_credito_with_cuotas(
    db_session,
    cliente: Cliente,
    cartera: Cartera | None,
    id_externo: str = "EXT-REV-1",
    estado: EstadoCredito = EstadoCredito.ACTIVO,
    cuotas_specs: list[tuple[int, date, float, float, float, EstadoCuota]] | None = None,
) -> tuple[Credito, list[Cuota]]:
    credito = Credito(
        cliente_cuil=cliente.cuil,
        cartera_id=cartera.id if cartera else None,
        id_externo=id_externo,
        capital=1000.00,
        tna_c_iva=0.60,
        plazo=2 if cuotas_specs is None else len(cuotas_specs),
        fecha_emision=date(2026, 4, 10),
        tipo_credito=TipoCredito.FRANCES,
        dia_vencimiento=28,
        estado=estado,
    )
    db_session.add(credito)
    db_session.flush()

    specs = cuotas_specs or [
        (1, date(2026, 6, 28), 100.00, 20.00, 4.20, EstadoCuota.PENDIENTE),
        (2, date(2026, 7, 28), 105.00, 15.00, 3.15, EstadoCuota.PENDIENTE),
    ]
    cuotas = []
    for nro, vto, cap, inte, iva, est in specs:
        c = Cuota(
            credito_id=credito.id,
            nro_cuota=nro,
            fecha_vencimiento=vto,
            capital=cap,
            interes=inte,
            iva=iva,
            estado=est,
        )
        db_session.add(c)
        cuotas.append(c)

    db_session.commit()
    for c in cuotas:
        db_session.refresh(c)
    db_session.refresh(credito)
    return credito, cuotas


def _make_excel_bytes(rows: list[list]) -> bytes:
    buf = io.BytesIO()
    df = pd.DataFrame(rows, columns=["ID", "Monto"])
    df.to_excel(buf, index=False)
    return buf.getvalue()


def _create_cartera(
    db_session,
    socio: SocioComercial,
    nombre: str = "Cartera Propia",
    recurso: bool = False,
    iva: bool = True,
    estado: EstadoCartera = EstadoCartera.COMPRADA,
) -> Cartera:
    cartera = Cartera(
        nombre=nombre,
        fecha_compra=date(2026, 4, 1),
        socio_id=socio.id,
        iva=iva,
        recurso=recurso,
        tna_descuento=0.45,
        tipo_operacion=TipoOperacionCartera.COMPRA,
        estado=estado,
    )
    db_session.add(cartera)
    db_session.commit()
    db_session.refresh(cartera)
    return cartera


def _snapshot_counts(db_session) -> dict:
    return {
        "procesos": [(p.id, str(getattr(p.estado, "value", p.estado))) for p in db_session.query(Proceso).order_by(Proceso.id).all()],
        "cobranzas": db_session.query(Cobranza).count(),
        "creditos": [(cr.id, str(getattr(cr.estado, "value", cr.estado))) for cr in db_session.query(Credito).order_by(Credito.id).all()],
        "cuotas": [(cu.id, str(getattr(cu.estado, "value", cu.estado))) for cu in db_session.query(Cuota).order_by(Cuota.id).all()],
        "clientes": [(cl.cuil, str(getattr(cl.estado, "value", cl.estado))) for cl in db_session.query(Cliente).order_by(Cliente.cuil).all()],
        "facturas": [(f.id, f.cobranza_id) for f in db_session.query(Factura).order_by(Factura.id).all()],
        "anticipos": db_session.query(AnticiposSinAplicar).count(),
    }


# ---------------------------------------------------------------------------
# 1. Atomic reversal: INDIVIDUAL, MASIVO_CSV, PENALTY, Manual States, Rollback
# ---------------------------------------------------------------------------


def test_revertir_proceso_individual_y_recalculo_completo(
    db_session, dummy_cliente, dummy_socio
):
    cartera = _create_cartera(db_session, dummy_socio, nombre="Cartera Ind Rev", recurso=False)
    # Cuota 1 vencida en el pasado (MOROSA tras revertir si se vence antes de hoy),
    # Cuota 2 futura para probar transición CANCELADO -> ACTIVO/MOROSO
    credito, cuotas = _create_credito_with_cuotas(
        db_session,
        dummy_cliente,
        cartera,
        id_externo="EXT-IND-1",
        estado=EstadoCredito.MOROSO,
        cuotas_specs=[
            (1, date(2020, 1, 10), 100.00, 20.00, 4.20, EstadoCuota.MOROSA),
            (2, date(2099, 12, 28), 105.00, 15.00, 3.15, EstadoCuota.PENDIENTE),
        ],
    )
    dummy_cliente.estado = EstadoClienteEnum.MOROSO
    db_session.commit()

    operador = _create_user_with_role(
        db_session, "op_rev_ind@test.com", TipoRolEnum.OPERADOR_COBRANZAS
    )
    token = create_access_token({"sub": operador.email})
    req = _make_fake_request("POST", "/api/v1/cobranzas/individual", token=token)

    # Cobrar totalidad del crédito (247.35) -> cuotas CANCELADA, crédito CANCELADO, cliente INACTIVO
    res_cob = procesar_cobranza_individual(
        request=req,
        datos=CobranzaIndividual(
            identificador="CREDITO_ID",
            id_val=str(credito.id),
            monto=247.35,
            fecha_pago=date(2026, 6, 28),
            fecha_corte=date(2026, 6, 28),
            anticipada=False,
        ),
        db=db_session,
        current_user=operador,
    )
    proceso_id = res_cob["proceso_id"]
    db_session.refresh(credito)
    assert credito.estado == EstadoCredito.CANCELADO
    dummy_cliente.actualizar_estado()
    db_session.commit()
    db_session.refresh(dummy_cliente)
    assert dummy_cliente.estado == EstadoClienteEnum.INACTIVO

    hist_cred_before = db_session.query(HistorialEstadoCredito).count()
    hist_cli_before = db_session.query(HistorialEstadoCliente).count()

    # Revertir proceso
    res_rev = revertir_proceso(
        proceso_id=proceso_id,
        data=ProcesoRevertirRequest(motivo="Carga duplicada del día"),
        db=db_session,
        current_user=operador,
    )
    assert res_rev["status"] == "success"
    assert res_rev["estado"] == EstadoProcesoEnum.REVERTIDO.value
    assert res_rev["cobranzas_eliminadas"] == 2
    assert res_rev["penalties_eliminados"] == 0

    # Header preservado con totales, auditoría y snapshot JSON
    proceso = db_session.get(Proceso, proceso_id)
    assert proceso is not None
    assert proceso.estado == EstadoProcesoEnum.REVERTIDO
    assert float(proceso.total_capital) == pytest.approx(205.00)
    assert float(proceso.total_interes) == pytest.approx(35.00)
    assert float(proceso.total_iva) == pytest.approx(7.35)
    assert float(proceso.total_general) == pytest.approx(247.35)
    assert proceso.fecha_cobro_min == date(2026, 6, 28)
    assert proceso.fecha_cobro_max == date(2026, 6, 28)
    assert proceso.motivo_reversion == "Carga duplicada del día"
    assert proceso.usuario_reversion_id == operador.id
    assert proceso.fecha_reversion is not None
    assert isinstance(proceso.snapshot_json, dict)
    assert proceso.snapshot_json["version"] == 1
    assert len(proceso.snapshot_json["items"]) == 2
    assert proceso.snapshot_json["auditoria_reversion"]["motivo"] == "Carga duplicada del día"
    assert proceso.snapshot_json["auditoria_reversion"]["usuario_nombre"] == operador.nombre_completo
    assert res_rev["snapshot"]["auditoria_reversion"]["usuario_nombre"] == operador.nombre_completo

    # Cobranzas eliminadas físicamente
    assert db_session.query(Cobranza).filter(Cobranza.proceso_id == proceso_id).count() == 0

    # Cuotas, crédito y cliente recalculados a su estado previo
    db_session.refresh(cuotas[0])
    db_session.refresh(cuotas[1])
    db_session.refresh(credito)
    db_session.refresh(dummy_cliente)
    assert cuotas[0].estado == EstadoCuota.MOROSA
    assert cuotas[1].estado == EstadoCuota.PENDIENTE
    assert credito.estado == EstadoCredito.MOROSO
    assert dummy_cliente.estado == EstadoClienteEnum.MOROSO

    assert db_session.query(HistorialEstadoCredito).count() > hist_cred_before
    assert db_session.query(HistorialEstadoCliente).count() > hist_cli_before

    # Doble reversión debe rechazarse con 400
    with pytest.raises(HTTPException) as exc_dup:
        revertir_proceso(
            proceso_id=proceso_id,
            data=ProcesoRevertirRequest(motivo="Segundo intento"),
            db=db_session,
            current_user=operador,
        )
    assert exc_dup.value.status_code == 400


def test_revertir_proceso_masivo_con_penalty_exclusivo_y_penalty_compartido(
    db_session, dummy_cliente, dummy_socio
):
    cartera = _create_cartera(db_session, dummy_socio, nombre="Cartera Masiva Penalty", recurso=False)
    credito, cuotas = _create_credito_with_cuotas(
        db_session,
        dummy_cliente,
        cartera,
        id_externo="EXT-MAS-PEN",
        cuotas_specs=[
            (1, date(2099, 6, 28), 100.00, 20.00, 4.20, EstadoCuota.PENDIENTE),
        ],
    )
    operador = _create_user_with_role(
        db_session, "op_mas_pen@test.com", TipoRolEnum.OPERADOR_COBRANZAS
    )
    token = create_access_token({"sub": operador.email})
    req = _make_fake_request("POST", "/api/v1/cobranzas/masiva", token=token)

    # 1) Masiva con sobrepago -> genera crédito PENALTY exclusivo del lote 1
    excel_bytes = _make_excel_bytes([[credito.id, 150.00]])
    res_mas = procesar_cobranza_masiva(
        request=req,
        identificador="CREDITO_ID",
        id_column="A",
        amount_column="B",
        fecha_pago=date(2026, 6, 28),
        fecha_corte=date(2026, 6, 28),
        anticipada=False,
        file=UploadFile(filename="lote_penalty.xlsx", file=io.BytesIO(excel_bytes)),
        db=db_session,
        current_user=operador,
    )
    p1_id = res_mas["proceso_id"]
    penalty_creds = (
        db_session.query(Credito)
        .filter(Credito.tipo_credito == TipoCredito.PENALTY)
        .all()
    )
    assert len(penalty_creds) == 1
    pen_id = penalty_creds[0].id

    # Crear segundo crédito PENALTY compartido con otro proceso (no debe eliminarse si otro proceso lo referencia)
    pen_shared = Credito(
        cliente_cuil=dummy_cliente.cuil,
        cartera_id=cartera.id,
        id_externo="PEN-SHARED",
        capital=0.0,
        tna_c_iva=0.0,
        plazo=1,
        fecha_emision=date(2026, 6, 28),
        tipo_credito=TipoCredito.PENALTY,
        dia_vencimiento=28,
        estado=EstadoCredito.CANCELADO,
    )
    db_session.add(pen_shared)
    db_session.flush()
    pen_shared_cuota = Cuota(
        credito_id=pen_shared.id,
        nro_cuota=1,
        fecha_vencimiento=date(2026, 6, 28),
        capital=0.0,
        interes=10.00,
        iva=2.10,
        estado=EstadoCuota.CANCELADA,
    )
    db_session.add(pen_shared_cuota)
    db_session.flush()

    otro_proceso = Proceso(
        tipo=TipoProcesoEnum.INDIVIDUAL.value,
        estado=EstadoProcesoEnum.COMPLETADO.value,
        descripcion="Otro proceso",
    )
    db_session.add(otro_proceso)
    db_session.flush()

    c_batch = Cobranza(
        cuota_id=pen_shared_cuota.id,
        proceso_id=p1_id,
        tipo_cobranza=TipoCobranzaEnum.PENALTY.value,
        capital=0.0,
        interes=5.00,
        iva=1.05,
        fecha=date(2026, 6, 28),
    )
    c_other = Cobranza(
        cuota_id=pen_shared_cuota.id,
        proceso_id=otro_proceso.id,
        tipo_cobranza=TipoCobranzaEnum.PENALTY.value,
        capital=0.0,
        interes=5.00,
        iva=1.05,
        fecha=date(2026, 6, 29),
    )
    db_session.add_all([c_batch, c_other])
    db_session.commit()

    # Revertir lote 1
    res_rev = revertir_proceso(
        proceso_id=p1_id,
        data=ProcesoRevertirRequest(motivo="Error de archivo"),
        db=db_session,
        current_user=operador,
    )
    assert res_rev["penalties_eliminados"] == 1
    assert db_session.get(Credito, pen_id) is None
    assert db_session.query(Cuota).filter(Cuota.credito_id == pen_id).count() == 0
    assert db_session.query(HistorialEstadoCredito).filter(HistorialEstadoCredito.credito_id == pen_id).count() == 0

    # El PENALTY compartido con otro_proceso NO fue eliminado y su cuota se recalculó
    assert db_session.get(Credito, pen_shared.id) is not None
    db_session.refresh(pen_shared_cuota)
    assert pen_shared_cuota.estado != EstadoCuota.CANCELADA


def test_revertir_proceso_preserva_estados_manuales_credito(
    db_session, dummy_cliente, dummy_socio
):
    cartera = _create_cartera(db_session, dummy_socio, nombre="Cartera Manuales")
    credito_jud, cuotas_jud = _create_credito_with_cuotas(
        db_session,
        dummy_cliente,
        cartera,
        id_externo="EXT-JUD",
        estado=EstadoCredito.JUDICIAL,
        cuotas_specs=[(1, date(2099, 6, 28), 100.0, 20.0, 4.20, EstadoCuota.PENDIENTE)],
    )
    credito_inc, cuotas_inc = _create_credito_with_cuotas(
        db_session,
        dummy_cliente,
        cartera,
        id_externo="EXT-INC",
        estado=EstadoCredito.INCOBRABLE,
        cuotas_specs=[(1, date(2099, 6, 28), 100.0, 20.0, 4.20, EstadoCuota.INCOBRABLE)],
    )
    credito_rec, cuotas_rec = _create_credito_with_cuotas(
        db_session,
        dummy_cliente,
        cartera,
        id_externo="EXT-REC-EST",
        estado=EstadoCredito.RECHAZADO,
        cuotas_specs=[(1, date(2099, 6, 28), 100.0, 20.0, 4.20, EstadoCuota.ANULADA)],
    )

    proc = Proceso(
        tipo=TipoProcesoEnum.MASIVO_CSV.value,
        estado=EstadoProcesoEnum.COMPLETADO.value,
        descripcion="Lote manuales",
    )
    db_session.add(proc)
    db_session.flush()
    for q in (cuotas_jud[0], cuotas_inc[0], cuotas_rec[0]):
        db_session.add(
            Cobranza(
                cuota_id=q.id,
                proceso_id=proc.id,
                tipo_cobranza=TipoCobranzaEnum.COMUN.value,
                capital=50.0,
                interes=10.0,
                iva=2.10,
                fecha=date(2026, 6, 28),
            )
        )
    db_session.commit()

    admin = _create_user_with_role(db_session, "adm_manual@test.com", TipoRolEnum.ADMINISTRADOR)
    revertir_proceso(
        proceso_id=proc.id,
        data=ProcesoRevertirRequest(motivo="Reversión con estados manuales"),
        db=db_session,
        current_user=admin,
    )

    db_session.refresh(credito_jud)
    db_session.refresh(credito_inc)
    db_session.refresh(credito_rec)
    assert credito_jud.estado == EstadoCredito.JUDICIAL
    assert credito_inc.estado == EstadoCredito.INCOBRABLE
    assert credito_rec.estado == EstadoCredito.RECHAZADO


def test_revertir_proceso_rollback_atomico_ante_error_interno(
    db_session, dummy_cliente, dummy_socio, monkeypatch
):
    cartera = _create_cartera(db_session, dummy_socio, nombre="Cartera Rollback")
    credito, cuotas = _create_credito_with_cuotas(
        db_session, dummy_cliente, cartera, id_externo="EXT-RB-1"
    )
    operador = _create_user_with_role(
        db_session, "op_rb@test.com", TipoRolEnum.OPERADOR_COBRANZAS
    )
    token = create_access_token({"sub": operador.email})
    req = _make_fake_request("POST", "/api/v1/cobranzas/individual", token=token)
    res_cob = procesar_cobranza_individual(
        request=req,
        datos=CobranzaIndividual(
            identificador="CREDITO_ID",
            id_val=str(credito.id),
            monto=124.20,
            fecha_pago=date(2026, 6, 28),
        ),
        db=db_session,
        current_user=operador,
    )
    proceso_id = res_cob["proceso_id"]
    snap_before = _snapshot_counts(db_session)

    def _boom(*args, **kwargs):
        raise RuntimeError("Fallo simulado mid-reversal")

    monkeypatch.setattr("src.services.cobranza_reversion.Cuota.actualizar_estado", _boom)

    with pytest.raises(HTTPException) as exc_500:
        revertir_proceso(
            proceso_id=proceso_id,
            data=ProcesoRevertirRequest(motivo="Simular fallo"),
            db=db_session,
            current_user=operador,
        )
    assert exc_500.value.status_code == 500
    assert _snapshot_counts(db_session) == snap_before


def test_revertir_proceso_valida_motivo_y_bloquea_liquidaciones_sin_alterar_flujo(
    db_session, dummy_cliente, dummy_socio, dummy_cartera
):
    operador = _create_user_with_role(
        db_session, "op_liq@test.com", TipoRolEnum.OPERADOR_COBRANZAS
    )
    dummy_cartera.estado = EstadoCartera.COMPRADA
    db_session.commit()

    credito, cuotas = _create_credito_with_cuotas(
        db_session, dummy_cliente, dummy_cartera, id_externo="EXT-LIQ-BLK"
    )
    proc = Proceso(
        tipo=TipoProcesoEnum.INDIVIDUAL.value,
        estado=EstadoProcesoEnum.COMPLETADO.value,
        descripcion="Lote con liquidación",
    )
    db_session.add(proc)
    db_session.flush()
    cobr = Cobranza(
        cuota_id=cuotas[0].id,
        proceso_id=proc.id,
        tipo_cobranza=TipoCobranzaEnum.COMUN.value,
        capital=100.0,
        interes=20.0,
        iva=4.20,
        fecha=date(2026, 6, 28),
    )
    db_session.add(cobr)
    db_session.flush()
    liq = LiquidacionCuotaCedida(
        cuota_id=cuotas[0].id,
        cartera_id=dummy_cartera.id,
        cobranza_id=cobr.id,
        tipo_liquidacion=TipoLiquidacionEnum.NORMAL.value,
        capital=100.0,
        interes=20.0,
        iva=4.20,
        cancelada=False,
    )
    db_session.add(liq)
    db_session.commit()

    # Motivo vacío en Pydantic (422) y whitespace en servicio (400)
    with pytest.raises(ValidationError):
        ProcesoRevertirRequest(motivo="")
    with pytest.raises(HTTPException) as exc_ws:
        revertir_proceso(
            proceso_id=proc.id,
            data=ProcesoRevertirRequest(motivo="   "),
            db=db_session,
            current_user=operador,
        )
    assert exc_ws.value.status_code == 400

    # Bloqueo por LiquidacionCuotaCedida -> 400 sin mutar
    snap_before = _snapshot_counts(db_session)
    with pytest.raises(HTTPException) as exc_liq:
        revertir_proceso(
            proceso_id=proc.id,
            data=ProcesoRevertirRequest(motivo="Intento con liquidación"),
            db=db_session,
            current_user=operador,
        )
    assert exc_liq.value.status_code == 400
    assert "liquidaciones" in exc_liq.value.detail.lower()
    assert _snapshot_counts(db_session) == snap_before

    # Flujo LIQUIDACIONES_* intacto (pagar y revertir pago)
    proc_liq = Proceso(
        tipo=TipoProcesoEnum.LIQUIDACIONES_MASIVAS.value,
        estado=EstadoProcesoEnum.PENDIENTE.value,
        descripcion="Liquidación normal",
    )
    db_session.add(proc_liq)
    db_session.flush()
    cuotas[1].estado_cesion = EstadoCuotaCedida.PENDIENTE
    liq2 = LiquidacionCuotaCedida(
        cuota_id=cuotas[1].id,
        cartera_id=dummy_cartera.id,
        proceso_id=proc_liq.id,
        tipo_liquidacion=TipoLiquidacionEnum.NORMAL.value,
        capital=105.0,
        interes=15.0,
        iva=3.15,
        cancelada=False,
    )
    db_session.add(liq2)
    db_session.commit()

    res_pay = pagar_proceso_liquidaciones(
        proceso_id=proc_liq.id,
        data=PagoProcesoRequest(monto=0.0, fecha_pago=date(2026, 7, 29)),
        db=db_session,
    )
    assert res_pay["status"] == "success"
    db_session.refresh(proc_liq)
    assert proc_liq.estado == EstadoProcesoEnum.COMPLETADO

    # No se puede revertir con /revertir de cobranzas
    with pytest.raises(HTTPException) as exc_wrong_type:
        revertir_proceso(
            proceso_id=proc_liq.id,
            data=ProcesoRevertirRequest(motivo="No aplica"),
            db=db_session,
            current_user=operador,
        )
    assert exc_wrong_type.value.status_code == 400

    res_rev_pay = revertir_pago_proceso_liquidaciones(proceso_id=proc_liq.id, db=db_session)
    assert res_rev_pay["status"] == "success"
    db_session.refresh(proc_liq)
    assert proc_liq.estado == EstadoProcesoEnum.PENDIENTE


# ---------------------------------------------------------------------------
# 2. Unified ARCA Fiscal Protection
# ---------------------------------------------------------------------------


def test_arca_proteccion_unificada_lote_bloqueado_y_habilitado_con_nc_backfill_y_libro_iva(
    db_session, dummy_cliente, dummy_socio
):
    dummy_cliente.calle = "Av. Siempre Viva"
    dummy_cliente.calle_nro = "742"
    dummy_cliente.localidad = "Springfield"
    db_session.commit()

    cartera = _create_cartera(db_session, dummy_socio, nombre="Cartera ARCA")
    credito, cuotas = _create_credito_with_cuotas(
        db_session, dummy_cliente, cartera, id_externo="EXT-ARCA-1"
    )
    operador = _create_user_with_role(
        db_session, "op_arca@test.com", TipoRolEnum.OPERADOR_COBRANZAS
    )
    token = create_access_token({"sub": operador.email})
    req = _make_fake_request("POST", "/api/v1/cobranzas/individual", token=token)
    res_cob = procesar_cobranza_individual(
        request=req,
        datos=CobranzaIndividual(
            identificador="CREDITO_ID",
            id_val=str(credito.id),
            monto=124.20,
            fecha_pago=date(2026, 6, 28),
        ),
        db=db_session,
        current_user=operador,
    )
    proceso_id = res_cob["proceso_id"]
    cobr = db_session.query(Cobranza).filter(Cobranza.proceso_id == proceso_id).one()

    # Factura B legacy (own_sum == 0.0 y receptor vacío)
    factura = Factura(
        cobranza_id=cobr.id,
        origen="COBRANZA",
        punto_venta=1,
        tipo_comprobante=6,
        nro_comprobante=501,
        fecha_emision=date(2026, 6, 28),
        importe_total=124.20,
        cae="74000000000501",
        estado_arca="PROD",
    )
    db_session.add(factura)
    db_session.commit()

    # 1) Sin Nota de Crédito -> bloqueo 400, cero mutaciones
    snap_before = _snapshot_counts(db_session)
    with pytest.raises(HTTPException) as exc_arca:
        revertir_proceso(
            proceso_id=proceso_id,
            data=ProcesoRevertirRequest(motivo="Sin NC"),
            db=db_session,
            current_user=operador,
        )
    assert exc_arca.value.status_code == 400
    assert "nota de crédito" in exc_arca.value.detail.lower()
    assert _snapshot_counts(db_session) == snap_before

    # 2) Nota de Crédito parcial (50.00) -> sigue bloqueado
    nc_parcial = Factura(
        cobranza_id=None,
        origen="COBRANZA",
        punto_venta=1,
        tipo_comprobante=8,  # NC B
        nro_comprobante=901,
        fecha_emision=date(2026, 6, 29),
        comprobante_asociado_id=factura.id,
        comprobante_asociado_str="0001-00000501",
        importe_no_gravado=50.00,
        importe_total=50.00,
        cae="74000000000901",
        estado_arca="PROD",
    )
    db_session.add(nc_parcial)
    db_session.commit()

    with pytest.raises(HTTPException) as exc_partial:
        revertir_proceso(
            proceso_id=proceso_id,
            data=ProcesoRevertirRequest(motivo="NC parcial"),
            db=db_session,
            current_user=operador,
        )
    assert exc_partial.value.status_code == 400

    # 3) Nota de Crédito complementaria (74.20 -> total 124.20) -> habilita reversión
    nc_comp = Factura(
        cobranza_id=None,
        origen="COBRANZA",
        punto_venta=1,
        tipo_comprobante=8,
        nro_comprobante=902,
        fecha_emision=date(2026, 6, 30),
        comprobante_asociado_id=factura.id,
        comprobante_asociado_str="0001-00000501",
        importe_no_gravado=50.00,
        neto_gravado_21=20.00,
        iva_21=4.20,
        importe_total=74.20,
        cae="74000000000902",
        estado_arca="PROD",
    )
    db_session.add(nc_comp)
    db_session.commit()

    res_ok = revertir_proceso(
        proceso_id=proceso_id,
        data=ProcesoRevertirRequest(motivo="Anulada por NC completas"),
        db=db_session,
        current_user=operador,
    )
    assert res_ok["facturas_desvinculadas"] == 1
    assert len(res_ok["snapshot"]["facturas_desvinculadas"]) == 1

    # Factura y NCs preservadas con cobranza_id=None y backfill fiscal/receptor
    db_session.refresh(factura)
    assert factura.cobranza_id is None
    assert float(factura.importe_no_gravado) == pytest.approx(100.00)
    assert float(factura.neto_gravado_21) == pytest.approx(20.00)
    assert float(factura.iva_21) == pytest.approx(4.20)
    assert factura.cuit_cliente == dummy_cliente.cuil
    assert factura.razon_social_receptor == f"{dummy_cliente.apellido}, {dummy_cliente.nombre}"

    # Libro IVA Ventas y /emitidas siguen mostrando Factura y Notas de Crédito
    emitidas = get_facturas_emitidas(skip=0, limit=50, incluir_mock=True, db=db_session)
    nros_emitidos = {item["nro_comprobante"] for item in emitidas["items"]}
    assert {501, 901, 902}.issubset(nros_emitidos)

    libro_resp = descargar_libro_iva(fecha_desde=None, fecha_hasta=None, db=db_session)
    df_libro = pd.read_excel(io.BytesIO(libro_resp.body), sheet_name="Libro IVA Ventas")
    assert set(df_libro["Nro Comprobante"].tolist()) >= {501, 901, 902}
    row_501 = df_libro[df_libro["Nro Comprobante"] == 501].iloc[0]
    assert float(row_501["NO GRAVADO"]) == pytest.approx(100.00)
    assert float(row_501["GRAVADO"]) == pytest.approx(20.00)
    assert float(row_501["IVA"]) == pytest.approx(4.20)


def test_arca_proteccion_en_delete_y_put_cobranza(
    db_session, dummy_cliente, dummy_socio
):
    cartera = _create_cartera(db_session, dummy_socio, nombre="Cartera Cobranza CRUD ARCA")
    credito, cuotas = _create_credito_with_cuotas(
        db_session, dummy_cliente, cartera, id_externo="EXT-CRUD-ARCA"
    )
    operador = _create_user_with_role(
        db_session, "op_crud_arca@test.com", TipoRolEnum.OPERADOR_COBRANZAS
    )
    token = create_access_token({"sub": operador.email})
    req = _make_fake_request("POST", "/api/v1/cobranzas/individual", token=token)

    # Cobranza 1 para probar DELETE
    procesar_cobranza_individual(
        request=req,
        datos=CobranzaIndividual(
            identificador="CREDITO_ID",
            id_val=str(credito.id),
            monto=124.20,
            fecha_pago=date(2026, 6, 28),
        ),
        db=db_session,
        current_user=operador,
    )
    cobr1 = db_session.query(Cobranza).order_by(Cobranza.id.asc()).first()
    f1 = Factura(
        cobranza_id=cobr1.id,
        origen="COBRANZA",
        punto_venta=1,
        tipo_comprobante=6,
        nro_comprobante=601,
        fecha_emision=date(2026, 6, 28),
        importe_total=124.20,
        cae="74000000000601",
    )
    db_session.add(f1)
    db_session.commit()

    # DELETE y PUT rechazados con 400 cuando Factura está vigente
    with pytest.raises(HTTPException) as exc_del:
        delete_cobranza(cobranza_id=cobr1.id, db=db_session)
    assert exc_del.value.status_code == 400
    assert db_session.get(Cobranza, cobr1.id) is not None

    with pytest.raises(HTTPException) as exc_put:
        modificar_cobranza(
            cobranza_id=cobr1.id,
            datos=CobranzaIndividual(
                identificador="CREDITO_ID",
                id_val=str(credito.id),
                monto=50.00,
                fecha_pago=date(2026, 6, 28),
            ),
            db=db_session,
        )
    assert exc_put.value.status_code == 400
    assert db_session.get(Cobranza, cobr1.id) is not None

    # Emitir NC total para f1 -> DELETE permitido, desvincula cobranza_id y conserva Factura
    nc1 = Factura(
        cobranza_id=None,
        origen="COBRANZA",
        punto_venta=1,
        tipo_comprobante=8,
        nro_comprobante=910,
        fecha_emision=date(2026, 6, 29),
        comprobante_asociado_id=f1.id,
        importe_total=124.20,
        cae="74000000000910",
    )
    db_session.add(nc1)
    db_session.commit()

    res_del = delete_cobranza(cobranza_id=cobr1.id, db=db_session)
    assert res_del["status"] == "success"
    assert db_session.get(Cobranza, cobr1.id) is None
    db_session.refresh(f1)
    assert f1.cobranza_id is None

    # Cobranza 2 para probar PUT con NC
    procesar_cobranza_individual(
        request=req,
        datos=CobranzaIndividual(
            identificador="CREDITO_ID",
            id_val=str(credito.id),
            monto=124.20,
            fecha_pago=date(2026, 6, 28),
        ),
        db=db_session,
        current_user=operador,
    )
    cobr2 = db_session.query(Cobranza).order_by(Cobranza.id.desc()).first()
    f2 = Factura(
        cobranza_id=cobr2.id,
        origen="COBRANZA",
        punto_venta=1,
        tipo_comprobante=6,
        nro_comprobante=602,
        fecha_emision=date(2026, 6, 28),
        importe_total=124.20,
        cae="74000000000602",
    )
    db_session.add(f2)
    db_session.flush()
    nc2 = Factura(
        cobranza_id=None,
        origen="COBRANZA",
        punto_venta=1,
        tipo_comprobante=8,
        nro_comprobante=911,
        fecha_emision=date(2026, 6, 29),
        comprobante_asociado_id=f2.id,
        importe_total=124.20,
        cae="74000000000911",
    )
    db_session.add(nc2)
    db_session.commit()

    res_put = modificar_cobranza(
        cobranza_id=cobr2.id,
        datos=CobranzaIndividual(
            identificador="CREDITO_ID",
            id_val=str(credito.id),
            monto=100.00,
            fecha_pago=date(2026, 6, 28),
        ),
        db=db_session,
    )
    assert res_put["status"] == "success"
    db_session.refresh(f2)
    assert f2.cobranza_id is None


# ---------------------------------------------------------------------------
# 3. RECURSO Anticipos (linked, negative balance warning, zero sobrante, historical)
# ---------------------------------------------------------------------------


def test_recurso_anticipo_vinculado_y_advertencia_saldo_negativo(
    db_session, dummy_cliente, dummy_socio, dummy_cartera
):
    dummy_cartera.estado = EstadoCartera.COMPRADA
    db_session.commit()
    _create_credito_with_cuotas(
        db_session,
        dummy_cliente,
        dummy_cartera,
        id_externo="EXT-REC-ANT",
        cuotas_specs=[
            (1, date(2026, 6, 28), 100.00, 20.00, 4.20, EstadoCuota.PENDIENTE),
            (2, date(2026, 7, 28), 105.00, 15.00, 3.15, EstadoCuota.PENDIENTE),
        ],
    )
    operador = _create_user_with_role(
        db_session, "op_rec_ant@test.com", TipoRolEnum.OPERADOR_COBRANZAS
    )
    token = create_access_token({"sub": operador.email})
    req = _make_fake_request("POST", "/api/v1/cobranzas/recurso", token=token)

    # 1) RECURSO con sobrante > 0 (150.00 cubre cuota 1 de 124.20, sobra 25.80)
    res1 = procesar_cobranza_recurso(
        request=req,
        datos=CobranzaRecurso(
            identificador="PROVEEDOR_CUIT",
            id_val=dummy_socio.cuit,
            monto=150.00,
            fecha_pago=date(2026, 6, 28),
        ),
        db=db_session,
        current_user=operador,
    )
    p1_id = res1["proceso_id"]
    ant1 = db_session.query(AnticiposSinAplicar).filter_by(proceso_id=p1_id).one()
    assert float(ant1.monto) == pytest.approx(25.80)

    # Simular que otra operación consumió parte del anticipo (ej. -20.00)
    db_session.add(
        AnticiposSinAplicar(
            fecha=date(2026, 7, 1),
            socio_id=dummy_socio.id,
            monto=-20.00,
            proceso_id=None,
        )
    )
    db_session.commit()

    res_rev = revertir_proceso(
        proceso_id=p1_id,
        data=ProcesoRevertirRequest(motivo="Anulación recurso con consumo posterior"),
        db=db_session,
        current_user=operador,
    )
    assert res_rev["anticipos_revertidos"] == 1
    assert db_session.query(AnticiposSinAplicar).filter_by(proceso_id=p1_id).count() == 0
    assert any("negativo" in w.lower() for w in res_rev["warnings"])
    assert res_rev["snapshot"]["warnings"] == res_rev["warnings"]


def test_recurso_sobrante_cero_tracked_sin_warning_y_tiene_snapshot_false(
    db_session, dummy_cliente, dummy_socio, dummy_cartera
):
    dummy_cartera.estado = EstadoCartera.COMPRADA
    db_session.commit()
    _create_credito_with_cuotas(
        db_session,
        dummy_cliente,
        dummy_cartera,
        id_externo="EXT-REC-ZERO",
        cuotas_specs=[
            (1, date(2026, 6, 28), 100.00, 20.00, 4.20, EstadoCuota.PENDIENTE),
        ],
    )
    operador = _create_user_with_role(
        db_session, "op_rec_zero@test.com", TipoRolEnum.OPERADOR_COBRANZAS
    )
    token = create_access_token({"sub": operador.email})
    req = _make_fake_request("POST", "/api/v1/cobranzas/recurso", token=token)

    res = procesar_cobranza_recurso(
        request=req,
        datos=CobranzaRecurso(
            identificador="PROVEEDOR_CUIT",
            id_val=dummy_socio.cuit,
            monto=124.20,
            fecha_pago=date(2026, 6, 28),
        ),
        db=db_session,
        current_user=operador,
    )
    p_id = res["proceso_id"]
    proc = db_session.get(Proceso, p_id)
    assert isinstance(proc.snapshot_json, dict)
    assert proc.snapshot_json.get("recurso_anticipo_tracked") is True

    # Mientras COMPLETADO: Tiene Snapshot == False y /detalle sin advertencia histórica
    listado = {item["ID"]: item for item in get_procesos(db=db_session)}
    assert listado[p_id]["Tiene Snapshot"] is False

    detalle = get_proceso_detalle(proceso_id=p_id, db=db_session, current_user=operador)
    assert detalle["warnings"] == []

    res_rev = revertir_proceso(
        proceso_id=p_id,
        data=ProcesoRevertirRequest(motivo="Reversión exacta sin sobrante"),
        db=db_session,
        current_user=operador,
    )
    assert res_rev["warnings"] == []
    listado_post = {item["ID"]: item for item in get_procesos(db=db_session)}
    assert listado_post[p_id]["Tiene Snapshot"] is True


def test_recurso_historico_sin_vinculo_emite_warning_en_detalle_y_reversion(
    db_session, dummy_cliente, dummy_socio, dummy_cartera
):
    dummy_cartera.estado = EstadoCartera.COMPRADA
    db_session.commit()
    credito, cuotas = _create_credito_with_cuotas(
        db_session, dummy_cliente, dummy_cartera, id_externo="EXT-REC-HIST"
    )
    proc_hist = Proceso(
        tipo=TipoProcesoEnum.RECURSO.value,
        estado=EstadoProcesoEnum.COMPLETADO.value,
        descripcion=f"PROVEEDOR_CUIT: {dummy_socio.cuit}",
        snapshot_json=None,
    )
    db_session.add(proc_hist)
    db_session.flush()
    db_session.add(
        Cobranza(
            cuota_id=cuotas[0].id,
            proceso_id=proc_hist.id,
            tipo_cobranza=TipoCobranzaEnum.RECURSO.value,
            capital=100.0,
            interes=20.0,
            iva=4.20,
            fecha=date(2026, 6, 28),
        )
    )
    db_session.commit()

    operador = _create_user_with_role(
        db_session, "op_rec_hist@test.com", TipoRolEnum.OPERADOR_COBRANZAS
    )
    detalle = get_proceso_detalle(proceso_id=proc_hist.id, db=db_session, current_user=operador)
    assert any("histórico sin vínculo" in w.lower() for w in detalle["warnings"])

    res_rev = revertir_proceso(
        proceso_id=proc_hist.id,
        data=ProcesoRevertirRequest(motivo="Reversión histórica"),
        db=db_session,
        current_user=operador,
    )
    assert any("histórico sin vínculo" in w.lower() for w in res_rev["warnings"])
    assert any("histórico sin vínculo" in w.lower() for w in res_rev["snapshot"]["warnings"])


# ---------------------------------------------------------------------------
# 4. Endpoints (/procesos, /detalle, /export, PUT, DELETE), RBAC & Schema Idempotency
# ---------------------------------------------------------------------------


def test_procesos_listado_detalle_legacy_y_export_xlsx(
    db_session, dummy_cliente, dummy_socio
):
    cartera = _create_cartera(db_session, dummy_socio, nombre="Cartera Export")
    credito, cuotas = _create_credito_with_cuotas(
        db_session, dummy_cliente, cartera, id_externo="EXT-EXP-1"
    )
    operador = _create_user_with_role(
        db_session, "op_export@test.com", TipoRolEnum.OPERADOR_COBRANZAS
    )
    token = create_access_token({"sub": operador.email})
    req = _make_fake_request("POST", "/api/v1/cobranzas/individual", token=token)

    res_cob = procesar_cobranza_individual(
        request=req,
        datos=CobranzaIndividual(
            identificador="CREDITO_ID",
            id_val=str(credito.id),
            monto=124.20,
            fecha_pago=date(2026, 6, 28),
        ),
        db=db_session,
        current_user=operador,
    )
    p_comp = res_cob["proceso_id"]
    revertir_proceso(
        proceso_id=p_comp,
        data=ProcesoRevertirRequest(motivo="Para exportar"),
        db=db_session,
        current_user=operador,
    )

    # Proceso REVERTIDO legacy sin snapshot_json (con usuario_reversion_id para verificar fallback de nombre)
    p_legacy_rev = Proceso(
        tipo=TipoProcesoEnum.INDIVIDUAL.value,
        estado=EstadoProcesoEnum.REVERTIDO.value,
        descripcion="Legacy revertido",
        motivo_reversion="Motivo histórico",
        usuario_reversion_id=operador.id,
        snapshot_json=None,
    )
    # Proceso PROCESANDO y LIQUIDACIONES_MASIVAS -> detalle/export deben dar 400
    p_proc = Proceso(
        tipo=TipoProcesoEnum.MASIVO_CSV.value,
        estado=EstadoProcesoEnum.PROCESANDO.value,
        descripcion="En curso",
    )
    p_liq = Proceso(
        tipo=TipoProcesoEnum.LIQUIDACIONES_MASIVAS.value,
        estado=EstadoProcesoEnum.PENDIENTE.value,
        descripcion="Liquidación",
    )
    db_session.add_all([p_legacy_rev, p_proc, p_liq])
    db_session.commit()

    listado = {item["ID"]: item for item in get_procesos(db=db_session)}
    assert listado[p_comp]["Estado"] == "REVERTIDO"
    assert listado[p_comp]["Total"] == pytest.approx(124.20)
    assert listado[p_comp]["Fecha Emision Min"] == "2026-06-28"
    assert listado[p_comp]["Fecha Emision Max"] == "2026-06-28"
    assert listado[p_comp]["Motivo Reversión"] == "Para exportar"
    assert listado[p_comp]["Usuario Reversión"] == operador.nombre_completo
    assert listado[p_comp]["Tiene Snapshot"] is True
    assert listado[p_legacy_rev.id]["Tiene Snapshot"] is False
    assert listado[p_legacy_rev.id]["Usuario Reversión"] == operador.nombre_completo

    # Detalle en REVERTIDO con snapshot
    det_rev = get_proceso_detalle(proceso_id=p_comp, db=db_session, current_user=operador)
    assert det_rev["puede_revertir"] is False
    assert len(det_rev["snapshot"]["items"]) == 1
    assert det_rev["snapshot"]["auditoria_reversion"]["usuario_nombre"] == operador.nombre_completo

    # Detalle en REVERTIDO legacy sin snapshot
    det_leg = get_proceso_detalle(proceso_id=p_legacy_rev.id, db=db_session, current_user=operador)
    assert det_leg["snapshot"]["items"] == []
    assert det_leg["snapshot"]["auditoria_reversion"]["usuario_nombre"] == operador.nombre_completo
    assert any("sin snapshot" in w.lower() for w in det_leg["warnings"])

    # 400 en PROCESANDO y LIQUIDACIONES_*
    for bad_id in (p_proc.id, p_liq.id):
        with pytest.raises(HTTPException) as exc_det:
            get_proceso_detalle(proceso_id=bad_id, db=db_session, current_user=operador)
        assert exc_det.value.status_code == 400
        with pytest.raises(HTTPException) as exc_exp:
            export_proceso_snapshot(proceso_id=bad_id, db=db_session, current_user=operador)
        assert exc_exp.value.status_code == 400

    # Export .xlsx válido con hojas "Resumen y Auditoría" y "Detalle del Lote"
    resp_xlsx = export_proceso_snapshot(proceso_id=p_comp, db=db_session, current_user=operador)
    assert "attachment" in resp_xlsx.headers.get("content-disposition", "").lower()
    wb = openpyxl.load_workbook(io.BytesIO(resp_xlsx.body))
    assert "Resumen y Auditoría" in wb.sheetnames
    assert "Detalle del Lote" in wb.sheetnames
    ws_det = wb["Detalle del Lote"]
    assert ws_det.max_row >= 2


def test_rbac_revertir_proceso_todos_los_roles(db_session):
    allowed = [
        TipoRolEnum.ADMINISTRADOR,
        TipoRolEnum.GERENTE,
        TipoRolEnum.OPERADOR_COBRANZAS,
    ]
    denied = [
        TipoRolEnum.OFICIAL_CREDITO,
        TipoRolEnum.RESPONSABLE_FINANZAS,
        TipoRolEnum.OPERADOR_INVERSIONES,
        TipoRolEnum.AUDITOR,
    ]
    role_dep = require_role(allowed)
    path = "/api/v1/procesos/1/revertir"

    for r in allowed:
        user = _create_user_with_role(db_session, f"allow_{r.name.lower()}@test.com", r)
        tok = create_access_token({"sub": user.email})
        req = _make_fake_request("POST", path, token=tok, json_body={"motivo": "Test"})
        resolved = _run_coro_sync(enforce_rbac(req, db=db_session))
        assert resolved.id == user.id
        assert role_dep(current_user=user).id == user.id

    for r in denied:
        user = _create_user_with_role(db_session, f"deny_{r.name.lower()}@test.com", r)
        tok = create_access_token({"sub": user.email})
        req = _make_fake_request("POST", path, token=tok, json_body={"motivo": "Test"})
        with pytest.raises(HTTPException) as exc_rbac:
            _run_coro_sync(enforce_rbac(req, db=db_session))
        assert exc_rbac.value.status_code == 403

        with pytest.raises(HTTPException) as exc_dep:
            role_dep(current_user=user)
        assert exc_dep.value.status_code == 403


def test_put_y_delete_proceso_restricciones(db_session, dummy_cliente, dummy_socio):
    cartera = _create_cartera(db_session, dummy_socio, nombre="Cartera Put Del")
    credito, cuotas = _create_credito_with_cuotas(
        db_session, dummy_cliente, cartera, id_externo="EXT-PD-1"
    )

    p_comp = Proceso(
        tipo=TipoProcesoEnum.INDIVIDUAL.value,
        estado=EstadoProcesoEnum.COMPLETADO.value,
        descripcion="Original",
    )
    p_rev = Proceso(
        tipo=TipoProcesoEnum.INDIVIDUAL.value,
        estado=EstadoProcesoEnum.REVERTIDO.value,
        descripcion="Revertido",
    )
    p_fall = Proceso(
        tipo=TipoProcesoEnum.MASIVO_CSV.value,
        estado=EstadoProcesoEnum.FALLIDO.value,
        descripcion="Fallido",
    )
    p_pend_vacio = Proceso(
        tipo=TipoProcesoEnum.MASIVO_CSV.value,
        estado=EstadoProcesoEnum.PENDIENTE.value,
        descripcion="Pendiente vacío",
    )
    p_pend_con_cob = Proceso(
        tipo=TipoProcesoEnum.MASIVO_CSV.value,
        estado=EstadoProcesoEnum.PENDIENTE.value,
        descripcion="Pendiente con cobranza",
    )
    p_liq_pend = Proceso(
        tipo=TipoProcesoEnum.LIQUIDACIONES_MASIVAS.value,
        estado=EstadoProcesoEnum.PENDIENTE.value,
        descripcion="Liq pendiente",
    )
    db_session.add_all([p_comp, p_rev, p_fall, p_pend_vacio, p_pend_con_cob, p_liq_pend])
    db_session.flush()

    db_session.add(
        Cobranza(
            cuota_id=cuotas[0].id,
            proceso_id=p_pend_con_cob.id,
            tipo_cobranza=TipoCobranzaEnum.COMUN.value,
            capital=10.0,
            interes=0.0,
            iva=0.0,
            fecha=date(2026, 6, 28),
        )
    )
    db_session.add(
        LiquidacionCuotaCedida(
            cuota_id=cuotas[1].id,
            cartera_id=cartera.id,
            proceso_id=p_liq_pend.id,
            tipo_liquidacion=TipoLiquidacionEnum.NORMAL.value,
            capital=105.0,
            interes=15.0,
            iva=3.15,
            cancelada=False,
        )
    )
    db_session.commit()

    # PUT permite actualizar descripción (con estado omitido o igual)
    update_proceso(p_comp.id, ProcesoUpdate(descripcion="Nueva desc"), db=db_session)
    db_session.refresh(p_comp)
    assert p_comp.descripcion == "Nueva desc"

    update_proceso(p_comp.id, ProcesoUpdate(estado="COMPLETADO", descripcion="Desc 2"), db=db_session)
    db_session.refresh(p_comp)
    assert p_comp.descripcion == "Desc 2"

    # PUT rechaza cambio libre de estado (400)
    with pytest.raises(HTTPException) as exc_put:
        update_proceso(p_comp.id, ProcesoUpdate(estado="REVERTIDO", descripcion="X"), db=db_session)
    assert exc_put.value.status_code == 400

    # DELETE rechaza COMPLETADO, REVERTIDO y PENDIENTE no vacío
    for blocked_id in (p_comp.id, p_rev.id, p_pend_con_cob.id):
        with pytest.raises(HTTPException) as exc_del:
            delete_proceso(proceso_id=blocked_id, db=db_session)
        assert exc_del.value.status_code == 400

    # DELETE permite FALLIDO, PENDIENTE vacío y LIQUIDACIONES_* PENDIENTE
    for allowed_id in (p_fall.id, p_pend_vacio.id, p_liq_pend.id):
        res_del = delete_proceso(proceso_id=allowed_id, db=db_session)
        assert res_del["status"] == "success"
        assert db_session.get(Proceso, allowed_id) is None


def test_ensure_procesos_y_socios_anticipos_schema_idempotentes():
    eng = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    with eng.begin() as conn:
        conn.execute(
            text(
                """
                CREATE TABLE procesos (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    tipo VARCHAR(50) NOT NULL,
                    estado VARCHAR(50) NOT NULL,
                    descripcion VARCHAR(255),
                    fecha_ejecucion DATETIME NOT NULL
                )
                """
            )
        )
        conn.execute(
            text(
                """
                CREATE TABLE anticipos_socios (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    fecha DATE NOT NULL,
                    socio_id INTEGER NOT NULL,
                    monto NUMERIC(15, 2) NOT NULL
                )
                """
            )
        )

    # Primera ejecución agrega columnas e índices
    ensure_procesos_schema(eng)
    ensure_socios_anticipos_schema(eng)
    # Segunda ejecución es completamente idempotente
    ensure_procesos_schema(eng)
    ensure_socios_anticipos_schema(eng)

    insp = inspect(eng)
    proc_cols = {c["name"] for c in insp.get_columns("procesos")}
    for expected in (
        "total_capital",
        "total_interes",
        "total_iva",
        "total_general",
        "fecha_cobro_min",
        "fecha_cobro_max",
        "motivo_reversion",
        "usuario_reversion_id",
        "fecha_reversion",
        "snapshot_json",
    ):
        assert expected in proc_cols

    ant_cols = {c["name"] for c in insp.get_columns("anticipos_socios")}
    assert "proceso_id" in ant_cols
    ant_idx = {idx["name"] for idx in insp.get_indexes("anticipos_socios")}
    assert "ix_anticipos_socios_proceso_id" in ant_idx


def test_arca_tolerancia_precision_float_0_01(db_session, dummy_cliente, dummy_socio):
    """
    Verifica tolerancia de redondeo a 2 decimales (0.01) cuando 100.00 - (50.00 + 49.99)
    en punto flotante binario da > 0.01: debe habilitar reversión de lote, DELETE y PUT.
    """
    cartera = _create_cartera(db_session, dummy_socio, nombre="Cartera ARCA Float Tol")
    credito, cuotas = _create_credito_with_cuotas(
        db_session,
        dummy_cliente,
        cartera,
        id_externo="EXT-ARCA-TOL",
        cuotas_specs=[
            (1, date(2026, 6, 28), 300.00, 0.00, 0.00, EstadoCuota.PENDIENTE),
        ],
    )
    operador = _create_user_with_role(
        db_session, "op_arca_tol@test.com", TipoRolEnum.OPERADOR_COBRANZAS
    )

    def _seed_cob_with_split_nc(nro_base: int) -> tuple[Proceso, Cobranza, Factura]:
        proc = Proceso(
            tipo=TipoProcesoEnum.INDIVIDUAL.value,
            estado=EstadoProcesoEnum.COMPLETADO.value,
            descripcion=f"Lote tol {nro_base}",
        )
        db_session.add(proc)
        db_session.flush()
        cobr = Cobranza(
            cuota_id=cuotas[0].id,
            proceso_id=proc.id,
            tipo_cobranza=TipoCobranzaEnum.COMUN.value,
            capital=100.00,
            interes=0.00,
            iva=0.00,
            fecha=date(2026, 6, 28),
        )
        db_session.add(cobr)
        db_session.flush()
        f = Factura(
            cobranza_id=cobr.id,
            origen="COBRANZA",
            punto_venta=1,
            tipo_comprobante=6,
            nro_comprobante=nro_base,
            fecha_emision=date(2026, 6, 28),
            importe_total=100.00,
            cae=f"74000000000{nro_base}",
        )
        db_session.add(f)
        db_session.flush()
        for offset, amt in enumerate((50.00, 49.99), start=1):
            db_session.add(
                Factura(
                    cobranza_id=None,
                    origen="COBRANZA",
                    punto_venta=1,
                    tipo_comprobante=8,
                    nro_comprobante=nro_base * 10 + offset,
                    fecha_emision=date(2026, 6, 29),
                    comprobante_asociado_id=f.id,
                    importe_total=amt,
                    cae=f"740000000{nro_base}{offset}",
                )
            )
        db_session.commit()
        return proc, cobr, f

    # 1) Reversión de lote
    p_batch, _, f_batch = _seed_cob_with_split_nc(701)
    res_rev = revertir_proceso(
        proceso_id=p_batch.id,
        data=ProcesoRevertirRequest(motivo="Tolerancia 0.01 lote"),
        db=db_session,
        current_user=operador,
    )
    assert res_rev["facturas_desvinculadas"] == 1
    db_session.refresh(f_batch)
    assert f_batch.cobranza_id is None

    # 2) DELETE /api/v1/cobranzas/{id}
    _, cob_del, f_del = _seed_cob_with_split_nc(702)
    res_del = delete_cobranza(cobranza_id=cob_del.id, db=db_session)
    assert res_del["status"] == "success"
    db_session.refresh(f_del)
    assert f_del.cobranza_id is None

    # 3) PUT /api/v1/cobranzas/{id}
    _, cob_put, f_put = _seed_cob_with_split_nc(703)
    res_put = modificar_cobranza(
        cobranza_id=cob_put.id,
        datos=CobranzaIndividual(
            identificador="CREDITO_ID",
            id_val=str(credito.id),
            monto=80.00,
            fecha_pago=date(2026, 6, 28),
        ),
        db=db_session,
    )
    assert res_put["status"] == "success"
    db_session.refresh(f_put)
    assert f_put.cobranza_id is None


def test_reversion_concurrente_sqlite_race(tmp_path):
    """
    Verifica que dos hilos concurrentes revirtiendo el mismo proceso contra SQLite
    (archivo en disco) produzcan exactamente un éxito y un HTTP 400 sin sobrescribir auditoría.
    """
    db_path = tmp_path / "concurrent_reversion.db"
    eng = create_engine(
        f"sqlite:///{db_path}",
        connect_args={"check_same_thread": False, "timeout": 30},
    )

    @event.listens_for(eng, "connect")
    def _set_sqlite_pragma(dbapi_conn, _conn_rec):
        cur = dbapi_conn.cursor()
        cur.execute("PRAGMA foreign_keys=ON")
        cur.close()

    Base.metadata.create_all(bind=eng)
    LocalSession = sessionmaker(autocommit=False, autoflush=False, bind=eng)

    seed_db = LocalSession()
    try:
        rol = Rol(nombre=TipoRolEnum.OPERADOR_COBRANZAS, descripcion="Operador")
        seed_db.add(rol)
        seed_db.flush()
        u1 = Usuario(
            email="race_u1@test.com",
            hashed_password="pwd",
            nombre_completo="Operador Uno",
            rol_id=rol.id,
            is_active=True,
        )
        u2 = Usuario(
            email="race_u2@test.com",
            hashed_password="pwd",
            nombre_completo="Operador Dos",
            rol_id=rol.id,
            is_active=True,
        )
        cliente = Cliente(
            cuil="20999999999",
            documento="99999999",
            nombre="Juan",
            apellido="Perez",
            fecha_nacimiento=date(1990, 1, 1),
            estado=EstadoClienteEnum.ACTIVO,
        )
        socio = SocioComercial(
            razon_social="Socio Race",
            cuit="30111111118",
        )
        seed_db.add_all([u1, u2, cliente, socio])
        seed_db.flush()

        cartera = Cartera(
            nombre="Cartera Race",
            fecha_compra=date(2026, 4, 1),
            socio_id=socio.id,
            iva=True,
            recurso=False,
            tna_descuento=0.45,
            tipo_operacion=TipoOperacionCartera.COMPRA,
            estado=EstadoCartera.COMPRADA,
        )
        seed_db.add(cartera)
        seed_db.flush()

        credito = Credito(
            cliente_cuil=cliente.cuil,
            cartera_id=cartera.id,
            id_externo="EXT-RACE-1",
            capital=100.00,
            tna_c_iva=0.60,
            plazo=1,
            fecha_emision=date(2026, 4, 10),
            tipo_credito=TipoCredito.FRANCES,
            dia_vencimiento=28,
            estado=EstadoCredito.CANCELADO,
        )
        seed_db.add(credito)
        seed_db.flush()

        cuota = Cuota(
            credito_id=credito.id,
            nro_cuota=1,
            fecha_vencimiento=date(2099, 6, 28),
            capital=100.00,
            interes=20.00,
            iva=4.20,
            estado=EstadoCuota.CANCELADA,
        )
        seed_db.add(cuota)
        seed_db.flush()

        proc = Proceso(
            tipo=TipoProcesoEnum.INDIVIDUAL.value,
            estado=EstadoProcesoEnum.COMPLETADO.value,
            descripcion="Proceso Race",
        )
        seed_db.add(proc)
        seed_db.flush()

        cobr = Cobranza(
            cuota_id=cuota.id,
            proceso_id=proc.id,
            tipo_cobranza=TipoCobranzaEnum.COMUN.value,
            capital=100.00,
            interes=20.00,
            iva=4.20,
            fecha=date(2026, 6, 28),
        )
        seed_db.add(cobr)
        seed_db.commit()

        proceso_id = proc.id
        workers_spec = [
            (u1.id, "Motivo hilo 1"),
            (u2.id, "Motivo hilo 2"),
        ]
    finally:
        seed_db.close()

    barrier = threading.Barrier(2)
    results: list[tuple[int, str, object]] = []
    results_lock = threading.Lock()

    def _worker(user_id: int, motivo: str):
        db = LocalSession()
        try:
            user = db.get(Usuario, user_id)
            barrier.wait(timeout=10)
            res = revertir_proceso(
                proceso_id=proceso_id,
                data=ProcesoRevertirRequest(motivo=motivo),
                db=db,
                current_user=user,
            )
            with results_lock:
                results.append((user_id, "ok", res))
        except HTTPException as exc:
            with results_lock:
                results.append((user_id, "http_error", exc))
        finally:
            db.close()

    threads = [threading.Thread(target=_worker, args=spec) for spec in workers_spec]
    for t in threads:
        t.start()
    for t in threads:
        t.join(timeout=20)

    try:
        assert len(results) == 2
        oks = [r for r in results if r[1] == "ok"]
        errs = [r for r in results if r[1] == "http_error"]
        assert len(oks) == 1
        assert len(errs) == 1
        assert errs[0][2].status_code == 400
        assert "ya fue revertido" in errs[0][2].detail.lower()

        winner_uid = oks[0][0]
        winner_motivo = dict(workers_spec)[winner_uid]

        verify_db = LocalSession()
        try:
            proc_final = verify_db.get(Proceso, proceso_id)
            assert proc_final.estado == EstadoProcesoEnum.REVERTIDO
            assert proc_final.usuario_reversion_id == winner_uid
            assert proc_final.motivo_reversion == winner_motivo
            assert verify_db.query(Cobranza).filter(Cobranza.proceso_id == proceso_id).count() == 0
        finally:
            verify_db.close()
    finally:
        eng.dispose()


def test_rbac_lectura_procesos_oficial_credito_y_responsable_finanzas(
    db_session, dummy_cliente, dummy_socio
):
    """
    Verifica mediante enforce_rbac que Oficial de Crédito y Responsable de Finanzas
    tienen lectura (GET /api/v1/procesos, /detalle, /export) pero siguen bloqueados (403)
    en POST /revertir, PUT y DELETE.
    """
    cartera = _create_cartera(db_session, dummy_socio, nombre="Cartera RBAC Read")
    _, cuotas = _create_credito_with_cuotas(
        db_session, dummy_cliente, cartera, id_externo="EXT-RBAC-READ"
    )
    proc = Proceso(
        tipo=TipoProcesoEnum.INDIVIDUAL.value,
        estado=EstadoProcesoEnum.COMPLETADO.value,
        descripcion="Proceso lectura RBAC",
    )
    db_session.add(proc)
    db_session.flush()
    db_session.add(
        Cobranza(
            cuota_id=cuotas[0].id,
            proceso_id=proc.id,
            tipo_cobranza=TipoCobranzaEnum.COMUN.value,
            capital=100.00,
            interes=20.00,
            iva=4.20,
            fecha=date(2026, 6, 28),
        )
    )
    db_session.commit()

    read_roles = [TipoRolEnum.AUDITOR, TipoRolEnum.RESPONSABLE_FINANZAS]
    for rol_enum in read_roles:
        user = _create_user_with_role(
            db_session, f"read_{rol_enum.name.lower()}@test.com", rol_enum
        )
        tok = create_access_token({"sub": user.email})

        # Lecturas permitidas vía enforce_rbac + ejecución de handlers
        for get_path in (
            "/api/v1/procesos",
            f"/api/v1/procesos/{proc.id}/detalle",
            f"/api/v1/procesos/{proc.id}/export",
        ):
            req_get = _make_fake_request("GET", get_path, token=tok)
            resolved = _run_coro_sync(enforce_rbac(req_get, db=db_session))
            assert resolved.id == user.id

        assert any(item["ID"] == proc.id for item in get_procesos(db=db_session))
        assert get_proceso_detalle(proceso_id=proc.id, db=db_session, current_user=user)["proceso_id"] == proc.id
        exp_resp = export_proceso_snapshot(proceso_id=proc.id, db=db_session, current_user=user)
        assert exp_resp.status_code == 200

        # Escrituras sobre procesos de cobranza bloqueadas con 403
        for method, write_path, body in (
            ("POST", f"/api/v1/procesos/{proc.id}/revertir", {"motivo": "No permitido"}),
            ("PUT", f"/api/v1/procesos/{proc.id}", {"descripcion": "No permitido"}),
            ("DELETE", f"/api/v1/procesos/{proc.id}", None),
        ):
            req_write = _make_fake_request(method, write_path, token=tok, json_body=body)
            with pytest.raises(HTTPException) as exc_403:
                _run_coro_sync(enforce_rbac(req_write, db=db_session))
            assert exc_403.value.status_code == 403

    # Oficial de Crédito no tiene acceso a Cobranzas / Procesos de Cobranza (403 en lectura y escritura)
    oficial_user = _create_user_with_role(
        db_session, "oficial_no_procesos@test.com", TipoRolEnum.OFICIAL_CREDITO
    )
    oficial_tok = create_access_token({"sub": oficial_user.email})
    for method, blocked_path, body in (
        ("GET", "/api/v1/procesos", None),
        ("GET", f"/api/v1/procesos/{proc.id}/detalle", None),
        ("GET", f"/api/v1/procesos/{proc.id}/export", None),
        ("POST", f"/api/v1/procesos/{proc.id}/revertir", {"motivo": "No permitido"}),
        ("PUT", f"/api/v1/procesos/{proc.id}", {"descripcion": "No permitido"}),
        ("DELETE", f"/api/v1/procesos/{proc.id}", None),
    ):
        req_blk = _make_fake_request(method, blocked_path, token=oficial_tok, json_body=body)
        with pytest.raises(HTTPException) as exc_ofi:
            _run_coro_sync(enforce_rbac(req_blk, db=db_session))
        assert exc_ofi.value.status_code == 403
