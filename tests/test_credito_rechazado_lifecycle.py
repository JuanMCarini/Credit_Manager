import io
from datetime import date, datetime, timedelta
from decimal import Decimal
from types import SimpleNamespace

import pandas as pd
import pytest
from fastapi import HTTPException, UploadFile
from sqlalchemy import text
from starlette.datastructures import Headers

from src.api.dependencies.auth import create_access_token
from src.database import get_db
from src.database.models import (
    Cartera,
    Cliente,
    Cobranza,
    Credito,
    Cuota,
    DocumentoLegajo,
    EstadoCartera,
    EstadoClienteEnum,
    EstadoComisionEnum,
    EstadoCredito,
    EstadoCuota,
    EstadoCuotaCedida,
    HistorialEstadoCliente,
    HistorialEstadoCredito,
    LiquidacionCuotaCedida,
    OperacionCartera,
    Penalty,
    PoliticaCrediticia,
    Rol,
    SexoEnum,
    SocioComercial,
    TasaYComision,
    TipoCobranzaEnum,
    TipoCredito,
    TipoInteres,
    TipoLiquidacionEnum,
    TipoOperacionCartera,
    TipoRolEnum,
    Transferencia,
    Usuario,
)


def _can_create_loopback_socketpair() -> bool:
    import socket

    lsock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        lsock.bind(("127.0.0.1", 0))
        lsock.listen(1)
        lsock.settimeout(0.05)
        addr, port = lsock.getsockname()[:2]
        csock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        try:
            csock.settimeout(0.05)
            csock.connect((addr, port))
            ssock, _ = lsock.accept()
            ssock.close()
            return True
        except OSError:
            return False
        finally:
            csock.close()
    except OSError:
        return False
    finally:
        lsock.close()


def _run_coro_sync(coro):
    """Ejecuta una corrutina sin event loop (evita socketpair en sandbox de Windows)."""
    try:
        while True:
            coro.send(None)
    except StopIteration as stop:
        return stop.value


class _NonClosingSessionProxy:
    def __init__(self, session):
        self._session = session

    def close(self):
        pass

    def __getattr__(self, name):
        return getattr(self._session, name)


@pytest.fixture
def admin_user(db_session):
    rol = db_session.query(Rol).filter(Rol.nombre == TipoRolEnum.ADMINISTRADOR).first()
    if not rol:
        rol = Rol(nombre=TipoRolEnum.ADMINISTRADOR)
        db_session.add(rol)
        db_session.flush()

    user = db_session.query(Usuario).filter(Usuario.email == "rechazo_tester@test.com").first()
    if not user:
        user = Usuario(
            email="rechazo_tester@test.com",
            hashed_password="fakehash",
            nombre_completo="Tester Rechazo",
            rol_id=rol.id,
            is_active=True,
        )
        db_session.add(user)
        db_session.commit()
    return user


def _make_cliente(db_session, cuil: str, dni: str, estado=EstadoClienteEnum.ACTIVO) -> Cliente:
    cli = Cliente(
        cuil=cuil,
        documento=dni,
        apellido="Apellido",
        nombre="Nombre",
        fecha_nacimiento=date(1990, 5, 10),
        fecha_ingreso=date(2020, 1, 1),
        sexo=SexoEnum.MASCULINO,
        estado=estado,
    )
    db_session.add(cli)
    db_session.flush()
    return cli


def _make_credit_with_cuotas(
    db_session,
    cliente: Cliente,
    *,
    estado: EstadoCredito = EstadoCredito.ACTIVO,
    capital: float = 10000.0,
    tna_c_iva: float = 0.60,
    plazo: int = 2,
    fecha_emision: date | None = None,
    socio_originador_id: int | None = None,
    cartera_id: int | None = None,
    comision_id: int | None = None,
    id_externo: str | None = None,
    due_dates: list[date] | None = None,
    cuota_estados: list[EstadoCuota] | None = None,
    with_transfer_and_doc: bool = False,
    tmp_path=None,
) -> tuple[Credito, list[Cuota]]:
    fecha_emision = fecha_emision or (date.today() - timedelta(days=45))
    cred = Credito(
        cliente_cuil=cliente.cuil,
        socio_originador_id=socio_originador_id,
        cartera_id=cartera_id,
        comision_id=comision_id,
        id_externo=id_externo,
        capital=capital,
        tna_c_iva=tna_c_iva,
        plazo=plazo,
        fecha_emision=fecha_emision,
        estado=estado,
        tipo_credito=TipoCredito.FRANCES,
        dia_vencimiento=28,
    )
    db_session.add(cred)
    db_session.flush()

    if due_dates is None:
        due_dates = [
            date.today() - timedelta(days=15),
            date.today() + timedelta(days=30),
        ][:plazo]
        while len(due_dates) < plazo:
            due_dates.append(date.today() + timedelta(days=30 * len(due_dates)))

    cuotas = []
    cap_per = round(capital / len(due_dates), 2)
    for idx, fv in enumerate(due_dates, start=1):
        est = (
            cuota_estados[idx - 1]
            if cuota_estados and idx - 1 < len(cuota_estados)
            else (EstadoCuota.MOROSA if fv < date.today() else EstadoCuota.PENDIENTE)
        )
        cuota = Cuota(
            credito_id=cred.id,
            nro_cuota=idx,
            fecha_vencimiento=fv,
            capital=cap_per,
            interes=500.0,
            iva=105.0,
            estado=est,
        )
        db_session.add(cuota)
        cuotas.append(cuota)
    db_session.flush()

    if with_transfer_and_doc:
        transf = Transferencia(
            cbu="0110285930028521696929",
            monto=capital,
            cuit=cliente.cuil,
            credito_id=cred.id,
            razon_social="Nombre Apellido",
        )
        db_session.add(transf)
        db_session.flush()

        file_path = (tmp_path / f"{cred.id}_comprobante.pdf") if tmp_path else f"/tmp/{cred.id}_comprobante.pdf"
        if tmp_path:
            file_path.write_bytes(b"%PDF-1.4 hist")
        doc = DocumentoLegajo(
            credito_id=cred.id,
            nombre_archivo="comprobante.pdf",
            ruta_archivo=str(file_path),
            tipo_archivo="application/pdf",
            transferencia_id=transf.id,
        )
        db_session.add(doc)
        db_session.flush()

    db_session.commit()
    return cred, cuotas


def _call_patch_estado(db_session, admin_user, credito_id: int, estado: str, motivo: str | None):
    if _can_create_loopback_socketpair():
        from fastapi.testclient import TestClient
        from src.api.main import app

        app.dependency_overrides[get_db] = lambda: db_session
        token = create_access_token({"sub": admin_user.email})
        headers = {"Authorization": f"Bearer {token}"}
        try:
            with TestClient(app) as client:
                resp = client.patch(
                    f"/api/v1/creditos/{credito_id}/estado",
                    json={"estado": estado, "motivo": motivo},
                    headers=headers,
                )
            return resp.status_code, resp.json()
        finally:
            app.dependency_overrides.clear()
    else:
        from src.api.routes.creditos import update_credito_estado
        from src.api.schemas.creditos import CreditoEstadoUpdate

        try:
            body = update_credito_estado(
                credito_id=credito_id,
                data=CreditoEstadoUpdate(estado=estado, motivo=motivo),
                db=db_session,
                current_user=admin_user,
            )
            return 200, body
        except HTTPException as exc:
            return exc.status_code, {"detail": exc.detail}


