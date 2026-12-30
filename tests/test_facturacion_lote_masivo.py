from __future__ import annotations

from contextlib import contextmanager
from datetime import date, datetime, timedelta, timezone
import threading
import time
from typing import Callable

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import create_engine, event, insert, text
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import NullPool, StaticPool

from src.api.dependencies.auth import (
    create_access_token,
    get_password_hash,
    login_rate_limiter,
)
from src.api.main import app
from src.database import (
    Base,
    Cartera,
    Cliente,
    Cobranza,
    Credito,
    Cuota,
    EstadoCuota,
    SocioComercial,
    TipoCobranzaEnum,
    TipoCredito,
    TipoOperacionCartera,
    get_db,
)
from src.database.models.auth import (
    ModoAlcanceExternoEnum,
    RegistroAuditoria,
    Rol,
    TipoRolEnum,
    Usuario,
)
from src.database.models.creditos.facturacion import (
    Factura,
    LoteFacturacion,
    LoteFacturacionItem,
)
from src.database.models.system import ModuloSistema
import src.logic.creditos.facturacion_lotes as facturacion_lotes
from src.logic.creditos.facturacion_lotes import (
    ejecutar_lote_facturacion,
    recuperar_lotes_estancados,
    stop_all_lote_workers,
    wait_for_lote_worker,
)
import src.services.arca_service as arca_service
from src.services.arca_service import ArcaService, ArcaServiceError


@pytest.fixture(autouse=True)
def isolated_arca_dir(tmp_path, monkeypatch):
    """Aisla archivos/config de ARCA en tmp_path (modo mock por defecto)."""
    certs_dir = tmp_path / "certs" / "arca"
    monkeypatch.setattr(arca_service, "ARCA_CERTS_DIR", certs_dir)
    monkeypatch.setattr(arca_service, "ARCA_CONFIG_PATH", certs_dir / "arca_config.json")
    monkeypatch.setattr(arca_service, "ARCA_KEY_PATH", certs_dir / "arca.key")
    monkeypatch.setattr(arca_service, "ARCA_CSR_PATH", certs_dir / "arca.csr")
    monkeypatch.setattr(arca_service, "ARCA_CRT_PATH", certs_dir / "arca.crt")
    monkeypatch.setattr(arca_service, "ARCA_TA_CACHE_PATH", certs_dir / "arca_ta_cache.json")
    login_rate_limiter.clear_all()
    yield certs_dir
    login_rate_limiter.clear_all()


def _build_test_env(engine, *, dispose_engine: bool = True):
    Base.metadata.create_all(bind=engine)
    SessionFactory = sessionmaker(autocommit=False, autoflush=False, bind=engine)

    from src.database import events as _db_events  # noqa: F401

    tracked_lote_ids: list[int] = []

    def override_get_db():
        db = SessionFactory()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db

    @contextmanager
    def open_session():
        s = SessionFactory()
        try:
            yield s
        finally:
            s.close()

    def create_user_and_token(
        email: str,
        rol_enum: TipoRolEnum,
        *,
        nombre: str | None = None,
        password: str = "TestPass123!",
        socio_id: int | None = None,
    ) -> tuple[int, str]:
        with open_session() as db:
            rol = db.query(Rol).filter(Rol.nombre == rol_enum).first()
            if not rol:
                rol = Rol(nombre=rol_enum)
                db.add(rol)
                db.flush()

            modo = None
            if rol_enum == TipoRolEnum.COMERCIALIZADOR:
                modo = ModoAlcanceExternoEnum.PROPIO
            elif rol_enum in (TipoRolEnum.ANALISTA_EXTERNO, TipoRolEnum.GERENTE_EXTERNO):
                modo = ModoAlcanceExternoEnum.TODO_SOCIO

            user = Usuario(
                email=email,
                hashed_password=get_password_hash(password),
                nombre_completo=nombre or f"Usuario {rol_enum.value}",
                is_active=True,
                rol_id=rol.id,
                modo_alcance=modo,
            )
            if socio_id is not None:
                socio = db.query(SocioComercial).filter(SocioComercial.id == socio_id).first()
                if socio is not None:
                    user.socios_asignados = [socio]
            db.add(user)
            db.commit()
            db.refresh(user)
            token = create_access_token({"sub": user.email, "rol": rol_enum.value})
            return user.id, token

    def seed_cobranzas(count: int, *, capital: float = 100.0, interes: float = 20.0, iva: float = 4.20) -> list[int]:
        with open_session() as db:
            socio = db.query(SocioComercial).first()
            if socio is None:
                socio = SocioComercial(
                    razon_social="Socio Lotes SA",
                    cuit="30111111118",
                    domicilio_legal="Av. Siempre Viva 123",
                    contacto_nombre="Contacto",
                    mail="socio@test.com",
                    telefono="11223344",
                    dia_corte=28,
                )
                db.add(socio)
                db.flush()

            cliente = db.query(Cliente).first()
            if cliente is None:
                cliente = Cliente(
                    cuil="20999999999",
                    documento="99999999",
                    apellido="Perez",
                    nombre="Juan",
                    fecha_nacimiento=date(1990, 1, 1),
                    calle="Calle 1",
                    calle_nro="100",
                    localidad="CABA",
                )
                db.add(cliente)
                db.flush()

            cartera = db.query(Cartera).first()
            if cartera is None:
                cartera = Cartera(
                    nombre="Cartera Lotes",
                    fecha_compra=date(2026, 5, 1),
                    socio_id=socio.id,
                    iva=True,
                    recurso=True,
                    tna_descuento=0.45,
                    tipo_operacion=TipoOperacionCartera.COMPRA,
                )
                db.add(cartera)
                db.flush()

            credito = Credito(
                cliente_cuil=cliente.cuil,
                cartera_id=cartera.id,
                socio_originador_id=socio.id,
                capital=round(count * capital, 2),
                tna_c_iva=0.5,
                plazo=1,
                fecha_emision=date(2026, 10, 1),
                tipo_credito=TipoCredito.FRANCES,
                dia_vencimiento=10,
            )
            db.add(credito)
            db.flush()

            cuota_rows = [
                {
                    "credito_id": credito.id,
                    "nro_cuota": idx + 1,
                    "fecha_vencimiento": date(2026, 11, 10),
                    "capital": capital,
                    "interes": interes,
                    "iva": iva,
                    "estado": EstadoCuota.CANCELADA.value,
                }
                for idx in range(count)
            ]
            for idx in range(0, len(cuota_rows), 500):
                db.execute(insert(Cuota), cuota_rows[idx : idx + 500])
            db.flush()

            cuota_ids = [
                int(r[0])
                for r in db.query(Cuota.id)
                .filter(Cuota.credito_id == credito.id)
                .order_by(Cuota.id.asc())
                .all()
            ]

            base_rows = [
                {
                    "cuota_id": cid,
                    "tipo_cobranza": TipoCobranzaEnum.COMUN.value,
                    "capital": capital,
                    "interes": interes,
                    "iva": iva,
                    "fecha": date(2026, 11, 10),
                    "facturada": False,
                }
                for cid in cuota_ids
            ]
            for idx in range(0, len(base_rows), 500):
                db.execute(insert(Cobranza), base_rows[idx : idx + 500])
            db.commit()

            ids = [
                int(r[0])
                for r in db.query(Cobranza.id)
                .filter(Cobranza.facturada == False)
                .order_by(Cobranza.id.asc())
                .all()
            ]
            return ids[-count:]

    def track_lote(lote_id: int) -> int:
        tracked_lote_ids.append(int(lote_id))
        return int(lote_id)

    env_dict = {
        "engine": engine,
        "SessionFactory": SessionFactory,
        "open_session": open_session,
        "client": TestClient(app),
        "create_user_and_token": create_user_and_token,
        "seed_cobranzas": seed_cobranzas,
        "track_lote": track_lote,
    }

    def cleanup():
        for lid in tracked_lote_ids:
            wait_for_lote_worker(lid, timeout=15.0)
        stop_all_lote_workers(timeout=10.0)
        app.dependency_overrides.clear()
        Base.metadata.drop_all(bind=engine)
        if dispose_engine:
            engine.dispose()

    return env_dict, cleanup