# =============================================================================
# R1: Eligibility, Mandatory Motivo, Preserved Schedule/Docs, Client Cascade, Reversibility
# =============================================================================


@pytest.mark.parametrize("bad_motivo", [None, "", "   \t\n  "])
def test_r1_rechazado_requires_non_empty_motivo(db_session, admin_user, dummy_cliente, bad_motivo):
    cred, cuotas = _make_credit_with_cuotas(db_session, dummy_cliente, estado=EstadoCredito.ACTIVO)
    status_code, payload = _call_patch_estado(db_session, admin_user, cred.id, "RECHAZADO", bad_motivo)

    assert status_code == 400
    assert "motivo" in payload["detail"].lower()

    db_session.refresh(cred)
    assert cred.estado == EstadoCredito.ACTIVO
    for c in cuotas:
        db_session.refresh(c)
        assert c.estado != EstadoCuota.ANULADA


@pytest.mark.parametrize(
    "estado_origen",
    [
        EstadoCredito.APROBADO,
        EstadoCredito.FIRMADO,
        EstadoCredito.ACTIVO,
        EstadoCredito.MOROSO,
        EstadoCredito.INCOBRABLE,
        EstadoCredito.CANCELADO,
    ],
)
def test_r1_rechazado_allowed_from_any_state_without_movements_preserves_audit_and_schedule(
    db_session, admin_user, dummy_cliente, tmp_path, estado_origen
):
    cred, cuotas = _make_credit_with_cuotas(
        db_session,
        dummy_cliente,
        estado=estado_origen,
        capital=12000.0,
        with_transfer_and_doc=True,
        tmp_path=tmp_path,
    )
    original_schedule = [
        (c.nro_cuota, float(c.capital), float(c.interes), float(c.iva), c.fecha_vencimiento)
        for c in cuotas
    ]

    status_code, body = _call_patch_estado(
        db_session, admin_user, cred.id, "RECHAZADO", f"Rechazo desde {estado_origen.value}"
    )
    assert status_code == 200
    assert body["status"] == "success"

    db_session.refresh(cred)
    assert cred.estado == EstadoCredito.RECHAZADO

    cuotas_after = db_session.query(Cuota).filter_by(credito_id=cred.id).order_by(Cuota.nro_cuota).all()
    assert len(cuotas_after) == len(original_schedule)
    for c, orig in zip(cuotas_after, original_schedule):
        assert c.estado == EstadoCuota.ANULADA
        assert (c.nro_cuota, float(c.capital), float(c.interes), float(c.iva), c.fecha_vencimiento) == orig

    assert db_session.query(Transferencia).filter_by(credito_id=cred.id).count() == 1
    assert db_session.query(DocumentoLegajo).filter_by(credito_id=cred.id).count() == 1

    hist = (
        db_session.query(HistorialEstadoCredito)
        .filter_by(credito_id=cred.id, estado_nuevo="RECHAZADO")
        .first()
    )
    assert hist is not None
    assert hist.estado_anterior == estado_origen.value
    assert hist.origen == "MANUAL"
    assert hist.motivo == f"Rechazo desde {estado_origen.value}"


def test_r1_rechazado_allowed_for_purchased_credit_without_movements(
    db_session, admin_user, dummy_cliente, dummy_cartera
):
    cred, _ = _make_credit_with_cuotas(
        db_session,
        dummy_cliente,
        estado=EstadoCredito.ACTIVO,
        cartera_id=dummy_cartera.id,
        cuota_estados=[EstadoCuota.NO_COMPRADA, EstadoCuota.PENDIENTE],
    )
    status_code, _ = _call_patch_estado(
        db_session, admin_user, cred.id, "RECHAZADO", "Cartera comprada sin cobranzas ni venta"
    )
    assert status_code == 200
    db_session.refresh(cred)
    assert cred.estado == EstadoCredito.RECHAZADO
    assert all(c.estado == EstadoCuota.ANULADA for c in cred.cuotas)


@pytest.mark.parametrize("blocking_kind", ["cobranza", "liquidacion", "estado_cesion", "venta_cartera"])
def test_r1_rechazado_blocked_when_movements_exist(
    db_session, admin_user, dummy_cliente, dummy_socio, blocking_kind
):
    cred, cuotas = _make_credit_with_cuotas(db_session, dummy_cliente, estado=EstadoCredito.ACTIVO)
    target_cuota = cuotas[0]

    if blocking_kind == "cobranza":
        db_session.add(
            Cobranza(
                cuota_id=target_cuota.id,
                tipo_cobranza=TipoCobranzaEnum.COMUN.value,
                capital=100.0,
                interes=10.0,
                iva=2.1,
                fecha=date.today(),
            )
        )
    elif blocking_kind in ("liquidacion", "venta_cartera"):
        cartera_venta = Cartera(
            nombre=f"Cartera Venta {blocking_kind}",
            fecha_compra=date.today(),
            socio_id=dummy_socio.id,
            iva=False,
            recurso=True,
            tna_descuento=0.40,
            tipo_operacion=TipoOperacionCartera.VENTA,
            estado=EstadoCartera.VENDIDA,
        )
        db_session.add(cartera_venta)
        db_session.flush()
        if blocking_kind == "liquidacion":
            db_session.add(
                LiquidacionCuotaCedida(
                    cuota_id=target_cuota.id,
                    cartera_id=cartera_venta.id,
                    tipo_liquidacion=TipoLiquidacionEnum.NORMAL.value,
                    capital=100.0,
                    interes=10.0,
                    iva=2.1,
                    fecha_pago=date.today(),
                    cancelada=True,
                )
            )
        else:
            db_session.add(
                OperacionCartera(
                    cuota_id=target_cuota.id,
                    cartera_id=cartera_venta.id,
                    cuota_comercializada=True,
                    fecha_registro=date.today(),
                )
            )
    elif blocking_kind == "estado_cesion":
        target_cuota.estado_cesion = EstadoCuotaCedida.PENDIENTE

    db_session.commit()

    status_code, payload = _call_patch_estado(
        db_session, admin_user, cred.id, "RECHAZADO", "Intento bloqueado"
    )
    assert status_code == 400
    assert "detail" in payload

    db_session.refresh(cred)
    db_session.refresh(target_cuota)
    assert cred.estado == EstadoCredito.ACTIVO
    assert target_cuota.estado != EstadoCuota.ANULADA
    assert db_session.query(HistorialEstadoCredito).filter_by(credito_id=cred.id).count() == 0


def test_r1_cliente_estado_recalculates_and_reversibility_restores_cuotas(
    db_session, admin_user
):
    cli = _make_cliente(db_session, "20111223349", "11122334", estado=EstadoClienteEnum.MOROSO)
    cred_cancelado, _ = _make_credit_with_cuotas(
        db_session,
        cli,
        estado=EstadoCredito.CANCELADO,
        plazo=1,
        cuota_estados=[EstadoCuota.CANCELADA],
    )
    cred_moroso, cuotas = _make_credit_with_cuotas(
        db_session,
        cli,
        estado=EstadoCredito.MOROSO,
        plazo=3,
        due_dates=[
            date.today() - timedelta(days=10),
            date.today(),
            date.today() + timedelta(days=20),
        ],
        cuota_estados=[EstadoCuota.MOROSA, EstadoCuota.PENDIENTE, EstadoCuota.PENDIENTE],
    )
    assert cred_cancelado.id != cred_moroso.id

    # Transition MOROSO -> RECHAZADO => all remaining credits are RECHAZADO/CANCELADO => INACTIVO
    sc1, _ = _call_patch_estado(db_session, admin_user, cred_moroso.id, "RECHAZADO", "Error de carga")
    assert sc1 == 200

    db_session.refresh(cli)
    db_session.refresh(cred_moroso)
    assert cred_moroso.estado == EstadoCredito.RECHAZADO
    assert cli.estado == EstadoClienteEnum.INACTIVO
    assert all(c.estado == EstadoCuota.ANULADA for c in cred_moroso.cuotas)

    hist_inactivo = (
        db_session.query(HistorialEstadoCliente)
        .filter_by(cliente_cuil=cli.cuil, estado_nuevo="INACTIVO")
        .first()
    )
    assert hist_inactivo is not None
    assert hist_inactivo.estado_anterior == "MOROSO"
    assert hist_inactivo.origen == "CASCADA_CREDITO"

    # Reverse RECHAZADO -> MOROSO => past due -> MOROSA, today/future -> PENDIENTE, cliente -> MOROSO
    sc2, _ = _call_patch_estado(db_session, admin_user, cred_moroso.id, "MOROSO", "Reapertura")
    assert sc2 == 200

    db_session.refresh(cli)
    db_session.refresh(cred_moroso)
    restored = db_session.query(Cuota).filter_by(credito_id=cred_moroso.id).order_by(Cuota.nro_cuota).all()
    assert restored[0].estado == EstadoCuota.MOROSA  # past
    assert restored[1].estado == EstadoCuota.PENDIENTE  # today
    assert restored[2].estado == EstadoCuota.PENDIENTE  # future
    assert cli.estado == EstadoClienteEnum.MOROSO

    hist_react = (
        db_session.query(HistorialEstadoCliente)
        .filter_by(cliente_cuil=cli.cuil, estado_anterior="INACTIVO", estado_nuevo="MOROSO")
        .first()
    )
    assert hist_react is not None
    assert hist_react.origen == "CASCADA_CREDITO"


def test_r1_cliente_remains_moroso_if_other_moroso_credit_exists(db_session, admin_user):
    cli = _make_cliente(db_session, "20222334459", "22233445", estado=EstadoClienteEnum.MOROSO)
    _make_credit_with_cuotas(db_session, cli, estado=EstadoCredito.MOROSO, plazo=1)
    cred_activo, _ = _make_credit_with_cuotas(db_session, cli, estado=EstadoCredito.ACTIVO, plazo=1)

    sc, _ = _call_patch_estado(db_session, admin_user, cred_activo.id, "RECHAZADO", "Anulado")
    assert sc == 200
    db_session.refresh(cli)
    assert cli.estado == EstadoClienteEnum.MOROSO


# =============================================================================
# R2: EstadoCuota.ANULADA, Overdue Blocking, & ensure_creditos_schema Migration
# =============================================================================


def test_r2_anulada_cuota_never_transitions_to_morosa(db_session, dummy_cliente):
    from src.logic.creditos.status_updater import actualizar_estados

    past_date = date.today() - timedelta(days=30)
    cred_rej, cuotas_rej = _make_credit_with_cuotas(
        db_session,
        dummy_cliente,
        estado=EstadoCredito.RECHAZADO,
        plazo=1,
        due_dates=[past_date],
        cuota_estados=[EstadoCuota.ANULADA],
    )
    cred_act, cuotas_act = _make_credit_with_cuotas(
        db_session,
        dummy_cliente,
        estado=EstadoCredito.ACTIVO,
        plazo=1,
        due_dates=[past_date],
        cuota_estados=[EstadoCuota.PENDIENTE],
    )

    # Direct model method check
    assert cuotas_rej[0].actualizar_estado(date.today()) == EstadoCuota.ANULADA.value
    assert cuotas_rej[0].estado == EstadoCuota.ANULADA
    assert cred_rej.actualizar_estado() == EstadoCredito.RECHAZADO.value

    # Batch status updater check
    actualizar_estados(fecha=date.today(), db=db_session)

    db_session.refresh(cuotas_rej[0])
    db_session.refresh(cred_rej)
    db_session.refresh(cuotas_act[0])
    db_session.refresh(cred_act)

    assert cuotas_rej[0].estado == EstadoCuota.ANULADA
    assert cred_rej.estado == EstadoCredito.RECHAZADO
    assert cuotas_act[0].estado == EstadoCuota.MOROSA
    assert cred_act.estado == EstadoCredito.MOROSO


def test_r2_ensure_creditos_schema_sqlite_backfill_skips_ineligible(
    db_session, dummy_cliente, dummy_socio
):
    from src.database.models.creditos.creditos import ensure_creditos_schema

    # Eligible RECHAZADO credit with non-ANULADA cuotas
    cred_elig, cuotas_elig = _make_credit_with_cuotas(
        db_session,
        dummy_cliente,
        estado=EstadoCredito.RECHAZADO,
        plazo=2,
        cuota_estados=[EstadoCuota.PENDIENTE, EstadoCuota.MOROSA],
    )
    # Ineligible RECHAZADO credits (legacy movements)
    cred_cobr, cuotas_cobr = _make_credit_with_cuotas(
        db_session,
        dummy_cliente,
        estado=EstadoCredito.RECHAZADO,
        plazo=1,
        cuota_estados=[EstadoCuota.PENDIENTE],
    )
    db_session.add(
        Cobranza(
            cuota_id=cuotas_cobr[0].id,
            tipo_cobranza=TipoCobranzaEnum.COMUN.value,
            capital=50.0,
            interes=5.0,
            iva=1.05,
            fecha=date.today(),
        )
    )

    cartera_venta = Cartera(
        nombre="Venta Legacy Migration",
        fecha_compra=date.today(),
        socio_id=dummy_socio.id,
        iva=False,
        recurso=True,
        tna_descuento=0.40,
        tipo_operacion=TipoOperacionCartera.VENTA,
        estado=EstadoCartera.VENDIDA,
    )
    db_session.add(cartera_venta)
    db_session.flush()

    cred_liq, cuotas_liq = _make_credit_with_cuotas(
        db_session,
        dummy_cliente,
        estado=EstadoCredito.RECHAZADO,
        plazo=1,
        cuota_estados=[EstadoCuota.PENDIENTE],
    )
    db_session.add(
        LiquidacionCuotaCedida(
            cuota_id=cuotas_liq[0].id,
            cartera_id=cartera_venta.id,
            tipo_liquidacion=TipoLiquidacionEnum.NORMAL.value,
            capital=10.0,
            interes=1.0,
            iva=0.21,
            fecha_pago=date.today(),
            cancelada=True,
        )
    )

    cred_venta, cuotas_venta = _make_credit_with_cuotas(
        db_session,
        dummy_cliente,
        estado=EstadoCredito.RECHAZADO,
        plazo=1,
        cuota_estados=[EstadoCuota.MOROSA],
    )
    db_session.add(
        OperacionCartera(
            cuota_id=cuotas_venta[0].id,
            cartera_id=cartera_venta.id,
            cuota_comercializada=True,
            fecha_registro=date.today(),
        )
    )
    db_session.commit()

    eng = db_session.get_bind()
    ensure_creditos_schema(eng)
    # Idempotency second call
    ensure_creditos_schema(eng)

    db_session.expire_all()
    for c in db_session.query(Cuota).filter_by(credito_id=cred_elig.id).all():
        assert c.estado == EstadoCuota.ANULADA
    assert db_session.get(Cuota, cuotas_cobr[0].id).estado == EstadoCuota.PENDIENTE
    assert db_session.get(Cuota, cuotas_liq[0].id).estado == EstadoCuota.PENDIENTE
    assert db_session.get(Cuota, cuotas_venta[0].id).estado == EstadoCuota.MOROSA