@pytest.fixture
def file_db_env(tmp_path):
    """
    Base SQLite en archivo con NullPool + WAL para tests concurrentes reales entre
    FastAPI TestClient y worker threads de facturacion en segundo plano.
    """
    db_file = tmp_path / "lote_masivo_test.db"
    engine = create_engine(
        f"sqlite:///{db_file}",
        connect_args={"check_same_thread": False, "timeout": 30},
        poolclass=NullPool,
    )

    @event.listens_for(engine, "connect")
    def _set_sqlite_pragmas(dbapi_connection, connection_record):
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA synchronous=OFF")
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.execute("PRAGMA busy_timeout=30000")
        cursor.close()

    with engine.connect() as conn:
        conn.execute(text("PRAGMA journal_mode=WAL"))
        conn.commit()

    env_dict, cleanup = _build_test_env(engine, dispose_engine=True)
    try:
        yield env_dict
    finally:
        cleanup()


@pytest.fixture
def mem_db_env():
    """
    Base SQLite en memoria (StaticPool) para ejecuciones masivas de 3.000+ facturas.
    """
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )

    @event.listens_for(engine, "connect")
    def _set_fk(dbapi_connection, connection_record):
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()

    env_dict, cleanup = _build_test_env(engine, dispose_engine=True)
    try:
        yield env_dict
    finally:
        cleanup()