def test_r2_ensure_creditos_schema_postgresql_autocommit_and_separate_tx(monkeypatch):
    from src.database.models.creditos import creditos as creditos_mod

    events: list[str] = []

    class _FakeScalarResult:
        def __init__(self, val):
            self._val = val

        def scalar(self):
            return self._val

    class _FakeAutocommitConn:
        def __enter__(self):
            events.append("autocommit_enter")
            return self

        def __exit__(self, exc_type, exc, tb):
            events.append("autocommit_exit")
            return False

        def execute(self, stmt):
            sql = str(stmt)
            events.append(f"autocommit_exec:{sql}")
            if "pg_type" in sql:
                return _FakeScalarResult(1)
            return _FakeScalarResult(None)

    class _FakeRawConn:
        def execution_options(self, **kwargs):
            assert kwargs.get("isolation_level") == "AUTOCOMMIT"
            events.append("execution_options:AUTOCOMMIT")
            return _FakeAutocommitConn()

    class _FakeBeginConn:
        def __enter__(self):
            events.append("begin_enter")
            return self

        def __exit__(self, exc_type, exc, tb):
            events.append("begin_exit")
            return False

        def execute(self, stmt):
            events.append(f"begin_exec:{str(stmt)}")
            return _FakeScalarResult(None)

    class _FakePGInspector:
        def has_table(self, name: str) -> bool:
            return name in ("creditos", "cuotas", "cobranzas", "liquidaciones_cuotas", "operaciones_cartera", "carteras")

        def get_columns(self, name: str):
            return [{"name": "estado_cesion"}] if name == "cuotas" else []

    class _FakePGEngine:
        dialect = SimpleNamespace(name="postgresql")

        def connect(self):
            events.append("connect")
            return _FakeRawConn()

        def begin(self):
            events.append("begin")
            return _FakeBeginConn()

    monkeypatch.setattr(creditos_mod, "inspect", lambda eng: _FakePGInspector())

    creditos_mod.ensure_creditos_schema(_FakePGEngine())

    assert "execution_options:AUTOCOMMIT" in events
    alter_idx = next(i for i, e in enumerate(events) if "ALTER TYPE estadocuota ADD VALUE IF NOT EXISTS 'ANULADA'" in e)
    exit_idx = events.index("autocommit_exit")
    begin_idx = events.index("begin")
    update_idx = next(i for i, e in enumerate(events) if "UPDATE cuotas SET estado = 'ANULADA'" in e)

    assert alter_idx < exit_idx < begin_idx < update_idx

    update_sql = events[update_idx]
    assert "CAST(c2.estado_cesion AS TEXT) NOT IN ('NO_VENDIDA', 'NO_COMPRADA', 'NO VENDIDA', 'NO COMPRADA')" in update_sql
    assert "AND c2.estado_cesion NOT IN" not in update_sql


# =============================================================================
# R3: Exclusions from Balances, BCRA, UIF, Commissions, Collections & Blocked Ops
# =============================================================================


def test_r3_balances_excludes_rechazado_and_handles_empty_portfolio(
    db_session, dummy_cliente, dummy_socio, monkeypatch
):
    from src.reports.balances import cobranzas_recibidas, cuotas_teoricas, saldos

    monkeypatch.setattr("src.reports.balances.engine", db_session.get_bind())
    fecha_em = date(2026, 8, 1)
    vto_1 = date(2026, 9, 10)
    vto_2 = date(2026, 9, 20)

    cred_rej, _ = _make_credit_with_cuotas(
        db_session,
        dummy_cliente,
        estado=EstadoCredito.RECHAZADO,
        socio_originador_id=dummy_socio.id,
        capital=50000.0,
        plazo=1,
        fecha_emision=fecha_em,
        due_dates=[vto_1],
        cuota_estados=[EstadoCuota.ANULADA],
    )

    # All-RECHAZADO portfolio must not crash and must return empty
    df_all_rej = saldos(fecha=datetime(2026, 9, 30), con_saldo=True)
    assert df_all_rej.empty
    df_teo_empty = cuotas_teoricas(meses=3, fecha=datetime(2026, 9, 30))
    assert df_teo_empty.empty
    df_cobr_empty = cobranzas_recibidas(meses=3, fecha=datetime(2026, 9, 30))
    assert df_cobr_empty.empty

    # Add an ACTIVO credit + Cobranza and verify RECHAZADO is still excluded
    cred_act, cuotas_act = _make_credit_with_cuotas(
        db_session,
        dummy_cliente,
        estado=EstadoCredito.ACTIVO,
        socio_originador_id=dummy_socio.id,
        capital=10000.0,
        plazo=1,
        fecha_emision=fecha_em,
        due_dates=[vto_2],
        cuota_estados=[EstadoCuota.PENDIENTE],
    )
    db_session.add(
        Cobranza(
            cuota_id=cuotas_act[0].id,
            tipo_cobranza=TipoCobranzaEnum.COMUN.value,
            capital=2000.0,
            interes=100.0,
            iva=21.0,
            fecha=date(2026, 9, 5),
        )
    )
    db_session.commit()

    df_ungrouped = saldos(fecha=datetime(2026, 9, 30), con_saldo=True, agrupar=False)
    credito_ids = df_ungrouped.index.get_level_values("ID Credito").unique().tolist()
    assert cred_act.id in credito_ids
    assert cred_rej.id not in credito_ids

    df_grouped = saldos(fecha=datetime(2026, 9, 30), con_saldo=True, agrupar=True, agrupadores=["credito"])
    assert cred_act.id in df_grouped.index.tolist()
    assert cred_rej.id not in df_grouped.index.tolist()

    df_teo = cuotas_teoricas(meses=3, fecha=datetime(2026, 9, 30))
    assert float(df_teo["capital"].sum()) == pytest.approx(10000.0)

    df_cobr = cobranzas_recibidas(meses=3, fecha=datetime(2026, 9, 30))
    assert float(df_cobr["capital"].sum()) == pytest.approx(2000.0)


def test_r3_bcra_excludes_rechazado_and_fallback_min_tna(
    db_session, dummy_socio, monkeypatch
):
    from src.reports.bcra_logic import _get_bcra_aggregated_data

    monkeypatch.setattr("src.reports.balances.engine", db_session.get_bind())
    monkeypatch.setattr("src.reports.bcra_logic.engine", db_session.get_bind())

    cli_rej = _make_cliente(db_session, "20333445519", "33344551")
    _make_credit_with_cuotas(
        db_session,
        cli_rej,
        estado=EstadoCredito.RECHAZADO,
        socio_originador_id=dummy_socio.id,
        capital=30000.0,
        tna_c_iva=0.10,
        plazo=1,
        fecha_emision=date(2026, 8, 1),
        due_dates=[date(2026, 9, 10)],
        cuota_estados=[EstadoCuota.ANULADA],
    )

    # All-RECHAZADO portfolio
    agg_empty, tna_empty = _get_bcra_aggregated_data(fecha_corte=date(2026, 9, 30))
    assert agg_empty.empty
    assert tna_empty is None

    # ACTIVO credit with tna=0.0 triggers fallback MIN(tna_c_iva) > 0; must ignore RECHAZADO (tna=0.10)
    cli_zero = _make_cliente(db_session, "20333445529", "33344552")
    _make_credit_with_cuotas(
        db_session,
        cli_zero,
        estado=EstadoCredito.ACTIVO,
        socio_originador_id=dummy_socio.id,
        capital=10000.0,
        tna_c_iva=0.0,
        plazo=1,
        fecha_emision=date(2026, 8, 1),
        due_dates=[date(2026, 10, 15)],
        cuota_estados=[EstadoCuota.PENDIENTE],
    )
    agg_zero, tna_zero = _get_bcra_aggregated_data(fecha_corte=date(2026, 9, 30))
    assert list(agg_zero["CUIL Cliente"]) == [cli_zero.cuil]
    assert tna_zero is None

    # ACTIVO credit with tna=0.60 -> min_tna_val is 0.60, not RECHAZADO's 0.10
    cli_act = _make_cliente(db_session, "20333445539", "33344553")
    _make_credit_with_cuotas(
        db_session,
        cli_act,
        estado=EstadoCredito.ACTIVO,
        socio_originador_id=dummy_socio.id,
        capital=15000.0,
        tna_c_iva=0.60,
        plazo=1,
        fecha_emision=date(2026, 8, 1),
        due_dates=[date(2026, 10, 15)],
        cuota_estados=[EstadoCuota.PENDIENTE],
    )
    agg_df, min_tna = _get_bcra_aggregated_data(fecha_corte=date(2026, 9, 30))
    assert cli_rej.cuil not in agg_df["CUIL Cliente"].tolist()
    assert cli_act.cuil in agg_df["CUIL Cliente"].tolist()
    assert float(min_tna) == pytest.approx(0.60)


def test_r3_uif_reportes_excludes_rechazado(db_session, monkeypatch):
    from src.logic.uif.reportes import reportes_uif

    monkeypatch.setattr("src.logic.uif.reportes.SessionLocal", lambda: _NonClosingSessionProxy(db_session))

    cli_only_rej = _make_cliente(db_session, "20444556619", "44455661")
    _make_credit_with_cuotas(
        db_session,
        cli_only_rej,
        estado=EstadoCredito.RECHAZADO,
        capital=90000.0,
        plazo=1,
        fecha_emision=date(2026, 9, 1),
        cuota_estados=[EstadoCuota.ANULADA],
    )

    cli_mixed = _make_cliente(db_session, "20444556629", "44455662")
    _make_credit_with_cuotas(
        db_session,
        cli_mixed,
        estado=EstadoCredito.RECHAZADO,
        capital=50000.0,
        plazo=1,
        fecha_emision=date(2026, 9, 2),
        cuota_estados=[EstadoCuota.ANULADA],
    )
    _make_credit_with_cuotas(
        db_session,
        cli_mixed,
        estado=EstadoCredito.ACTIVO,
        capital=20000.0,
        plazo=1,
        fecha_emision=date(2026, 9, 5),
        cuota_estados=[EstadoCuota.PENDIENTE],
    )

    df_clt, _, _, _ = reportes_uif(save=False, year="2026", month="09")
    assert cli_only_rej.cuil not in df_clt["C.U.I.L"].tolist()
    row_mixed = df_clt[df_clt["C.U.I.L"] == cli_mixed.cuil].iloc[0]
    assert int(row_mixed["Cantidad de Créditos"]) == 1
    assert float(row_mixed["Capital"]) == pytest.approx(20000.0)


def test_r3_finanzas_comisiones_excludes_rechazado(db_session, dummy_cliente, dummy_socio):
    from src.api.routes.finanzas import calcular_cobranza, calcular_colocacion

    socio_interm = SocioComercial(
        razon_social="Intermediario Test",
        cuit="30222222229",
        domicilio_legal="Calle 2",
        contacto_nombre="Ana",
        mail="ana@test.com",
        telefono="123456",
        dia_corte=28,
    )
    db_session.add(socio_interm)
    db_session.flush()

    tasa = TasaYComision(
        fecha=date(2026, 9, 1),
        estado=EstadoComisionEnum.ACTIVA,
        socio_originador_id=dummy_socio.id,
        socio_intermediario_id=socio_interm.id,
        plazo=2,
        tna_c_iva=Decimal("0.600000"),
        colocacion_originador=Decimal("0.050000"),
        colocacion_intermediario=Decimal("0.000000"),
        cobranza_originador=Decimal("0.020000"),
        cobranza_intermediario=Decimal("0.000000"),
        colocacion_propia=Decimal("0.000000"),
    )
    db_session.add(tasa)
    db_session.flush()

    cred_act, cuotas_act = _make_credit_with_cuotas(
        db_session,
        dummy_cliente,
        estado=EstadoCredito.ACTIVO,
        socio_originador_id=dummy_socio.id,
        comision_id=tasa.id,
        capital=10000.0,
        fecha_emision=date(2026, 9, 10),
    )
    cred_rej, cuotas_rej = _make_credit_with_cuotas(
        db_session,
        dummy_cliente,
        estado=EstadoCredito.RECHAZADO,
        socio_originador_id=dummy_socio.id,
        comision_id=tasa.id,
        capital=40000.0,
        fecha_emision=date(2026, 9, 12),
        cuota_estados=[EstadoCuota.ANULADA, EstadoCuota.ANULADA],
    )
    db_session.add_all([
        Cobranza(
            cuota_id=cuotas_act[0].id,
            tipo_cobranza=TipoCobranzaEnum.COMUN.value,
            capital=1000.0,
            interes=100.0,
            iva=21.0,
            fecha=date(2026, 9, 15),
        ),
        Cobranza(
            cuota_id=cuotas_rej[0].id,
            tipo_cobranza=TipoCobranzaEnum.COMUN.value,
            capital=5000.0,
            interes=500.0,
            iva=105.0,
            fecha=date(2026, 9, 16),
        ),
    ])
    db_session.commit()

    coloc = calcular_colocacion(mes="2026-09", db=db_session)
    assert len(coloc) == 1
    assert coloc[0]["total_capital"] == pytest.approx(10000.0)
    assert coloc[0]["total_colocacion_originador"] == pytest.approx(500.0)

    cobr = calcular_cobranza(mes="2026-09", db=db_session)
    assert len(cobr) == 1
    assert cobr[0]["total_monto_cobrado"] == pytest.approx(1121.0)
    assert cobr[0]["total_cobranza_originador"] == pytest.approx(22.42)