def _auth_header(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


@pytest.mark.parametrize(
    "environment,confirmar_real,expected_estado_arca",
    [
        ("mock", False, "MOCK"),
        ("produccion", True, "AUTORIZADA_PRODUCCION"),
    ],
)
def test_lote_masivo_3000_plus_cobranzas_background_completion(
    mem_db_env,
    monkeypatch,
    environment,
    confirmar_real,
    expected_estado_arca,
):
    """
    Verifica ejecucion completa en segundo plano de >3.000 cobranzas en mock y produccion:
    - POST /procesar retorna 202 inmediatamente sin retener la peticion HTTP
    - procesadas == total_items (3.020), sin doble facturacion
    - activo_lock se libera a None al finalizar
    - GET /lotes/{id} expone conteos exactos y GET /lotes/activo retorna activo=False
    """
    arca_service.save_arca_config(
        {
            "environment": environment,
            "cuit": "30712345678",
            "punto_venta_default": 3,
        }
    )

    if environment == "produccion":
        nro_seq = {"val": 0}
        lock = threading.Lock()

        def fake_emitir_prod(self, **kwargs):
            with lock:
                nro_seq["val"] += 1
                nro = nro_seq["val"]
            return {
                "nro_comprobante": nro,
                "cae": f"75{nro:012d}",
                "vencimiento_cae": date(2026, 12, 31),
                "fecha_emision": kwargs.get("fecha_emision") or date(2026, 12, 20),
                "importe_total": kwargs["importe_total"],
                "punto_venta": kwargs["punto_venta"],
                "tipo_comprobante": kwargs["tipo_comprobante"],
                "cuit_cliente": kwargs.get("cuit_cliente"),
            }

        monkeypatch.setattr(ArcaService, "emitir_factura", fake_emitir_prod)

    total_target = 3020
    cob_ids = mem_db_env["seed_cobranzas"](total_target)
    _, fin_token = mem_db_env["create_user_and_token"](
        f"finanzas_{environment}@test.com",
        TipoRolEnum.RESPONSABLE_FINANZAS,
        nombre="Finanzas Masivo",
    )

    client: TestClient = mem_db_env["client"]
    resp = client.post(
        "/api/v1/facturacion/procesar",
        json={
            "cobranza_ids": cob_ids,
            "fecha_emision": "2026-12-20",
            "punto_venta": 3,
            "tipo_comprobante": 6,
            "confirmar_real": confirmar_real,
        },
        headers=_auth_header(fin_token),
    )
    assert resp.status_code == 202
    body = resp.json()
    lote_id = mem_db_env["track_lote"](body["lote_id"])
    assert body["lote"]["total_items"] == total_target
    assert body["lote"]["iniciado_por_nombre"] == "Finanzas Masivo"

    assert wait_for_lote_worker(lote_id, timeout=120.0) is True

    detail_resp = client.get(
        f"/api/v1/facturacion/lotes/{lote_id}",
        headers=_auth_header(fin_token),
    )
    assert detail_resp.status_code == 200
    detail = detail_resp.json()
    assert detail["estado"] == "COMPLETADO"
    assert detail["total_items"] == total_target
    assert detail["procesadas"] == total_target
    assert detail["emitidas_count"] == total_target
    assert detail["fallidas_count"] == 0
    assert detail["canceladas_pendientes_count"] == 0
    assert detail["porcentaje"] == 100
    assert detail["errores"] == []
    assert detail["lote_abortado"] is False

    activo_resp = client.get(
        "/api/v1/facturacion/lotes/activo",
        headers=_auth_header(fin_token),
    )
    assert activo_resp.status_code == 200
    assert activo_resp.json() == {"activo": False, "lote": None}

    with mem_db_env["open_session"]() as db:
        lote_db = db.query(LoteFacturacion).filter(LoteFacturacion.id == lote_id).first()
        assert lote_db is not None
        assert lote_db.activo_lock is None
        assert lote_db.estado == "COMPLETADO"

        facturas_count = db.query(Factura).filter(Factura.cobranza_id.in_(cob_ids[:500])).count()
        total_facturas = db.query(Factura).count()
        assert facturas_count == 500
        assert total_facturas == total_target

        estados_arca = {row[0] for row in db.query(Factura.estado_arca).distinct().all()}
        assert estados_arca == {expected_estado_arca}

        pendientes_restantes = (
            db.query(Cobranza)
            .filter(Cobranza.facturada == False)
            .count()
        )
        assert pendientes_restantes == 0


def test_concurrent_procesar_returns_423_and_stale_heartbeat_recovery_fencing(
    file_db_env, monkeypatch
):
    """
    Verifica:
    1. Dos POST /procesar concurrentes sobre un lote activo retornan 423 Locked al segundo.
    2. Recuperacion segura por stale heartbeat (PENDIENTE con worker_id=None y PROCESANDO
       con heartbeat vencido) bajo competencia concurrente de multiples workers: sin doble
       facturacion y con fencing por attempt que detiene a un worker desplazado.
    """
    cob_ids = file_db_env["seed_cobranzas"](4)
    _, admin_token = file_db_env["create_user_and_token"](
        "admin_conc@test.com", TipoRolEnum.ADMINISTRADOR, nombre="Admin Conc"
    )

    first_started = threading.Event()
    release_first = threading.Event()
    emit_calls: list[int] = []
    emit_lock = threading.Lock()
    nro_counter = {"val": 0}

    def slow_emitir(self, **kwargs):
        with emit_lock:
            nro_counter["val"] += 1
            nro = nro_counter["val"]
            emit_calls.append(nro)
        if nro == 1:
            first_started.set()
            release_first.wait(timeout=10.0)
        return {
            "nro_comprobante": nro,
            "cae": f"75000000000{nro:03d}",
            "vencimiento_cae": date(2026, 12, 31),
            "fecha_emision": date(2026, 12, 20),
            "importe_total": kwargs["importe_total"],
            "punto_venta": kwargs["punto_venta"],
            "tipo_comprobante": kwargs["tipo_comprobante"],
            "cuit_cliente": kwargs.get("cuit_cliente"),
        }

    monkeypatch.setattr(ArcaService, "emitir_factura", slow_emitir)

    client: TestClient = file_db_env["client"]
    resp1 = client.post(
        "/api/v1/facturacion/procesar",
        json={"cobranza_ids": cob_ids[:2], "confirmar_real": True},
        headers=_auth_header(admin_token),
    )
    assert resp1.status_code == 202
    lote1_id = file_db_env["track_lote"](resp1.json()["lote_id"])
    assert first_started.wait(timeout=5.0) is True

    # Mientras el lote 1 sigue activo, un segundo POST /procesar debe ser rechazado con 423
    resp2 = client.post(
        "/api/v1/facturacion/procesar",
        json={"cobranza_ids": cob_ids[2:], "confirmar_real": True},
        headers=_auth_header(admin_token),
    )
    assert resp2.status_code == 423
    assert resp2.headers.get("X-Facturacion-Lote-Activo") == "true"

    release_first.set()
    assert wait_for_lote_worker(lote1_id, timeout=10.0) is True

    # Restauramos emitir rapido para probar recuperacion de lote estancado en PENDIENTE (worker_id=None)
    monkeypatch.setattr(facturacion_lotes, "BATCH_HEARTBEAT_STALE_SECONDS", 5)

    def fast_emitir(self, **kwargs):
        with emit_lock:
            nro_counter["val"] += 1
            nro = nro_counter["val"]
            emit_calls.append(nro)
        return {
            "nro_comprobante": nro,
            "cae": f"75100000000{nro:03d}",
            "vencimiento_cae": date(2026, 12, 31),
            "fecha_emision": date(2026, 12, 20),
            "importe_total": kwargs["importe_total"],
            "punto_venta": kwargs["punto_venta"],
            "tipo_comprobante": kwargs["tipo_comprobante"],
            "cuit_cliente": kwargs.get("cuit_cliente"),
        }

    monkeypatch.setattr(ArcaService, "emitir_factura", fast_emitir)

    stale_hb = datetime.now(timezone.utc) - timedelta(seconds=60)
    with file_db_env["open_session"]() as db:
        lote_pend = LoteFacturacion(
            estado="PENDIENTE",
            activo_lock=1,
            iniciado_por_nombre="Worker Caido Pendiente",
            environment="mock",
            punto_venta=1,
            tipo_comprobante=6,
            total_items=2,
            procesadas=0,
            emitidas_count=0,
            fallidas_count=0,
            canceladas_pendientes_count=0,
            worker_id=None,
            attempt=0,
            heartbeat_at=stale_hb,
        )
        db.add(lote_pend)
        db.flush()
        db.add_all(
            [
                LoteFacturacionItem(lote_id=lote_pend.id, orden=0, cobranza_id=cob_ids[2], estado="PENDIENTE"),
                LoteFacturacionItem(lote_id=lote_pend.id, orden=1, cobranza_id=cob_ids[3], estado="PENDIENTE"),
            ]
        )
        db.commit()
        lote_pend_id = file_db_env["track_lote"](lote_pend.id)

    # Dos workers compiten simultaneamente para recuperar el lote estancado
    barrier = threading.Barrier(2)
    recovered_results: list[list[int]] = []
    res_lock = threading.Lock()

    def _run_recover():
        with file_db_env["open_session"]() as db_worker:
            barrier.wait(timeout=5.0)
            rec = recuperar_lotes_estancados(db_worker, session_factory=file_db_env["SessionFactory"])
            with res_lock:
                recovered_results.append(rec)

    t1 = threading.Thread(target=_run_recover)
    t2 = threading.Thread(target=_run_recover)
    t1.start()
    t2.start()
    t1.join(timeout=10.0)
    t2.join(timeout=10.0)

    # Exactamente un hilo gana el takeover CAS
    winners = [r for r in recovered_results if lote_pend_id in r]
    assert len(winners) == 1
    assert wait_for_lote_worker(lote_pend_id, timeout=10.0) is True

    with file_db_env["open_session"]() as db:
        lote_done = db.query(LoteFacturacion).filter(LoteFacturacion.id == lote_pend_id).first()
        assert lote_done.estado == "COMPLETADO"
        assert lote_done.attempt == 1
        assert lote_done.procesadas == 2
        assert lote_done.emitidas_count == 2
        assert lote_done.activo_lock is None
        assert db.query(Factura).filter(Factura.cobranza_id.in_(cob_ids)).count() == 4

    # Caso B: Lote PROCESANDO estancado con 1 item ya emitido y 1 pendiente + worker desplazado (fencing)
    cob_extra = file_db_env["seed_cobranzas"](2)
    with file_db_env["open_session"]() as db:
        f_prev = Factura(
            cobranza_id=cob_extra[0],
            origen="COBRANZA",
            punto_venta=1,
            tipo_comprobante=6,
            nro_comprobante=9901,
            fecha_emision=date(2026, 12, 19),
            importe_total=124.20,
            cae="75999900001111",
            estado_arca="MOCK",
        )
        cob0 = db.query(Cobranza).filter(Cobranza.id == cob_extra[0]).first()
        cob0.facturada = True
        db.add(f_prev)
        db.flush()

        lote_proc = LoteFacturacion(
            estado="PROCESANDO",
            activo_lock=1,
            iniciado_por_nombre="Worker Caido Proc",
            environment="mock",
            punto_venta=1,
            tipo_comprobante=6,
            total_items=2,
            procesadas=1,
            emitidas_count=1,
            fallidas_count=0,
            canceladas_pendientes_count=0,
            worker_id="dead-worker",
            attempt=1,
            heartbeat_at=stale_hb,
        )
        db.add(lote_proc)
        db.flush()
        db.add_all(
            [
                LoteFacturacionItem(
                    lote_id=lote_proc.id,
                    orden=0,
                    cobranza_id=cob_extra[0],
                    estado="EMITIDA",
                    factura_id=f_prev.id,
                ),
                LoteFacturacionItem(
                    lote_id=lote_proc.id,
                    orden=1,
                    cobranza_id=cob_extra[1],
                    estado="PENDIENTE",
                ),
            ]
        )
        db.commit()
        lote_proc_id = file_db_env["track_lote"](lote_proc.id)

    # Simulamos primero un worker obsoleto con expected_attempt=0 -> debe salir inmediatamente por fencing
    calls_before_fenced = len(emit_calls)
    ejecutar_lote_facturacion(
        lote_proc_id,
        worker_id="stale-worker",
        expected_attempt=0,
        session_factory=file_db_env["SessionFactory"],
    )
    assert len(emit_calls) == calls_before_fenced

    # Ahora recuperamos el lote estancado en PROCESANDO
    with file_db_env["open_session"]() as db:
        recovered_proc = recuperar_lotes_estancados(
            db, session_factory=file_db_env["SessionFactory"]
        )
        assert recovered_proc == [lote_proc_id]

    assert wait_for_lote_worker(lote_proc_id, timeout=10.0) is True

    with file_db_env["open_session"]() as db:
        lote_proc_done = db.query(LoteFacturacion).filter(LoteFacturacion.id == lote_proc_id).first()
        assert lote_proc_done.estado == "COMPLETADO"
        assert lote_proc_done.attempt == 2
        assert lote_proc_done.procesadas == 2
        assert lote_proc_done.emitidas_count == 2
        assert lote_proc_done.activo_lock is None
        # Solo se emitio cob_extra[1] (1 llamada nueva, sin re-emitir cob_extra[0])
        assert len(emit_calls) == calls_before_fenced + 1
        assert db.query(Factura).filter(Factura.cobranza_id.in_(cob_extra)).count() == 2


def test_global_423_write_lock_and_auth_control_exemptions_even_with_creditos_disabled(
    file_db_env,
):
    """
    Verifica el middleware global 423 Locked durante un lote activo:
    - Rechaza POST, PUT, PATCH, DELETE en toda la API (incluyendo /api/usuarios/me/password,
      /api/v1/auxiliares/.../data, /api/v1/facturacion/emitir-individual, /api/v1/clientes)
      sin filtrar nombres/conteos en el detail ni registrar RegistroAuditoria.
    - /api/auth/login, /api/auth/refresh, /api/auth/logout, GET /lotes/activo, GET /lotes/{id},
      y POST /lotes/{id}/cancelar funcionan normalmente incluso con modulo 'creditos' deshabilitado
      o usuario externo.
    """
    admin_id, admin_token = file_db_env["create_user_and_token"](
        "admin_423@test.com", TipoRolEnum.ADMINISTRADOR, nombre="Admin Secret Name"
    )
    _, ext_token = file_db_env["create_user_and_token"](
        "ext_423@test.com", TipoRolEnum.COMERCIALIZADOR, nombre="Socio Externo"
    )

    with file_db_env["open_session"]() as db:
        # Deshabilitamos modulo creditos para validar exencion de polling/cancelacion
        db.add(ModuloSistema(codigo="creditos", nombre="Créditos", activo=False))
        db.add(ModuloSistema(codigo="finanzas", nombre="Finanzas", activo=True))
        cliente = Cliente(
            cuil="20333444559",
            documento="33344455",
            apellido="Gomez",
            nombre="Carlos",
            fecha_nacimiento=date(1988, 3, 15),
        )
        db.add(cliente)
        lote = LoteFacturacion(
            estado="PROCESANDO",
            activo_lock=1,
            iniciado_por_usuario_id=admin_id,
            iniciado_por_nombre="Admin Secret Name",
            environment="produccion",
            punto_venta=1,
            tipo_comprobante=6,
            total_items=3500,
            procesadas=1200,
            emitidas_count=1200,
            fallidas_count=0,
            canceladas_pendientes_count=0,
            worker_id="manual-active-worker",
            attempt=1,
            heartbeat_at=datetime.now(timezone.utc),
        )
        db.add(lote)
        db.commit()
        lote_id = lote.id
        audit_before = db.query(RegistroAuditoria).count()

    client: TestClient = file_db_env["client"]

    blocked_requests: list[tuple[str, str, dict | None]] = [
        (
            "PUT",
            "/api/usuarios/me/password",
            {"current_password": "TestPass123!", "new_password": "NewPass456!"},
        ),
        (
            "POST",
            "/api/v1/auxiliares/provincias/data",
            {"page": 1, "size": 10},
        ),
        (
            "POST",
            "/api/v1/auxiliares/provincias",
            {"nombre": "Misiones Test"},
        ),
        (
            "POST",
            "/api/v1/facturacion/emitir-individual",
            {
                "punto_venta": 1,
                "tipo_comprobante": 6,
                "razon_social_receptor": "Test",
                "items": [{"descripcion": "Item", "cantidad": 1, "precio_unitario": 100}],
            },
        ),
        (
            "POST",
            "/api/v1/clientes",
            {"cuil": "20111222334", "documento": "11122233", "apellido": "A", "nombre": "B"},
        ),
        (
            "PUT",
            "/api/v1/clientes/20333444559",
            {"nombre": "Carlos Editado"},
        ),
        (
            "PATCH",
            "/api/v1/creditos/999/estado",
            {"estado": "ACTIVO"},
        ),
        (
            "DELETE",
            "/api/v1/clientes/20333444559",
            None,
        ),
    ]

    for method, url, payload in blocked_requests:
        resp = client.request(
            method,
            url,
            json=payload,
            headers=_auth_header(admin_token),
        )
        assert resp.status_code == 423, f"{method} {url} devolvio {resp.status_code}"
        assert resp.headers.get("X-Facturacion-Lote-Activo") == "true"
        detail = resp.json().get("detail", "")
        assert "Admin Secret Name" not in detail
        assert "3500" not in detail
        assert "1200" not in detail

    with file_db_env["open_session"]() as db:
        assert db.query(RegistroAuditoria).count() == audit_before

    # Endpoints de autenticacion continuan operando normalmente
    login_resp = client.post(
        "/api/auth/login",
        data={"username": "admin_423@test.com", "password": "TestPass123!"},
    )
    assert login_resp.status_code == 200
    fresh_admin_token = login_resp.json()["access_token"]

    refresh_resp = client.post(
        "/api/auth/refresh",
        headers=_auth_header(fresh_admin_token),
    )
    assert refresh_resp.status_code == 200
    refreshed_token = refresh_resp.json()["access_token"]

    # Consulta de estado de lote permitida incluso con modulo creditos deshabilitado y para externos
    for tok in (refreshed_token, ext_token):
        act = client.get("/api/v1/facturacion/lotes/activo", headers=_auth_header(tok))
        assert act.status_code == 200
        assert act.json()["activo"] is True

        det = client.get(f"/api/v1/facturacion/lotes/{lote_id}", headers=_auth_header(tok))
        assert det.status_code == 200

    # Cancelacion permitida incluso con modulo creditos deshabilitado
    cancel_resp = client.post(
        f"/api/v1/facturacion/lotes/{lote_id}/cancelar",
        headers=_auth_header(refreshed_token),
    )
    assert cancel_resp.status_code == 200
    assert cancel_resp.json()["cancelacion_solicitada"] is True

    # Logout funciona normalmente
    logout_resp = client.post("/api/auth/logout", headers=_auth_header(refreshed_token))
    assert logout_resp.status_code == 200


def test_role_visibility_and_redaction_rules(file_db_env):
    """
    Verifica visibilidad diferenciada por rol:
    - Internos: ven barra/porcentaje/conteos/iniciado_por_nombre/puede_cancelar
    - Externos (COMERCIALIZADOR, ANALISTA_EXTERNO, GERENTE_EXTERNO): solo aviso generico
    - Internos no iniciadores sin rol financiero/auditor (OPERADOR_COBRANZAS, OFICIAL_CREDITO,
      OPERADOR_INVERSIONES): errores y motivo_aborto redactados en GET /lotes/{id}
    """
    cob_ids = file_db_env["seed_cobranzas"](2)
    _, initiator_token = file_db_env["create_user_and_token"](
        "init_vis@test.com", TipoRolEnum.RESPONSABLE_FINANZAS, nombre="Laura Finanzas"
    )
    init_id, _ = file_db_env["create_user_and_token"](
        "init_owner@test.com", TipoRolEnum.OPERADOR_COBRANZAS, nombre="Iniciador Interno"
    )
    _, admin_token = file_db_env["create_user_and_token"](
        "admin_vis@test.com", TipoRolEnum.ADMINISTRADOR, nombre="Admin Vis"
    )
    _, auditor_token = file_db_env["create_user_and_token"](
        "auditor_vis@test.com", TipoRolEnum.AUDITOR, nombre="Auditor Vis"
    )
    _, socio_token = file_db_env["create_user_and_token"](
        "socio_vis@test.com", TipoRolEnum.SOCIO, nombre="Socio Vis"
    )
    _, cob_other_token = file_db_env["create_user_and_token"](
        "cob_other@test.com", TipoRolEnum.OPERADOR_COBRANZAS, nombre="Otro Cobranzas"
    )
    _, oficial_token = file_db_env["create_user_and_token"](
        "oficial_vis@test.com", TipoRolEnum.OFICIAL_CREDITO, nombre="Oficial Cred"
    )
    _, inv_token = file_db_env["create_user_and_token"](
        "inv_vis@test.com", TipoRolEnum.OPERADOR_INVERSIONES, nombre="Operador Inv"
    )
    ext_tokens = [
        file_db_env["create_user_and_token"]("com_vis@test.com", TipoRolEnum.COMERCIALIZADOR)[1],
        file_db_env["create_user_and_token"]("ana_vis@test.com", TipoRolEnum.ANALISTA_EXTERNO)[1],
        file_db_env["create_user_and_token"]("ger_vis@test.com", TipoRolEnum.GERENTE_EXTERNO)[1],
    ]

    with file_db_env["open_session"]() as db:
        active_lote = LoteFacturacion(
            estado="PROCESANDO",
            activo_lock=1,
            iniciado_por_usuario_id=init_id,
            iniciado_por_nombre="Iniciador Interno",
            environment="produccion",
            punto_venta=1,
            tipo_comprobante=6,
            total_items=3200,
            procesadas=1240,
            emitidas_count=1238,
            fallidas_count=2,
            canceladas_pendientes_count=0,
            worker_id="w-vis",
            attempt=1,
            heartbeat_at=datetime.now(timezone.utc),
        )
        aborted_lote = LoteFacturacion(
            estado="ABORTADO_ARCA",
            activo_lock=None,
            iniciado_por_usuario_id=init_id,
            iniciado_por_nombre="Iniciador Interno",
            environment="produccion",
            punto_venta=1,
            tipo_comprobante=6,
            total_items=2,
            procesadas=1,
            emitidas_count=0,
            fallidas_count=1,
            canceladas_pendientes_count=1,
            lote_abortado=True,
            motivo_aborto="WSFEv1 inaccesible: certificado expirado",
            worker_id="w-aborted",
            attempt=1,
            heartbeat_at=datetime.now(timezone.utc),
        )
        db.add_all([active_lote, aborted_lote])
        db.flush()
        db.add_all(
            [
                LoteFacturacionItem(
                    lote_id=aborted_lote.id,
                    orden=0,
                    cobranza_id=cob_ids[0],
                    estado="FALLIDA",
                    error_mensaje="Error secreto detalle cobranza",
                ),
                LoteFacturacionItem(
                    lote_id=aborted_lote.id,
                    orden=1,
                    cobranza_id=cob_ids[1],
                    estado="CANCELADA",
                ),
            ]
        )
        db.commit()
        active_id = active_lote.id
        aborted_id = aborted_lote.id

    client: TestClient = file_db_env["client"]

    # 1. Externos: solo aviso generico en /lotes/activo y /lotes/{id}
    for tok in ext_tokens:
        act_ext = client.get("/api/v1/facturacion/lotes/activo", headers=_auth_header(tok)).json()
        assert act_ext["activo"] is True
        lote_ext = act_ext["lote"]
        assert lote_ext["es_externo"] is True
        assert lote_ext["puede_cancelar"] is False
        assert "en curso" in lote_ext["mensaje"].lower()
        for forbidden_key in (
            "total_items",
            "procesadas",
            "emitidas_count",
            "fallidas_count",
            "porcentaje",
            "iniciado_por_nombre",
            "errores",
            "motivo_aborto",
        ):
            assert forbidden_key not in lote_ext

        det_ext = client.get(f"/api/v1/facturacion/lotes/{aborted_id}", headers=_auth_header(tok)).json()
        assert det_ext["es_externo"] is True
        assert det_ext["finalizado"] is True
        assert "errores" not in det_ext
        assert "motivo_aborto" not in det_ext
        assert "iniciado_por_nombre" not in det_ext

    # 2. Internos en /lotes/activo: ven progreso y si pueden cancelar
    act_admin = client.get("/api/v1/facturacion/lotes/activo", headers=_auth_header(admin_token)).json()["lote"]
    assert act_admin["es_externo"] is False
    assert act_admin["procesadas"] == 1240
    assert act_admin["total_items"] == 3200
    assert act_admin["porcentaje"] == 38
    assert act_admin["iniciado_por_nombre"] == "Iniciador Interno"
    assert act_admin["puede_cancelar"] is True

    act_other = client.get("/api/v1/facturacion/lotes/activo", headers=_auth_header(cob_other_token)).json()["lote"]
    assert act_other["es_externo"] is False
    assert act_other["procesadas"] == 1240
    assert act_other["puede_cancelar"] is False

    # 3. Redaccion de errores y motivo_aborto en GET /lotes/{id} y GET /lotes
    for visible_tok in (admin_token, auditor_token, initiator_token, socio_token):
        det_vis = client.get(f"/api/v1/facturacion/lotes/{aborted_id}", headers=_auth_header(visible_tok)).json()
        assert det_vis["motivo_aborto"] == "WSFEv1 inaccesible: certificado expirado"
        assert det_vis["errores"] == [
            {"cobranza_id": cob_ids[0], "error": "Error secreto detalle cobranza"}
        ]

    # SOCIO en /lotes/activo, /lotes y bloqueo 403 en /cancelar y /anular-masivo*
    act_socio = client.get("/api/v1/facturacion/lotes/activo", headers=_auth_header(socio_token)).json()["lote"]
    assert act_socio["es_externo"] is False
    assert act_socio["procesadas"] == 1240
    assert act_socio["puede_cancelar"] is False

    lotes_socio_resp = client.get("/api/v1/facturacion/lotes", headers=_auth_header(socio_token))
    assert lotes_socio_resp.status_code == 200
    lotes_socio_items = {it["id"]: it for it in lotes_socio_resp.json()["items"]}
    assert lotes_socio_items[aborted_id]["motivo_aborto"] == "WSFEv1 inaccesible: certificado expirado"
    assert lotes_socio_items[aborted_id]["puede_cancelar"] is False
    assert lotes_socio_items[active_id]["puede_cancelar"] is False

    assert (
        client.post(
            f"/api/v1/facturacion/lotes/{active_id}/cancelar",
            headers=_auth_header(socio_token),
        ).status_code
        == 403
    )

    # Liberar lock activo para verificar que /anular-masivo* devuelve 403 (y no 423) para SOCIO
    with file_db_env["open_session"]() as db:
        lote_act_db = db.query(LoteFacturacion).filter(LoteFacturacion.id == active_id).first()
        lote_act_db.activo_lock = None
        lote_act_db.estado = "COMPLETADO"
        db.commit()

    assert (
        client.post(
            "/api/v1/facturacion/anular-masivo/preview",
            json={"lote_origen_id": aborted_id},
            headers=_auth_header(socio_token),
        ).status_code
        == 403
    )
    assert (
        client.post(
            "/api/v1/facturacion/anular-masivo",
            json={"lote_origen_id": aborted_id, "motivo": "Test"},
            headers=_auth_header(socio_token),
        ).status_code
        == 403
    )

    for redacted_tok in (cob_other_token, oficial_token, inv_token):
        det_red = client.get(f"/api/v1/facturacion/lotes/{aborted_id}", headers=_auth_header(redacted_tok)).json()
        assert det_red["motivo_aborto"] is None
        assert det_red["errores"] == []


def test_cancellation_authorization_and_clean_stop_between_invoices(
    file_db_env, monkeypatch
):
    """
    Verifica cancelacion:
    - Solo iniciador o ADMINISTRADOR pueden cancelar (403 para otros roles)
    - Detiene el lote entre comprobante y comprobante, dejando firmes las ya autorizadas
      y marcando pendientes restantes como CANCELADA con activo_lock = None
    """
    cob_ids = file_db_env["seed_cobranzas"](5)
    _, fin_init_token = file_db_env["create_user_and_token"](
        "fin_cancel_init@test.com", TipoRolEnum.RESPONSABLE_FINANZAS, nombre="Finanzas Init"
    )
    _, gerente_token = file_db_env["create_user_and_token"](
        "gerente_cancel@test.com", TipoRolEnum.GERENTE, nombre="Gerente No Init"
    )
    _, ext_token = file_db_env["create_user_and_token"](
        "ext_cancel@test.com", TipoRolEnum.COMERCIALIZADOR
    )
    _, admin_token = file_db_env["create_user_and_token"](
        "admin_cancel@test.com", TipoRolEnum.ADMINISTRADOR, nombre="Admin Cancelador"
    )

    first_committed_entered_second = threading.Event()
    allow_second_finish = threading.Event()
    calls = {"count": 0}

    def controlled_emitir(self, **kwargs):
        calls["count"] += 1
        nro = calls["count"]
        if nro == 2:
            first_committed_entered_second.set()
            allow_second_finish.wait(timeout=10.0)
        return {
            "nro_comprobante": nro,
            "cae": f"75200000000{nro:03d}",
            "vencimiento_cae": date(2026, 12, 31),
            "fecha_emision": date(2026, 12, 20),
            "importe_total": kwargs["importe_total"],
            "punto_venta": kwargs["punto_venta"],
            "tipo_comprobante": kwargs["tipo_comprobante"],
            "cuit_cliente": kwargs.get("cuit_cliente"),
        }

    monkeypatch.setattr(ArcaService, "emitir_factura", controlled_emitir)

    client: TestClient = file_db_env["client"]
    start_resp = client.post(
        "/api/v1/facturacion/procesar",
        json={"cobranza_ids": cob_ids, "confirmar_real": True},
        headers=_auth_header(fin_init_token),
    )
    assert start_resp.status_code == 202
    lote_id = file_db_env["track_lote"](start_resp.json()["lote_id"])
    assert first_committed_entered_second.wait(timeout=5.0) is True

    # Roles no autorizados reciben 403
    for unauthorized_tok in (gerente_token, ext_token):
        forbid_resp = client.post(
            f"/api/v1/facturacion/lotes/{lote_id}/cancelar",
            headers=_auth_header(unauthorized_tok),
        )
        assert forbid_resp.status_code == 403

    # ADMINISTRADOR (aunque no sea el iniciador) puede cancelar
    cancel_resp = client.post(
        f"/api/v1/facturacion/lotes/{lote_id}/cancelar",
        headers=_auth_header(admin_token),
    )
    assert cancel_resp.status_code == 200
    assert cancel_resp.json()["cancelacion_solicitada"] is True

    allow_second_finish.set()
    assert wait_for_lote_worker(lote_id, timeout=10.0) is True

    # Ya cancelado -> idempotente 200
    idem_resp = client.post(
        f"/api/v1/facturacion/lotes/{lote_id}/cancelar",
        headers=_auth_header(fin_init_token),
    )
    assert idem_resp.status_code == 200
    assert idem_resp.json()["estado"] == "CANCELADO"

    detail = client.get(
        f"/api/v1/facturacion/lotes/{lote_id}",
        headers=_auth_header(fin_init_token),
    ).json()
    assert detail["estado"] == "CANCELADO"
    assert detail["emitidas_count"] == 2
    assert detail["canceladas_pendientes_count"] == 3
    assert detail["procesadas"] == 2
    assert calls["count"] == 2

    with file_db_env["open_session"]() as db:
        lote_db = db.query(LoteFacturacion).filter(LoteFacturacion.id == lote_id).first()
        assert lote_db.activo_lock is None
        assert lote_db.cancelado_por_nombre == "Admin Cancelador"
        assert db.query(Cobranza).filter(Cobranza.id.in_(cob_ids), Cobranza.facturada == True).count() == 2
        assert db.query(Cobranza).filter(Cobranza.id.in_(cob_ids), Cobranza.facturada == False).count() == 3
        assert (
            db.query(LoteFacturacionItem)
            .filter(LoteFacturacionItem.lote_id == lote_id, LoteFacturacionItem.estado == "CANCELADA")
            .count()
            == 3
        )


def test_error_handling_individual_continues_and_structural_arca_aborts(
    file_db_env, monkeypatch
):
    """
    Verifica manejo de errores:
    1. Error puntual (400 / code 10015): continua hasta 100%, COMPLETADO_CON_ERRORES, errores listados.
    2. Error estructural (_es_error_estructural_arca, ej. 502): circuit breaker ABORTADO_ARCA,
       deja firmes las ya emitidas, marca pendientes como CANCELADA, informa motivo_aborto y libera lock.
    """
    arca_service.save_arca_config(
        {"environment": "homologacion", "cuit": "30712345678", "punto_venta_default": 2}
    )

    cob_ids_ind = file_db_env["seed_cobranzas"](5)
    cob_ids_abort = file_db_env["seed_cobranzas"](5)
    _, fin_token = file_db_env["create_user_and_token"](
        "fin_err@test.com", TipoRolEnum.RESPONSABLE_FINANZAS, nombre="Fin Errores"
    )
    client: TestClient = file_db_env["client"]

    # Caso 1: error individual en item 2 -> continua hasta 100%
    ind_calls = {"count": 0}

    def fake_emitir_individual_err(self, **kwargs):
        ind_calls["count"] += 1
        n = ind_calls["count"]
        if n == 2:
            raise ArcaServiceError(
                "ARCA rechazo el comprobante: [10015] DocNro invalido",
                code="10015",
                status_http=400,
            )
        return {
            "nro_comprobante": n,
            "cae": f"75300000000{n:03d}",
            "vencimiento_cae": date(2026, 12, 31),
            "fecha_emision": date(2026, 12, 20),
            "importe_total": kwargs["importe_total"],
            "punto_venta": kwargs["punto_venta"],
            "tipo_comprobante": kwargs["tipo_comprobante"],
            "cuit_cliente": kwargs.get("cuit_cliente"),
        }

    monkeypatch.setattr(ArcaService, "emitir_factura", fake_emitir_individual_err)
    resp_ind = client.post(
        "/api/v1/facturacion/procesar",
        json={"cobranza_ids": cob_ids_ind, "confirmar_real": True},
        headers=_auth_header(fin_token),
    )
    assert resp_ind.status_code == 202
    lote_ind_id = file_db_env["track_lote"](resp_ind.json()["lote_id"])
    assert wait_for_lote_worker(lote_ind_id, timeout=10.0) is True

    det_ind = client.get(
        f"/api/v1/facturacion/lotes/{lote_ind_id}",
        headers=_auth_header(fin_token),
    ).json()
    assert ind_calls["count"] == 5
    assert det_ind["estado"] == "COMPLETADO_CON_ERRORES"
    assert det_ind["procesadas"] == 5
    assert det_ind["porcentaje"] == 100
    assert det_ind["emitidas_count"] == 4
    assert det_ind["fallidas_count"] == 1
    assert det_ind["lote_abortado"] is False
    assert det_ind["motivo_aborto"] is None
    assert len(det_ind["errores"]) == 1
    assert det_ind["errores"][0]["cobranza_id"] == cob_ids_ind[1]
    assert "10015" in det_ind["errores"][0]["error"]

    # Lote finalizado -> cancelar retorna 409 Conflict
    assert (
        client.post(
            f"/api/v1/facturacion/lotes/{lote_ind_id}/cancelar",
            headers=_auth_header(fin_token),
        ).status_code
        == 409
    )

    # Caso 2: error estructural ARCA en el 3er comprobante -> circuit breaker
    abort_calls = {"count": 0}

    def fake_emitir_structural_err(self, **kwargs):
        abort_calls["count"] += 1
        n = abort_calls["count"]
        if n == 3:
            raise ArcaServiceError(
                "Error de red al conectar con WSFEv1",
                status_http=502,
            )
        return {
            "nro_comprobante": 100 + n,
            "cae": f"75400000000{n:03d}",
            "vencimiento_cae": date(2026, 12, 31),
            "fecha_emision": date(2026, 12, 20),
            "importe_total": kwargs["importe_total"],
            "punto_venta": kwargs["punto_venta"],
            "tipo_comprobante": kwargs["tipo_comprobante"],
            "cuit_cliente": kwargs.get("cuit_cliente"),
        }

    monkeypatch.setattr(ArcaService, "emitir_factura", fake_emitir_structural_err)
    resp_abort = client.post(
        "/api/v1/facturacion/procesar",
        json={"cobranza_ids": cob_ids_abort, "confirmar_real": True},
        headers=_auth_header(fin_token),
    )
    assert resp_abort.status_code == 202
    lote_abort_id = file_db_env["track_lote"](resp_abort.json()["lote_id"])
    assert wait_for_lote_worker(lote_abort_id, timeout=10.0) is True

    det_abort = client.get(
        f"/api/v1/facturacion/lotes/{lote_abort_id}",
        headers=_auth_header(fin_token),
    ).json()
    assert abort_calls["count"] == 3
    assert det_abort["estado"] == "ABORTADO_ARCA"
    assert det_abort["lote_abortado"] is True
    assert "WSFEv1" in det_abort["motivo_aborto"]
    assert det_abort["emitidas_count"] == 2
    assert det_abort["fallidas_count"] == 1
    assert det_abort["canceladas_pendientes_count"] == 2
    assert len(det_abort["errores"]) == 1
    assert det_abort["errores"][0]["cobranza_id"] == cob_ids_abort[2]

    with file_db_env["open_session"]() as db:
        lote_abort_db = (
            db.query(LoteFacturacion).filter(LoteFacturacion.id == lote_abort_id).first()
        )
        assert lote_abort_db.activo_lock is None
        assert (
            db.query(Cobranza)
            .filter(Cobranza.id.in_(cob_ids_abort), Cobranza.facturada == True)
            .count()
            == 2
        )
        assert (
            db.query(Cobranza)
            .filter(Cobranza.id.in_(cob_ids_abort), Cobranza.facturada == False)
            .count()
            == 3
        )