def test_r3_collections_rejects_and_excludes_rechazado_across_all_identifiers(
    db_session, dummy_cliente, dummy_socio
):
    from src.logic.creditos.collections import CollectionManager

    cartera_rec = Cartera(
        nombre="Cartera Recurso Test",
        fecha_compra=date(2026, 8, 1),
        socio_id=dummy_socio.id,
        iva=True,
        recurso=True,
        tna_descuento=0.45,
        tipo_operacion=TipoOperacionCartera.COMPRA,
        estado=EstadoCartera.COMPRADA,
    )
    db_session.add(cartera_rec)
    db_session.flush()

    cred_rej, _ = _make_credit_with_cuotas(
        db_session,
        dummy_cliente,
        estado=EstadoCredito.RECHAZADO,
        cartera_id=cartera_rec.id,
        id_externo="EXT-REJ-01",
        plazo=1,
        cuota_estados=[EstadoCuota.ANULADA],
    )
    cred_act, cuotas_act = _make_credit_with_cuotas(
        db_session,
        dummy_cliente,
        estado=EstadoCredito.ACTIVO,
        cartera_id=cartera_rec.id,
        id_externo="EXT-ACT-01",
        plazo=1,
        cuota_estados=[EstadoCuota.PENDIENTE],
    )

    mgr = CollectionManager(db_session=db_session)

    # CREDITO_ID & ID_EXTERNO explicitly reject RECHAZADO
    with pytest.raises(ValueError, match="RECHAZADO"):
        mgr._fetch_installments_by_identifier("CREDITO_ID", cred_rej.id)
    with pytest.raises(ValueError, match="RECHAZADO"):
        mgr._fetch_installments_by_identifier("ID_EXTERNO", "EXT-REJ-01")

    # CLIENTE_CUIL, CLIENTE_DNI, PROVEEDOR_CUIT, CARTERA_ID exclude RECHAZADO/ANULADA
    for ident, val, recurso in [
        ("CLIENTE_CUIL", dummy_cliente.cuil, False),
        ("CLIENTE_DNI", dummy_cliente.documento, False),
        ("PROVEEDOR_CUIT", dummy_socio.cuit, True),
        ("CARTERA_ID", cartera_rec.id, True),
    ]:
        df = mgr._fetch_installments_by_identifier(ident, val, recurso=recurso)
        assert list(df["credito_id"].unique()) == [cred_act.id]
        assert list(df.index) == [cuotas_act[0].id]

    # preview_massive_collection blocks row for RECHAZADO credit
    excel_buf = io.BytesIO()
    pd.DataFrame({"ID": [cred_rej.id], "Monto": [1000.0]}).to_excel(excel_buf, index=False)
    preview = mgr.preview_massive_collection(
        identificador="CREDITO_ID",
        id_column="A",
        amount_column="B",
        payment_date=date.today(),
        vto_date=date.today(),
        file_bytes=excel_buf.getvalue(),
        filename="lote.xlsx",
    )
    assert preview["puede_confirmar"] is False
    assert len(preview["errores"]) == 1
    assert "RECHAZADO" in preview["errores"][0]["motivo"]


def test_r3_blocked_operations_shift_penalty_sell_origination_and_cc(
    db_session, admin_user, dummy_cliente, dummy_socio, monkeypatch
):
    from src.api.routes.clientes import get_cliente_cuenta_corriente
    from src.api.routes.creditos import (
        correr_vencimientos_credito,
        create_credito,
        create_penalty_cuota,
    )
    from src.api.schemas.creditos import CreditoCorrerVencimientos, CreditoCreate
    from src.logic.creditos.penalties import PenaltyManager
    from src.portfolio.sell import PortfolioSell

    cli = _make_cliente(db_session, "20555667719", "55566771")
    dummy_socio.capital_neto_maximo = 20000.0
    db_session.add(
        PoliticaCrediticia(
            fecha=date.today(),
            socio_originador_id=dummy_socio.id,
            edad_minima_hombre=18,
            edad_maxima_hombre=75,
            edad_minima_mujer=18,
            edad_maxima_mujer=75,
            edad_maxima_jubilado=80,
            antiguedad_empleado=0,
        )
    )
    db_session.add(
        Penalty(
            socio_originador_id=dummy_socio.id,
            tna_c_iva=0.05,
            plazo_hasta=12,
            tipo_calculo=TipoInteres.DIRECTO,
        )
    )
    db_session.commit()

    cred_rej, cuotas_rej = _make_credit_with_cuotas(
        db_session,
        cli,
        estado=EstadoCredito.RECHAZADO,
        socio_originador_id=dummy_socio.id,
        capital=18000.0,
        plazo=2,
        due_dates=[date.today() - timedelta(days=20), date.today() + timedelta(days=45)],
        cuota_estados=[EstadoCuota.ANULADA, EstadoCuota.ANULADA],
    )

    # 1. PATCH correr-vencimientos blocked
    with pytest.raises(HTTPException) as exc_shift:
        correr_vencimientos_credito(
            credito_id=cred_rej.id,
            data=CreditoCorrerVencimientos(meses=1, motivo="test"),
            db=db_session,
            current_user=admin_user,
        )
    assert exc_shift.value.status_code == 400
    assert "RECHAZADO" in exc_shift.value.detail

    # 2. POST /penalty & PenaltyManager blocked
    with pytest.raises(HTTPException) as exc_pen:
        create_penalty_cuota(credito_id=cred_rej.id, db=db_session)
    assert exc_pen.value.status_code == 400
    assert "RECHAZADO" in exc_pen.value.detail

    pm = PenaltyManager(db_session=db_session)
    with pytest.raises(ValueError, match="RECHAZADO"):
        pm.generate_penalty_credit(
            credito_origen_id=cred_rej.id,
            monto_punitorio=500.0,
            fecha_emision=date.today(),
            fecha_vencimiento=date.today(),
        )

    # 3. PortfolioSell excludes and rejects RECHAZADO / ANULADA
    seller = PortfolioSell(db_session=db_session)
    df_avail = seller.fetch_available_installments_for_sale(mora=True)
    assert df_avail.empty or cred_rej.id not in df_avail["credito_id"].tolist()

    df_bad_sel = pd.DataFrame(
        [
            {
                "cuota_id": cuotas_rej[0].id,
                "capital": float(cuotas_rej[0].capital),
                "interes": float(cuotas_rej[0].interes),
                "fecha_vencimiento": cuotas_rej[0].fecha_vencimiento,
            }
        ]
    )
    with pytest.raises(ValueError, match="RECHAZADO"):
        seller.execute_portfolio_sale(
            nombre_cartera="Venta Bloqueada",
            fecha_venta=date.today(),
            tna_descuento=0.40,
            cuit_comprador=dummy_socio.cuit,
            df_seleccion=df_bad_sel,
        )

    cartera_pend = Cartera(
        nombre="Venta Pendiente Test",
        fecha_compra=date.today(),
        socio_id=dummy_socio.id,
        iva=False,
        recurso=True,
        tna_descuento=0.40,
        tipo_operacion=TipoOperacionCartera.VENTA,
        estado=EstadoCartera.PENDIENTE,
    )
    db_session.add(cartera_pend)
    db_session.commit()
    with pytest.raises(ValueError, match="RECHAZADO"):
        seller.update_portfolio_sale(
            cartera_id=cartera_pend.id,
            nombre_cartera="Venta Pendiente Test",
            fecha_venta=date.today(),
            tna_descuento=0.40,
            cuit_comprador=dummy_socio.cuit,
            df_seleccion=df_bad_sel,
        )

    # 4. POST /originacion capital_neto_maximo ignores RECHAZADO (18k rejected + 15k new <= 20k limit)
    monkeypatch.setattr("src.services.repet.screen_person", lambda *a, **kw: {"status": "CLEAN"})
    monkeypatch.setattr("src.logic.uif.riesgo_cliente.calculo", lambda *a, **kw: None)
    res_orig = create_credito(
        credito_data=CreditoCreate(
            cliente_cuil=cli.cuil,
            capital=15000.0,
            tna_c_iva=0.60,
            plazo=3,
            socio_originador_id=dummy_socio.id,
            fecha_emision=date.today(),
            dia_vencimiento=28,
        ),
        db=db_session,
        current_user=admin_user,
    )
    assert res_orig["status"] == "success"

    # 5. GET /clientes/{cuil}/cuenta_corriente for RECHAZADO credit
    cc_rows = get_cliente_cuenta_corriente(cuil=cli.cuil, db=db_session)
    rej_rows = [r for r in cc_rows if r["credito_id"] == cred_rej.id]
    assert len(rej_rows) == 2
    assert all(r["estado"] == "ANULADA" for r in rej_rows)
    assert all(r["int_punitorio"] == 0.0 for r in rej_rows)
    assert all(r["saldo_pendiente"] == 0.0 for r in rej_rows)
    assert not any(r["estado"] == "PENALTY" for r in rej_rows)


# =============================================================================
# R4: Listing Visibility, Delete, Transfers & Legajo Upload Block
# =============================================================================


def test_r4_listing_shows_rechazado_with_zero_mora(db_session, dummy_cliente):
    from src.api.routes.creditos import get_creditos_list

    cred_rej, _ = _make_credit_with_cuotas(
        db_session,
        dummy_cliente,
        estado=EstadoCredito.RECHAZADO,
        plazo=1,
        due_dates=[date.today() - timedelta(days=40)],
        cuota_estados=[EstadoCuota.ANULADA],
    )

    res = get_creditos_list(estado="RECHAZADO", db=db_session)
    assert res["total"] == 1
    item = res["items"][0]
    assert item["ID"] == cred_rej.id
    assert item["Estado"] == "RECHAZADO"
    assert item["Saldo en Mora"] == 0.0
    assert item["Días de Mora"] == 0


def test_r4_delete_rechazado_cleans_dependencies_and_blocks_with_movements(
    db_session, admin_user, dummy_cliente, dummy_socio, tmp_path, monkeypatch
):
    from src.api.routes.creditos import delete_credito

    monkeypatch.setattr("src.api.routes.creditos.UPLOAD_DIR", str(tmp_path))

    cli = _make_cliente(db_session, "20666778819", "66677881", estado=EstadoClienteEnum.ACTIVO)
    cred_rej, _ = _make_credit_with_cuotas(
        db_session,
        cli,
        estado=EstadoCredito.RECHAZADO,
        plazo=1,
        cuota_estados=[EstadoCuota.ANULADA],
        with_transfer_and_doc=True,
        tmp_path=tmp_path,
    )
    cred_id = cred_rej.id
    stored_file = tmp_path / f"{cred_id}_comprobante.pdf"
    assert stored_file.exists()

    res = delete_credito(credito_id=cred_id, db=db_session)
    assert res["status"] == "success"
    assert db_session.query(Credito).filter_by(id=cred_id).first() is None
    assert db_session.query(Cuota).filter_by(credito_id=cred_id).count() == 0
    assert db_session.query(Transferencia).filter_by(credito_id=cred_id).count() == 0
    assert db_session.query(DocumentoLegajo).filter_by(credito_id=cred_id).count() == 0
    assert not stored_file.exists()

    db_session.refresh(cli)
    assert cli.estado == EstadoClienteEnum.INACTIVO

    # RECHAZADO with Cobranza cannot be deleted
    cred_with_cobr, cuotas_cobr = _make_credit_with_cuotas(
        db_session,
        cli,
        estado=EstadoCredito.RECHAZADO,
        plazo=1,
        cuota_estados=[EstadoCuota.PENDIENTE],
    )
    db_session.add(
        Cobranza(
            cuota_id=cuotas_cobr[0].id,
            tipo_cobranza=TipoCobranzaEnum.COMUN.value,
            capital=50.0,
            interes=5.0,
            iva=1.05,
            fecha=date.today(),
        )
    )
    db_session.commit()
    with pytest.raises(HTTPException) as exc_cobr:
        delete_credito(credito_id=cred_with_cobr.id, db=db_session)
    assert exc_cobr.value.status_code == 400


def test_r4_documentos_transfer_upload_blocked_without_orphan_files_and_history_preserved(
    db_session, admin_user, dummy_cliente, tmp_path, monkeypatch
):
    from src.api.routes.creditos import (
        get_credito_transferencias,
        get_documentos,
        upload_batch_documentos,
        upload_documento,
    )

    monkeypatch.setattr("src.api.routes.creditos.UPLOAD_DIR", str(tmp_path))

    cred_rej, _ = _make_credit_with_cuotas(
        db_session,
        dummy_cliente,
        estado=EstadoCredito.RECHAZADO,
        plazo=1,
        cuota_estados=[EstadoCuota.ANULADA],
        with_transfer_and_doc=True,
        tmp_path=tmp_path,
    )
    transf = db_session.query(Transferencia).filter_by(credito_id=cred_rej.id).first()

    # Preserved history readable
    assert len(get_credito_transferencias(credito_id=cred_rej.id, db=db_session)) == 1
    assert len(get_documentos(credito_id=cred_rej.id, db=db_session)) == 1

    # 1. Uploading transfer receipt via /documentos fails 400 with zero orphan files
    up_transf = UploadFile(
        filename="nuevo_comp.pdf",
        file=io.BytesIO(b"%PDF-1.4 new"),
        headers=Headers({"content-type": "application/pdf"}),
    )
    with pytest.raises(HTTPException) as exc_up:
        _run_coro_sync(
            upload_documento(
                credito_id=cred_rej.id,
                file=up_transf,
                transferencia_id=transf.id,
                es_legajo_firmado=False,
                db=db_session,
                current_user=admin_user,
            )
        )
    assert exc_up.value.status_code == 400
    assert "RECHAZADO" in exc_up.value.detail
    assert not (tmp_path / f"{cred_rej.id}_nuevo_comp.pdf").exists()

    # 2. Uploading non-transfer dossier doc succeeds
    up_legajo = UploadFile(
        filename="nota_rechazo.pdf",
        file=io.BytesIO(b"%PDF-1.4 nota"),
        headers=Headers({"content-type": "application/pdf"}),
    )
    doc_out = _run_coro_sync(
        upload_documento(
            credito_id=cred_rej.id,
            file=up_legajo,
            transferencia_id=None,
            es_legajo_firmado=False,
            db=db_session,
            current_user=admin_user,
        )
    )
    assert doc_out.nombre_archivo == "nota_rechazo.pdf"
    assert (tmp_path / f"{cred_rej.id}_nota_rechazo.pdf").exists()

    # 3. Batch upload T-{id}-1.pdf on RECHAZADO records error and writes zero orphan files
    class _DirectUploadFile(UploadFile):
        async def read(self, size: int = -1) -> bytes:
            return self.file.read(size)

    batch_name = f"T-{cred_rej.id}-1.pdf"
    up_batch = _DirectUploadFile(
        filename=batch_name,
        file=io.BytesIO(b"%PDF-1.4 batch"),
        headers=Headers({"content-type": "application/pdf"}),
    )
    batch_res = _run_coro_sync(upload_batch_documentos(files=[up_batch], db=db_session))
    assert batch_res["procesados"] == []
    assert len(batch_res["errores"]) == 1
    assert "RECHAZADO" in batch_res["errores"][0]["error"]
    assert not (tmp_path / f"{cred_rej.id}_{batch_name}").exists()


def test_registrar_rechazo_originacion_directo_sin_cuotas_y_bloquea_borrado_cliente(
    db_session, admin_user
):
    from src.api.routes.clientes import delete_cliente
    from src.api.routes.creditos import registrar_rechazo_originacion
    from src.api.schemas.creditos import CreditoRechazoCreate

    # Cliente nuevo que incumple política de antigüedad y tiene bandera RePET
    cli = Cliente(
        cuil="20445566779",
        documento="44556677",
        apellido="Rechazo",
        nombre="Prospecto",
        fecha_nacimiento=date(1995, 1, 1),
        fecha_ingreso=date.today(),
        sexo=SexoEnum.MASCULINO,
        estado=EstadoClienteEnum.ACTIVO,
        repet=True,
    )
    db_session.add(cli)
    db_session.commit()

    # 1. Motivo obligatorio
    with pytest.raises(HTTPException) as exc_motivo:
        registrar_rechazo_originacion(
            credito_data=CreditoRechazoCreate(
                cliente_cuil=cli.cuil,
                motivo="   ",
            ),
            db=db_session,
            current_user=admin_user,
        )
    assert exc_motivo.value.status_code == 400
    assert "motivo" in exc_motivo.value.detail.lower()

    # 2. Registro directo sin simular cuotas ni transferencias
    res = registrar_rechazo_originacion(
        credito_data=CreditoRechazoCreate(
            cliente_cuil=cli.cuil,
            motivo="Situación 4 en BCRA / no cumple antigüedad",
            capital=0.0,
        ),
        db=db_session,
        current_user=admin_user,
    )
    assert res["status"] == "success"
    assert res["estado"] == "RECHAZADO"
    credito_id = res["credito_id"]

    cred = db_session.query(Credito).filter_by(id=credito_id).first()
    assert cred is not None
    assert cred.estado == EstadoCredito.RECHAZADO
    assert db_session.query(Cuota).filter_by(credito_id=credito_id).count() == 0

    hist = (
        db_session.query(HistorialEstadoCredito)
        .filter_by(credito_id=credito_id, estado_nuevo="RECHAZADO")
        .first()
    )
    assert hist is not None
    assert hist.origen == "RECHAZO_ORIGINACION"
    assert hist.motivo == "Situación 4 en BCRA / no cumple antigüedad"

    db_session.refresh(cli)
    assert cli.estado == EstadoClienteEnum.INACTIVO

    # 3. Bloquea eliminación del cliente por tener solicitud rechazada en historial
    with pytest.raises(HTTPException) as exc_del_cli:
        delete_cliente(cuil=cli.cuil, db=db_session, current_user=admin_user)
    assert exc_del_cli.value.status_code == 400
    assert "solicitudes rechazadas" in exc_del_cli.value.detail

    # 4. No permite reactivar una solicitud rechazada sin cronograma de cuotas
    sc, payload = _call_patch_estado(db_session, admin_user, credito_id, "ACTIVO", "Reactivar")
    assert sc == 400
    assert "cronograma de cuotas" in payload["detail"]


def test_delete_rechazado_solo_administrador(db_session, admin_user):
    from src.api.routes.clientes import delete_cliente
    from src.api.routes.creditos import delete_credito

    def _make_user(role_enum: TipoRolEnum, email: str) -> Usuario:
        rol = db_session.query(Rol).filter_by(nombre=role_enum).first()
        if not rol:
            rol = Rol(nombre=role_enum)
            db_session.add(rol)
            db_session.flush()
        u = Usuario(
            email=email,
            hashed_password="fake",
            nombre_completo=role_enum.value,
            rol_id=rol.id,
            is_active=True,
        )
        db_session.add(u)
        db_session.commit()
        return u

    oficial_user = _make_user(TipoRolEnum.OFICIAL_CREDITO, "oficial_del@test.com")
    gerente_user = _make_user(TipoRolEnum.GERENTE, "gerente_del@test.com")

    cli = _make_cliente(db_session, "20889900119", "88990011", estado=EstadoClienteEnum.INACTIVO)
    cred_rej, _ = _make_credit_with_cuotas(
        db_session,
        cli,
        estado=EstadoCredito.RECHAZADO,
        plazo=1,
        cuota_estados=[EstadoCuota.ANULADA],
    )
    cred_aprob, _ = _make_credit_with_cuotas(
        db_session,
        cli,
        estado=EstadoCredito.APROBADO,
        plazo=1,
        cuota_estados=[EstadoCuota.PENDIENTE],
    )

    # Oficial y Gerente NO pueden borrar un crédito/solicitud RECHAZADO
    for non_admin in (oficial_user, gerente_user):
        with pytest.raises(HTTPException) as exc_rej:
            delete_credito(credito_id=cred_rej.id, db=db_session, current_user=non_admin)
        assert exc_rej.value.status_code == 403
        assert "Administrador" in exc_rej.value.detail

    # Oficial sí puede borrar APROBADO sin movimientos
    res_aprob = delete_credito(credito_id=cred_aprob.id, db=db_session, current_user=oficial_user)
    assert res_aprob["status"] == "success"

    # Administrador sí puede borrar RECHAZADO y luego eliminar el cliente
    res_admin_del = delete_credito(credito_id=cred_rej.id, db=db_session, current_user=admin_user)
    assert res_admin_del["status"] == "success"

    res_cli_del = delete_cliente(cuil=cli.cuil, db=db_session, current_user=admin_user)
    assert res_cli_del["status"] == "success"
    assert db_session.query(Cliente).filter_by(cuil=cli.cuil).count() == 0
