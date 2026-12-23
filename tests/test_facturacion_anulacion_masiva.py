from __future__ import annotations

from contextlib import contextmanager
from datetime import date, datetime, timedelta, timezone
import io
import json
import threading
import time

from fastapi.testclient import TestClient
import pandas as pd
import pytest
from sqlalchemy import create_engine, event, insert, text
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import NullPool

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
    Provincia,
    SocioComercial,
    TipoCobranzaEnum,
    TipoCredito,
    TipoOperacionCartera,
    get_db,
)
from src.database.models.auth import (
    ModoAlcanceExternoEnum,
    Rol,
    TipoRolEnum,
    Usuario,
)
from src.database.models.creditos.cobranzas import EstadoProcesoEnum, Proceso, TipoProcesoEnum
from src.database.models.creditos.facturacion import (
    CODIGOS_NOTA_CREDITO,
    Factura,
    LoteFacturacion,
    LoteFacturacionItem,
)
from src.logic.creditos.facturacion_lotes import (
    stop_all_lote_workers,
    wait_for_lote_worker,
)
import src.services.arca_service as arca_service
from src.services.arca_service import ArcaService, reconciliar_cae_contingencia


@pytest.fixture(autouse=True)
def isolated_arca_dir(tmp_path, monkeypatch):
    """Aisla archivos/config/contingencia de ARCA en tmp_path (modo mock por defecto)."""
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


@pytest.fixture
def env(tmp_path):
    """
    Base SQLite en archivo con NullPool + WAL + PRAGMA foreign_keys=ON para tests
    concurrentes reales entre FastAPI TestClient y background workers de lotes.
    """
    db_file = tmp_path / "anulacion_masiva_test.db"
    engine = create_engine(
        f"sqlite:///{db_file}",
        connect_args={"check_same_thread": False, "timeout": 30},
        poolclass=NullPool,
    )

    @event.listens_for(engine, "connect")
    def _set_sqlite_pragmas(dbapi_connection, _connection_record):
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA synchronous=OFF")
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.execute("PRAGMA busy_timeout=30000")
        cursor.close()

    with engine.connect() as conn:
        conn.execute(text("PRAGMA journal_mode=WAL"))
        conn.commit()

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

    def create_user(
        email: str,
        rol_enum: TipoRolEnum,
        *,
        nombre: str | None = None,
        socio_id: int | None = None,
    ) -> tuple[int, str]:
        with open_session() as db:
            rol = db.query(Rol).filter(Rol.nombre == rol_enum).first()
            if rol is None:
                rol = Rol(nombre=rol_enum)
                db.add(rol)
                db.flush()

            modo = (
                ModoAlcanceExternoEnum.PROPIO
                if rol_enum == TipoRolEnum.COMERCIALIZADOR
                else (
                    ModoAlcanceExternoEnum.TODO_SOCIO
                    if rol_enum in (TipoRolEnum.ANALISTA_EXTERNO, TipoRolEnum.GERENTE_EXTERNO)
                    else None
                )
            )
            user = Usuario(
                email=email,
                hashed_password=get_password_hash("TestPass123!"),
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
            return int(user.id), token

    def seed_base_credit(
        *,
        prov_nombre: str = "CHUBUT",
        socio_nombre: str = "Socio Origen SA",
        cuil: str = "20999999999",
        documento: str = "99999999",
    ) -> dict[str, int]:
        with open_session() as db:
            prov = db.query(Provincia).filter(Provincia.nombre == prov_nombre).first()
            if prov is None:
                prov = Provincia(nombre=prov_nombre)
                db.add(prov)
                db.flush()

            socio = db.query(SocioComercial).filter(SocioComercial.razon_social == socio_nombre).first()
            if socio is None:
                socio = SocioComercial(
                    razon_social=socio_nombre,
                    cuit=f"30{100000000 + prov.id}",
                    domicilio_legal="Calle 100",
                    contacto_nombre="Contacto",
                    mail="socio@test.com",
                    telefono="123456",
                    dia_corte=28,
                )
                db.add(socio)
                db.flush()

            cliente = db.query(Cliente).filter(Cliente.cuil == cuil).first()
            if cliente is None:
                cliente = Cliente(
                    cuil=cuil,
                    documento=documento,
                    apellido="Perez",
                    nombre="Juan",
                    fecha_nacimiento=date(1990, 1, 1),
                    calle="Av. Fontana",
                    calle_nro="450",
                    localidad="Rawson",
                    id_provincia=prov.id,
                )
                db.add(cliente)
                db.flush()

            cartera = db.query(Cartera).filter(Cartera.socio_id == socio.id).first()
            if cartera is None:
                cartera = Cartera(
                    nombre=f"Cartera {socio_nombre}",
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
                capital=1000.0,
                tna_c_iva=0.45,
                plazo=1,
                fecha_emision=date(2026, 10, 1),
                tipo_credito=TipoCredito.FRANCES,
                dia_vencimiento=10,
            )
            db.add(credito)
            db.commit()
            return {
                "provincia_id": int(prov.id),
                "socio_id": int(socio.id),
                "cartera_id": int(cartera.id),
                "credito_id": int(credito.id),
            }

    def track_lote(lote_id: int) -> int:
        tracked_lote_ids.append(int(lote_id))
        return int(lote_id)

    try:
        yield {
            "engine": engine,
            "SessionFactory": SessionFactory,
            "open_session": open_session,
            "client": TestClient(app),
            "create_user": create_user,
            "seed_base_credit": seed_base_credit,
            "track_lote": track_lote,
        }
    finally:
        for lid in tracked_lote_ids:
            wait_for_lote_worker(lid, timeout=15.0)
        stop_all_lote_workers(timeout=10.0)
        app.dependency_overrides.clear()
        Base.metadata.drop_all(bind=engine)
        engine.dispose()


def _auth(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def _seed_invoiced_cobranzas_in_lote(
    env,
    *,
    count: int = 2,
    fecha_factura: date | None = None,
    punto_venta: int = 1,
    tipo_comprobante: int = 6,
    estado_arca: str = "MOCK",
    lote_estado: str = "COMPLETADO",
    user_id: int | None = None,
    capital: float = 100.0,
    interes: float = 20.0,
    iva: float = 4.20,
) -> dict:
    base = env["seed_base_credit"]()
    fecha_eff = fecha_factura or date.today()
    with env["open_session"]() as db:
        proceso = Proceso(
            tipo=TipoProcesoEnum.MASIVO_CSV,
            estado=EstadoProcesoEnum.COMPLETADO,
            descripcion="Proceso test",
        )
        db.add(proceso)
        db.flush()

        lote = LoteFacturacion(
            tipo_lote="EMISION",
            estado=lote_estado,
            iniciado_por_usuario_id=user_id,
            iniciado_por_nombre="Seeder",
            environment="mock" if estado_arca == "MOCK" else "produccion",
            punto_venta=punto_venta,
            tipo_comprobante=tipo_comprobante,
            fecha_emision=fecha_eff,
            total_items=count,
            procesadas=count,
            emitidas_count=count,
            fallidas_count=0,
            heartbeat_at=datetime.now(timezone.utc),
        )
        db.add(lote)
        db.flush()

        max_nro = (
            db.query(Factura.nro_comprobante)
            .filter(
                Factura.punto_venta == punto_venta,
                Factura.tipo_comprobante == tipo_comprobante,
            )
            .order_by(Factura.nro_comprobante.desc())
            .first()
        )
        next_nro = (int(max_nro[0]) if max_nro else 0) + 1

        cob_ids: list[int] = []
        fact_ids: list[int] = []
        for idx in range(count):
            cuota = Cuota(
                credito_id=base["credito_id"],
                nro_cuota=idx + 1,
                fecha_vencimiento=fecha_eff,
                capital=capital,
                interes=interes,
                iva=iva,
                estado=EstadoCuota.CANCELADA.value,
            )
            db.add(cuota)
            db.flush()

            cob = Cobranza(
                cuota_id=cuota.id,
                proceso_id=proceso.id,
                tipo_cobranza=TipoCobranzaEnum.COMUN.value,
                capital=capital,
                interes=interes,
                iva=iva,
                fecha=fecha_eff,
                facturada=True,
            )
            db.add(cob)
            db.flush()

            fac = Factura(
                cobranza_id=cob.id,
                cobranza_id_origen=cob.id,
                origen="COBRANZA",
                punto_venta=punto_venta,
                tipo_comprobante=tipo_comprobante,
                nro_comprobante=next_nro + idx,
                fecha_emision=fecha_eff,
                concepto_arca=2,
                tipo_doc_receptor="CUIL",
                cuit_cliente="20999999999",
                razon_social_receptor="Perez, Juan",
                domicilio_receptor="Av. Fontana 450, Rawson",
                condicion_iva_receptor="Consumidor Final",
                provincia_id=base["provincia_id"],
                importe_no_gravado=capital,
                neto_gravado_21=interes,
                iva_21=iva,
                importe_total=round(capital + interes + iva, 2),
                cae=f"74{next_nro + idx:012d}",
                vencimiento_cae=fecha_eff + timedelta(days=10),
                estado_arca=estado_arca,
            )
            db.add(fac)
            db.flush()

            db.add(
                LoteFacturacionItem(
                    lote_id=lote.id,
                    orden=idx + 1,
                    cobranza_id=cob.id,
                    estado="EMITIDA",
                    factura_id=fac.id,
                )
            )
            cob_ids.append(int(cob.id))
            fact_ids.append(int(fac.id))

        db.commit()
        return {
            **base,
            "proceso_id": int(proceso.id),
            "lote_id": int(lote.id),
            "cobranza_ids": cob_ids,
            "factura_ids": fact_ids,
        }


# ---------------------------------------------------------------------------
# 1. Permissions & Global Atomic Lock
# ---------------------------------------------------------------------------

@pytest.mark.parametrize(
    "rol_enum,allowed",
    [
        (TipoRolEnum.ADMINISTRADOR, True),
        (TipoRolEnum.GERENTE, True),
        (TipoRolEnum.RESPONSABLE_FINANZAS, True),
        (TipoRolEnum.AUDITOR, False),
        (TipoRolEnum.OPERADOR_COBRANZAS, False),
        (TipoRolEnum.COMERCIALIZADOR, False),
    ],
)
def test_permissions_anular_masivo_preview_and_execute(env, rol_enum, allowed):
    seeded = _seed_invoiced_cobranzas_in_lote(env, count=1)
    _, token = env["create_user"](f"user_{rol_enum.name.lower()}@test.com", rol_enum)
    client: TestClient = env["client"]

    prev_resp = client.post(
        "/api/v1/facturacion/anular-masivo/preview",
        json={"lote_origen_id": seeded["lote_id"]},
        headers=_auth(token),
    )
    exec_resp = client.post(
        "/api/v1/facturacion/anular-masivo",
        json={"lote_origen_id": seeded["lote_id"], "motivo": "Perm test"},
        headers=_auth(token),
    )

    if allowed:
        assert prev_resp.status_code == 200
        assert exec_resp.status_code == 202
        lote_id = env["track_lote"](exec_resp.json()["lote_id"])
        assert wait_for_lote_worker(lote_id, timeout=15.0) is True
    else:
        assert prev_resp.status_code == 403
        assert exec_resp.status_code == 403


def test_lotes_listing_cancel_rbac_and_global_lock_with_external_isolation(env, monkeypatch):
    seeded = _seed_invoiced_cobranzas_in_lote(env, count=2)
    _, admin_token = env["create_user"]("admin@test.com", TipoRolEnum.ADMINISTRADOR)
    gerente1_id, gerente1_token = env["create_user"]("g1@test.com", TipoRolEnum.GERENTE)
    _, gerente2_token = env["create_user"]("g2@test.com", TipoRolEnum.GERENTE)
    _, auditor_token = env["create_user"]("aud@test.com", TipoRolEnum.AUDITOR)
    _, ext_token = env["create_user"](
        "ext@test.com", TipoRolEnum.COMERCIALIZADOR, socio_id=seeded["socio_id"]
    )
    client: TestClient = env["client"]

    # GET /lotes allowed for internal roles, 403 for external
    assert client.get("/api/v1/facturacion/lotes", headers=_auth(auditor_token)).status_code == 200
    assert client.get("/api/v1/facturacion/lotes", headers=_auth(ext_token)).status_code == 403

    # Gate ARCA call to test active lock, cancel RBAC, and external projection
    entered = threading.Event()
    release = threading.Event()
    orig_emitir = ArcaService.emitir_factura

    def gated_emitir(self, *args, **kwargs):
        entered.set()
        release.wait(timeout=10.0)
        return orig_emitir(self, *args, **kwargs)

    monkeypatch.setattr(ArcaService, "emitir_factura", gated_emitir)

    start_resp = client.post(
        "/api/v1/facturacion/anular-masivo",
        json={"lote_origen_id": seeded["lote_id"], "motivo": "Lock test"},
        headers=_auth(gerente1_token),
    )
    assert start_resp.status_code == 202
    nc_lote_id = env["track_lote"](start_resp.json()["lote_id"])
    assert entered.wait(timeout=5.0) is True

    try:
        # 423 Locked on concurrent anular-masivo or procesar
        lock_resp = client.post(
            "/api/v1/facturacion/anular-masivo",
            json={"lote_origen_id": seeded["lote_id"]},
            headers=_auth(admin_token),
        )
        assert lock_resp.status_code == 423
        assert lock_resp.headers.get("X-Facturacion-Lote-Activo") == "true"

        # External user sees strictly generic projection on /lotes/activo and /lotes/{id}
        ext_active = client.get("/api/v1/facturacion/lotes/activo", headers=_auth(ext_token)).json()
        assert ext_active["activo"] is True
        assert ext_active["lote"]["es_externo"] is True
        assert "tipo_lote" not in ext_active["lote"]
        assert "motivo" not in ext_active["lote"]
        assert ext_active["lote"]["puede_cancelar"] is False

        ext_detail = client.get(f"/api/v1/facturacion/lotes/{nc_lote_id}", headers=_auth(ext_token)).json()
        assert ext_detail["es_externo"] is True
        assert "tipo_lote" not in ext_detail

        # Another Gerente cannot cancel; initiator or Admin can
        assert (
            client.post(
                f"/api/v1/facturacion/lotes/{nc_lote_id}/cancelar",
                headers=_auth(gerente2_token),
            ).status_code
            == 403
        )
        cancel_resp = client.post(
            f"/api/v1/facturacion/lotes/{nc_lote_id}/cancelar",
            headers=_auth(admin_token),
        )
        assert cancel_resp.status_code == 200
        assert cancel_resp.json()["cancelacion_solicitada"] is True
    finally:
        release.set()

    assert wait_for_lote_worker(nc_lote_id, timeout=15.0) is True
    final_detail = client.get(
        f"/api/v1/facturacion/lotes/{nc_lote_id}", headers=_auth(gerente1_token)
    ).json()
    assert final_detail["iniciado_por_usuario_id"] == gerente1_id
    assert final_detail["estado"] == "CANCELADO"


# ---------------------------------------------------------------------------
# 2. Selection Scope, Idempotency, Partial Proration & >600 Chunking
# ---------------------------------------------------------------------------

def test_selection_scope_skips_unissued_and_cancelled_and_is_idempotent(env):
    seeded = _seed_invoiced_cobranzas_in_lote(
        env, count=3, lote_estado="ABORTADO_ARCA"
    )
    _, fin_token = env["create_user"]("fin@test.com", TipoRolEnum.RESPONSABLE_FINANZAS)
    client: TestClient = env["client"]

    # Add 1 un-invoiced cobranza to the same proceso + lote (factura_id=None),
    # and mark factura[0] already 100% cancelled via prior NC + a standalone NC row
    with env["open_session"]() as db:
        cuota_extra = Cuota(
            credito_id=seeded["credito_id"],
            nro_cuota=99,
            fecha_vencimiento=date.today(),
            capital=50.0,
            interes=10.0,
            iva=2.10,
            estado=EstadoCuota.CANCELADA.value,
        )
        db.add(cuota_extra)
        db.flush()
        cob_sin_fact = Cobranza(
            cuota_id=cuota_extra.id,
            proceso_id=seeded["proceso_id"],
            tipo_cobranza=TipoCobranzaEnum.COMUN.value,
            capital=50.0,
            interes=10.0,
            iva=2.10,
            fecha=date.today(),
            facturada=False,
        )
        db.add(cob_sin_fact)
        db.flush()
        db.add(
            LoteFacturacionItem(
                lote_id=seeded["lote_id"],
                orden=4,
                cobranza_id=cob_sin_fact.id,
                estado="FALLIDA",
                factura_id=None,
                error_mensaje="Fallo previo",
            )
        )
        f0 = db.query(Factura).filter(Factura.id == seeded["factura_ids"][0]).one()
        nc0 = Factura(
            cobranza_id=None,
            cobranza_id_origen=f0.cobranza_id,
            origen="COBRANZA",
            punto_venta=f0.punto_venta,
            tipo_comprobante=8,
            nro_comprobante=900,
            fecha_emision=date.today(),
            comprobante_asociado_id=f0.id,
            importe_total=f0.importe_total,
            estado_arca="MOCK",
        )
        db.add(nc0)
        db.commit()

    # Preview by aborted lote_origen_id: 2 eligible, 1 sin factura, 1 ya anulada
    prev = client.post(
        "/api/v1/facturacion/anular-masivo/preview",
        json={"lote_origen_id": seeded["lote_id"]},
        headers=_auth(fin_token),
    ).json()
    assert prev["cantidad_facturas"] == 2
    assert prev["omitted_sin_factura"] == 1
    assert prev["omitted_ya_anuladas"] == 1

    # Simulate partial interruption: emit NC only for factura[1] via massive execution,
    # or first check proceso_origen_id returns identical counts
    prev_proc = client.post(
        "/api/v1/facturacion/anular-masivo/preview",
        json={"proceso_origen_id": seeded["proceso_id"]},
        headers=_auth(fin_token),
    ).json()
    assert prev_proc["cantidad_facturas"] == 2
    assert prev_proc["omitted_sin_factura"] == 1
    assert prev_proc["omitted_ya_anuladas"] == 1

    # Run massive NC for the 2 pending invoices
    exec_resp = client.post(
        "/api/v1/facturacion/anular-masivo",
        json={"lote_origen_id": seeded["lote_id"], "motivo": "Idempotencia"},
        headers=_auth(fin_token),
    )
    assert exec_resp.status_code == 202
    lote_nc_id = env["track_lote"](exec_resp.json()["lote_id"])
    assert wait_for_lote_worker(lote_nc_id, timeout=15.0) is True

    # Re-run preview on same lote and proceso: now 0 remaining -> 2 omitted_ya_anuladas, execute returns 400
    prev_after = client.post(
        "/api/v1/facturacion/anular-masivo/preview",
        json={"proceso_origen_id": seeded["proceso_id"]},
        headers=_auth(fin_token),
    ).json()
    assert prev_after["cantidad_facturas"] == 0
    assert prev_after["omitted_ya_anuladas"] == 3

    re_exec = client.post(
        "/api/v1/facturacion/anular-masivo",
        json={"proceso_origen_id": seeded["proceso_id"]},
        headers=_auth(fin_token),
    )
    assert re_exec.status_code == 400

    # Re-invoice reopened cobranza[1] and verify idempotency selects ONLY the newly issued invoice
    with env["open_session"]() as db:
        cob1 = db.query(Cobranza).filter(Cobranza.id == seeded["cobranza_ids"][1]).one()
        assert cob1.facturada is False
        cob1.facturada = True
        f_re = Factura(
            cobranza_id=cob1.id,
            cobranza_id_origen=cob1.id,
            origen="COBRANZA",
            punto_venta=1,
            tipo_comprobante=6,
            nro_comprobante=999,
            fecha_emision=date.today(),
            importe_no_gravado=100.0,
            neto_gravado_21=20.0,
            iva_21=4.20,
            importe_total=124.20,
            estado_arca="MOCK",
        )
        db.add(f_re)
        db.commit()

    prev_re = client.post(
        "/api/v1/facturacion/anular-masivo/preview",
        json={"proceso_origen_id": seeded["proceso_id"]},
        headers=_auth(fin_token),
    ).json()
    assert prev_re["cantidad_facturas"] == 1
    assert prev_re["omitted_ya_anuladas"] == 3


@pytest.mark.parametrize(
    "tipo_cbte,expected_nc_tipo,breakdown,partial_nc_amount,expected_remaining",
    [
        (
            1,
            3,
            {
                "importe_no_gravado": 100.0,
                "importe_exento": 50.0,
                "neto_gravado_21": 200.0,
                "iva_21": 42.0,
                "neto_gravado_105": 100.0,
                "iva_105": 10.50,
                "percepcion_iibb": 10.0,
                "importe_total": 512.50,
            },
            256.24,
            256.26,
        ),
        (
            6,
            8,
            {
                "importe_no_gravado": 84568.11,
                "neto_gravado_21": 35755.73,
                "iva_21": 7508.70,
                "importe_total": 127832.54,
            },
            50000.00,
            77832.54,
        ),
        (
            11,
            13,
            {
                "importe_exento": 1000.01,
                "importe_total": 1000.01,
            },
            333.34,
            666.67,
        ),
        (
            51,
            53,
            {
                "importe_no_gravado": 100.0,
                "neto_gravado_27": 200.0,
                "iva_27": 54.0,
                "importe_total": 354.0,
            },
            118.01,
            235.99,
        ),
    ],
)
def test_partial_nc_proration_cent_exact_across_types(
    env, tipo_cbte, expected_nc_tipo, breakdown, partial_nc_amount, expected_remaining
):
    base = env["seed_base_credit"]()
    _, admin_token = env["create_user"]("admin_pror@test.com", TipoRolEnum.ADMINISTRADOR)
    client: TestClient = env["client"]

    with env["open_session"]() as db:
        cuota = Cuota(
            credito_id=base["credito_id"],
            nro_cuota=1,
            fecha_vencimiento=date.today(),
            capital=100.0,
            interes=20.0,
            iva=4.20,
            estado=EstadoCuota.CANCELADA.value,
        )
        db.add(cuota)
        db.flush()
        cob = Cobranza(
            cuota_id=cuota.id,
            tipo_cobranza=TipoCobranzaEnum.COMUN.value,
            capital=100.0,
            interes=20.0,
            iva=4.20,
            fecha=date.today(),
            facturada=True,
        )
        db.add(cob)
        db.flush()

        f_orig = Factura(
            cobranza_id=cob.id,
            cobranza_id_origen=cob.id,
            origen="COBRANZA",
            punto_venta=4,
            tipo_comprobante=tipo_cbte,
            nro_comprobante=10,
            fecha_emision=date.today(),
            cuit_cliente="30711122233",
            razon_social_receptor="Receptor Prorrata",
            estado_arca="MOCK",
            **breakdown,
        )
        db.add(f_orig)
        db.flush()

        # Prior partial NC
        db.add(
            Factura(
                cobranza_id=None,
                cobranza_id_origen=cob.id,
                origen="COBRANZA",
                punto_venta=4,
                tipo_comprobante=expected_nc_tipo,
                nro_comprobante=1,
                fecha_emision=date.today(),
                comprobante_asociado_id=f_orig.id,
                importe_total=partial_nc_amount,
                estado_arca="MOCK",
            )
        )
        lote_em = LoteFacturacion(
            tipo_lote="EMISION",
            estado="COMPLETADO",
            iniciado_por_nombre="Admin",
            punto_venta=4,
            tipo_comprobante=tipo_cbte,
            fecha_emision=date.today(),
            total_items=1,
            procesadas=1,
            emitidas_count=1,
            heartbeat_at=datetime.now(timezone.utc),
        )
        db.add(lote_em)
        db.flush()
        db.add(
            LoteFacturacionItem(
                lote_id=lote_em.id,
                orden=1,
                cobranza_id=cob.id,
                estado="EMITIDA",
                factura_id=f_orig.id,
            )
        )
        db.commit()
        lote_em_id = int(lote_em.id)
        f_orig_id = int(f_orig.id)
        cob_id = int(cob.id)

    exec_resp = client.post(
        "/api/v1/facturacion/anular-masivo",
        json={"lote_origen_id": lote_em_id, "motivo": "Saldo parcial"},
        headers=_auth(admin_token),
    )
    assert exec_resp.status_code == 202
    nc_lote_id = env["track_lote"](exec_resp.json()["lote_id"])
    assert wait_for_lote_worker(nc_lote_id, timeout=15.0) is True

    with env["open_session"]() as db:
        nc_gen = (
            db.query(Factura)
            .filter(
                Factura.comprobante_asociado_id == f_orig_id,
                Factura.tipo_comprobante == expected_nc_tipo,
                Factura.nro_comprobante > 1,
            )
            .one()
        )
        assert round(float(nc_gen.importe_total), 2) == expected_remaining
        component_sum = round(
            float(nc_gen.importe_no_gravado or 0)
            + float(nc_gen.importe_exento or 0)
            + float(nc_gen.neto_gravado_0 or 0)
            + float(nc_gen.neto_gravado_21 or 0)
            + float(nc_gen.neto_gravado_105 or 0)
            + float(nc_gen.neto_gravado_27 or 0)
            + float(nc_gen.iva_21 or 0)
            + float(nc_gen.iva_105 or 0)
            + float(nc_gen.iva_27 or 0)
            + float(nc_gen.percepcion_iva or 0)
            + float(nc_gen.percepcion_iibb or 0)
            + float(nc_gen.otros_impuestos or 0),
            2,
        )
        assert component_sum == expected_remaining

        # Total NCs now cover 100% -> cobranza reopened and original unlinked
        f_orig_db = db.query(Factura).filter(Factura.id == f_orig_id).one()
        cob_db = db.query(Cobranza).filter(Cobranza.id == cob_id).one()
        assert f_orig_db.cobranza_id is None
        assert f_orig_db.cobranza_id_origen == cob_id
        assert cob_db.facturada is False


def test_chunking_over_600_cobranzas_in_proceso_no_sqlite_bind_limit_error(env):
    base = env["seed_base_credit"]()
    _, fin_token = env["create_user"]("fin_chunk@test.com", TipoRolEnum.RESPONSABLE_FINANZAS)
    client: TestClient = env["client"]

    total = 650
    hoy = date.today()
    with env["open_session"]() as db:
        proceso = Proceso(
            tipo=TipoProcesoEnum.MASIVO_CSV,
            estado=EstadoProcesoEnum.COMPLETADO,
            descripcion="Proceso >600",
        )
        db.add(proceso)
        db.flush()

        cuota_rows = [
            {
                "credito_id": base["credito_id"],
                "nro_cuota": i + 1,
                "fecha_vencimiento": hoy,
                "capital": 10.0,
                "interes": 2.0,
                "iva": 0.42,
                "estado": EstadoCuota.CANCELADA.value,
            }
            for i in range(total)
        ]
        db.execute(insert(Cuota), cuota_rows)
        db.flush()
        cuota_ids = [r[0] for r in db.query(Cuota.id).order_by(Cuota.id.asc()).all()]

        cob_rows = [
            {
                "cuota_id": cid,
                "proceso_id": proceso.id,
                "tipo_cobranza": TipoCobranzaEnum.COMUN.value,
                "capital": 10.0,
                "interes": 2.0,
                "iva": 0.42,
                "fecha": hoy,
                "facturada": True,
            }
            for cid in cuota_ids
        ]
        db.execute(insert(Cobranza), cob_rows)
        db.flush()
        cob_ids = [r[0] for r in db.query(Cobranza.id).order_by(Cobranza.id.asc()).all()]

        fac_rows = [
            {
                "cobranza_id": cob_id,
                "cobranza_id_origen": cob_id,
                "origen": "COBRANZA",
                "punto_venta": 5,
                "tipo_comprobante": 6,
                "nro_comprobante": idx + 1,
                "fecha_emision": hoy,
                "importe_no_gravado": 10.0,
                "neto_gravado_21": 2.0,
                "iva_21": 0.42,
                "importe_total": 12.42,
                "estado_arca": "MOCK",
            }
            for idx, cob_id in enumerate(cob_ids)
        ]
        db.execute(insert(Factura), fac_rows)
        db.commit()
        proceso_id = int(proceso.id)

    prev = client.post(
        "/api/v1/facturacion/anular-masivo/preview",
        json={"proceso_origen_id": proceso_id},
        headers=_auth(fin_token),
    )
    assert prev.status_code == 200
    assert prev.json()["cantidad_facturas"] == total

    exec_resp = client.post(
        "/api/v1/facturacion/anular-masivo",
        json={"proceso_origen_id": proceso_id, "motivo": "Chunking 650"},
        headers=_auth(fin_token),
    )
    assert exec_resp.status_code == 202
    lote_id = env["track_lote"](exec_resp.json()["lote_id"])
    assert wait_for_lote_worker(lote_id, timeout=45.0) is True

    detail = client.get(f"/api/v1/facturacion/lotes/{lote_id}", headers=_auth(fin_token)).json()
    assert detail["estado"] == "COMPLETADO"
    assert detail["emitidas_count"] == total

    emitidas = client.get(
        "/api/v1/facturacion/emitidas", params={"origen": "COBRANZA", "limit": 2000}, headers=_auth(fin_token)
    )
    assert emitidas.status_code == 200
    assert emitidas.json()["total"] == total * 2


# ---------------------------------------------------------------------------
# 3. Environment Mixing & ARCA Date Validation
# ---------------------------------------------------------------------------

@pytest.mark.parametrize(
    "active_env,invoice_estado_arca,confirmar_real",
    [
        ("homologacion", "MOCK", True),
        ("produccion", "MOCK", True),
        ("mock", "AUTORIZADA_HOMOLOGACION", False),
        ("mock", "AUTORIZADA_PRODUCCION", False),
    ],
)
def test_environment_mixing_blocked_with_400_before_creating_lote(
    env, active_env, invoice_estado_arca, confirmar_real
):
    seeded = _seed_invoiced_cobranzas_in_lote(
        env, count=1, estado_arca=invoice_estado_arca
    )
    arca_service.save_arca_config({"environment": active_env, "cuit": "30712345678"})
    _, admin_token = env["create_user"]("admin_env@test.com", TipoRolEnum.ADMINISTRADOR)
    client: TestClient = env["client"]

    prev = client.post(
        "/api/v1/facturacion/anular-masivo/preview",
        json={"lote_origen_id": seeded["lote_id"]},
        headers=_auth(admin_token),
    )
    assert prev.status_code == 200
    assert prev.json()["entorno_valido"] is False
    assert prev.json()["entorno_error"]

    exec_resp = client.post(
        "/api/v1/facturacion/anular-masivo",
        json={"lote_origen_id": seeded["lote_id"], "confirmar_real": confirmar_real},
        headers=_auth(admin_token),
    )
    assert exec_resp.status_code == 400
    with env["open_session"]() as db:
        assert (
            db.query(LoteFacturacion)
            .filter(LoteFacturacion.tipo_lote == "ANULACION_NC")
            .count()
            == 0
        )


def test_arca_date_validation_rejects_invalid_dates_before_calling_arca(env, monkeypatch):
    hoy = date.today()
    seeded = _seed_invoiced_cobranzas_in_lote(
        env, count=1, fecha_factura=hoy - timedelta(days=3), punto_venta=7, tipo_comprobante=6
    )
    _, admin_token = env["create_user"]("admin_date@test.com", TipoRolEnum.ADMINISTRADOR)
    client: TestClient = env["client"]

    arca_called = {"flag": False}

    def fail_if_called(*_a, **_kw):
        arca_called["flag"] = True
        raise AssertionError("ARCA no debería invocarse cuando fecha_emision es inválida")

    monkeypatch.setattr(ArcaService, "emitir_factura", fail_if_called)

    # Case A: earlier than associated invoice fecha_emision (hoy - 3d)
    min_a = (hoy - timedelta(days=3)).isoformat()
    r_a = client.post(
        "/api/v1/facturacion/anular-masivo",
        json={"lote_origen_id": seeded["lote_id"], "fecha_emision": (hoy - timedelta(days=5)).isoformat()},
        headers=_auth(admin_token),
    )
    assert r_a.status_code == 400
    assert min_a in r_a.json()["detail"]

    # Case B: > today
    r_future = client.post(
        "/api/v1/facturacion/anular-masivo",
        json={"lote_origen_id": seeded["lote_id"], "fecha_emision": (hoy + timedelta(days=1)).isoformat()},
        headers=_auth(admin_token),
    )
    assert r_future.status_code == 400

    # Case C: earlier than last authorized NC in (pv=7, tipo_nc=8)
    with env["open_session"]() as db:
        db.add(
            Factura(
                punto_venta=7,
                tipo_comprobante=8,
                nro_comprobante=50,
                fecha_emision=hoy - timedelta(days=1),
                importe_total=10.0,
                estado_arca="MOCK",
            )
        )
        db.commit()
    min_c = (hoy - timedelta(days=1)).isoformat()
    r_c = client.post(
        "/api/v1/facturacion/anular-masivo",
        json={"lote_origen_id": seeded["lote_id"], "fecha_emision": (hoy - timedelta(days=2)).isoformat()},
        headers=_auth(admin_token),
    )
    assert r_c.status_code == 400
    assert min_c in r_c.json()["detail"]

    # Case D: older than 10 days (Servicios)
    seeded_old = _seed_invoiced_cobranzas_in_lote(
        env, count=1, fecha_factura=hoy - timedelta(days=15), punto_venta=8, tipo_comprobante=6
    )
    min_10d = (hoy - timedelta(days=10)).isoformat()
    r_old = client.post(
        "/api/v1/facturacion/anular-masivo",
        json={"lote_origen_id": seeded_old["lote_id"], "fecha_emision": (hoy - timedelta(days=12)).isoformat()},
        headers=_auth(admin_token),
    )
    assert r_old.status_code == 400
    assert min_10d in r_old.json()["detail"]
    assert arca_called["flag"] is False


# ---------------------------------------------------------------------------
# 4. Mixed PV/Types, Mock Sequential Numbering, Motivo & Error Inspection
# ---------------------------------------------------------------------------

def test_mixed_pv_types_sequential_mock_numbering_motivo_and_errors(env, monkeypatch):
    base = env["seed_base_credit"]()
    _, fin_token = env["create_user"]("fin_mix@test.com", TipoRolEnum.RESPONSABLE_FINANZAS)
    client: TestClient = env["client"]
    hoy = date.today()

    # Seed 5 invoices in one EMISION batch across A (PV 1), B (PV 2), C (PV 3), M (PV 4) + another B (PV 2)
    specs = [
        (1, 1, "30711122233", "Empresa A SA", 100.0, 21.0),
        (2, 6, "20999999999", "Perez, Juan", 100.0, 21.0),
        (3, 11, "20123456786", "Mono C", 0.0, 0.0),
        (4, 51, "30722233344", "Empresa M SA", 100.0, 21.0),
        (2, 6, "20999999999", "Perez, Juan 2", 100.0, 21.0),
    ]
    with env["open_session"]() as db:
        lote_em = LoteFacturacion(
            tipo_lote="EMISION",
            estado="COMPLETADO",
            iniciado_por_nombre="Finanzas",
            punto_venta=1,
            tipo_comprobante=6,
            fecha_emision=hoy,
            total_items=len(specs),
            procesadas=len(specs),
            emitidas_count=len(specs),
            heartbeat_at=datetime.now(timezone.utc),
        )
        db.add(lote_em)
        db.flush()

        for idx, (pv, tipo, cuit, rs, neto21, iva21) in enumerate(specs, start=1):
            cuota = Cuota(
                credito_id=base["credito_id"],
                nro_cuota=idx,
                fecha_vencimiento=hoy,
                capital=50.0,
                interes=neto21,
                iva=iva21,
                estado=EstadoCuota.CANCELADA.value,
            )
            db.add(cuota)
            db.flush()
            cob = Cobranza(
                cuota_id=cuota.id,
                tipo_cobranza=TipoCobranzaEnum.COMUN.value,
                capital=50.0,
                interes=neto21,
                iva=iva21,
                fecha=hoy,
                facturada=True,
            )
            db.add(cob)
            db.flush()
            total_val = round(50.0 + neto21 + iva21, 2)
            fac = Factura(
                cobranza_id=cob.id,
                cobranza_id_origen=cob.id,
                origen="COBRANZA",
                punto_venta=pv,
                tipo_comprobante=tipo,
                nro_comprobante=idx * 10,
                fecha_emision=hoy,
                tipo_doc_receptor="CUIT",
                cuit_cliente=cuit,
                razon_social_receptor=rs,
                domicilio_receptor="Domicilio Fiscal 123",
                condicion_iva_receptor="Responsable Inscripto" if tipo in (1, 51) else "Consumidor Final",
                provincia_id=base["provincia_id"],
                importe_no_gravado=50.0 if tipo != 11 else 0.0,
                importe_exento=50.0 if tipo == 11 else 0.0,
                neto_gravado_21=neto21,
                iva_21=iva21,
                importe_total=total_val,
                estado_arca="MOCK",
            )
            db.add(fac)
            db.flush()
            db.add(
                LoteFacturacionItem(
                    lote_id=lote_em.id,
                    orden=idx,
                    cobranza_id=cob.id,
                    estado="EMITIDA",
                    factura_id=fac.id,
                )
            )
        db.commit()
        lote_em_id = int(lote_em.id)

    # Simulate an item-level failure on the 5th invoice (second PV 2 Factura B) to also verify error projection
    orig_emitir = ArcaService.emitir_factura
    call_counter = {"n": 0}

    def flaky_emitir(self, *args, **kwargs):
        call_counter["n"] += 1
        if call_counter["n"] == 5:
            raise ValueError("Error simulado item 5")
        return orig_emitir(self, *args, **kwargs)

    monkeypatch.setattr(ArcaService, "emitir_factura", flaky_emitir)

    motivo_txt = "Refacturación por error de alícuota"
    resp = client.post(
        "/api/v1/facturacion/anular-masivo",
        json={"lote_origen_id": lote_em_id, "motivo": motivo_txt},
        headers=_auth(fin_token),
    )
    assert resp.status_code == 202
    nc_lote_id = env["track_lote"](resp.json()["lote_id"])
    assert wait_for_lote_worker(nc_lote_id, timeout=15.0) is True

    # Check /lotes list and /lotes/{id} detail
    lotes_list = client.get(
        "/api/v1/facturacion/lotes",
        params={"tipo_lote": "ANULACION_NC"},
        headers=_auth(fin_token),
    ).json()
    assert lotes_list["total"] == 1
    lote_row = lotes_list["items"][0]
    assert lote_row["tipo_lote"] == "ANULACION_NC"
    assert lote_row["motivo"] == motivo_txt
    assert lote_row["origen_label"] == f"Lote #{lote_em_id}"
    assert lote_row["punto_venta"] == 0
    assert lote_row["tipo_comprobante"] == 0

    detail = client.get(f"/api/v1/facturacion/lotes/{nc_lote_id}", headers=_auth(fin_token)).json()
    assert detail["estado"] == "COMPLETADO_CON_ERRORES"
    assert detail["emitidas_count"] == 4
    assert detail["fallidas_count"] == 1
    assert len(detail["errores"]) == 1
    err = detail["errores"][0]
    assert err["comprobante_original"] == "0002-00000050"
    assert err["cobranza_id"] is not None
    assert err["factura_origen_id"] is not None
    assert "Error simulado item 5" in err["error"]

    with env["open_session"]() as db:
        ncs = (
            db.query(Factura)
            .filter(Factura.tipo_comprobante.in_(CODIGOS_NOTA_CREDITO))
            .order_by(Factura.id.asc())
            .all()
        )
        assert [(nc.punto_venta, nc.tipo_comprobante, nc.nro_comprobante) for nc in ncs] == [
            (1, 3, 1),
            (2, 8, 1),
            (3, 13, 1),
            (4, 53, 1),
        ]
        for nc in ncs:
            assert motivo_txt in (nc.observaciones or "")
            assert nc.comprobante_asociado_id is not None
            assert nc.comprobante_asociado_str
            assert nc.domicilio_receptor == "Domicilio Fiscal 123"


# ---------------------------------------------------------------------------
# 5. Reopening Invariants, Individual NC, Contingency, Reporting & Posición IIBB
# ---------------------------------------------------------------------------

def test_individual_nc_reopening_libro_iva_emitidas_and_posicion_iibb(env):
    seeded = _seed_invoiced_cobranzas_in_lote(
        env, count=1, capital=1000.0, interes=200.0, iva=42.0
    )
    _, admin_token = env["create_user"]("admin_rep@test.com", TipoRolEnum.ADMINISTRADOR)
    client: TestClient = env["client"]
    f_orig_id = seeded["factura_ids"][0]
    cob_id = seeded["cobranza_ids"][0]
    hoy = date.today()

    # Emit 100% individual NC via /emitir-individual
    nc_resp = client.post(
        "/api/v1/facturacion/emitir-individual",
        json={
            "punto_venta": 1,
            "tipo_comprobante": 8,
            "fecha_emision": hoy.isoformat(),
            "tipo_doc_receptor": "CUIL",
            "cuit_cliente": "20999999999",
            "razon_social_receptor": "Perez, Juan",
            "domicilio_receptor": "Av. Fontana 450, Rawson",
            "condicion_iva_receptor": "Consumidor Final",
            "comprobante_asociado_id": f_orig_id,
            "items": [
                {"descripcion": "Capital", "cantidad": 1, "precio_unitario": 1000.0, "alicuota_iva": "NO_GRAVADO"},
                {"descripcion": "Interés + IVA", "cantidad": 1, "precio_unitario": 242.0, "alicuota_iva": "21"},
            ],
        },
        headers=_auth(admin_token),
    )
    assert nc_resp.status_code == 200
    nc_id = nc_resp.json()["id"]

    with env["open_session"]() as db:
        assert db.query(Factura).count() == 2
        f_orig = db.query(Factura).filter(Factura.id == f_orig_id).one()
        f_nc = db.query(Factura).filter(Factura.id == nc_id).one()
        cob = db.query(Cobranza).filter(Cobranza.id == cob_id).one()
        assert f_orig.cobranza_id is None
        assert f_orig.cobranza_id_origen == cob_id
        assert f_nc.cobranza_id is None
        assert f_nc.cobranza_id_origen == cob_id
        assert f_nc.origen == "COBRANZA"
        assert cob.facturada is False

    # /emitidas returns full breakdown + cobranza_id_origen + domicilio_receptor + exact net KPIs = 0
    emitidas = client.get(
        "/api/v1/facturacion/emitidas",
        params={"origen": "TODOS"},
        headers=_auth(admin_token),
    ).json()
    assert emitidas["total"] == 2
    assert emitidas["kpis"]["total_facturado_neto"] == 0.0
    assert emitidas["kpis"]["total_iva_debito"] == 0.0
    assert emitidas["kpis"]["total_notas_credito"] == 1242.0
    for item in emitidas["items"]:
        assert item["cobranza_id_origen"] == cob_id
        assert "neto_gravado_0" in item
        assert "neto_gravado_21" in item
        assert "iva_21" in item
        assert "percepcion_iibb" in item
        assert item["domicilio_receptor"] == "Av. Fontana 450, Rawson"

    # /libro-iva retains Socio Originador, Nro Crédito, Nro Cuota via cobranza_id_origen and nets to 0.00
    libro_resp = client.get("/api/v1/facturacion/libro-iva", headers=_auth(admin_token))
    assert libro_resp.status_code == 200
    df = pd.read_excel(io.BytesIO(libro_resp.content))
    assert len(df) == 2
    assert list(df["Socio Originador"]) == ["Socio Origen SA", "Socio Origen SA"]
    assert list(df["Nro Crédito"]) == [seeded["credito_id"], seeded["credito_id"]]
    assert list(df["Nro Cuota"]) == [1, 1]
    assert round(float(df["Importe Total"].sum()), 2) == 0.0
    assert round(float(df["IVA"].sum()), 2) == 0.0

    # Posición IIBB retains province via cobranza_id_origen fallback (same month nets to 0; test separate month fallback)
    with env["open_session"]() as db:
        # Remove direct provincia_id on f_orig to verify fallback via cobranza_id_origen -> cliente.provincia,
        # and move NC to next month to observe exact positive Chubut net on orig month
        f_orig = db.query(Factura).filter(Factura.id == f_orig_id).one()
        f_orig.provincia_id = None
        f_nc = db.query(Factura).filter(Factura.id == nc_id).one()
        next_month = (hoy.replace(day=1) + timedelta(days=32)).replace(day=1)
        f_nc.fecha_emision = next_month
        db.commit()

    pos_orig = client.get(
        "/api/finanzas/posicion-iibb/calcular",
        params={"anio": hoy.year, "mes": hoy.month},
        headers=_auth(admin_token),
    ).json()
    assert pos_orig["ventas_por_provincia"] == [
        {"provincia": "CHUBUT", "provincia_id": seeded["provincia_id"], "neto": 200.0}
    ]
    pos_nc = client.get(
        "/api/finanzas/posicion-iibb/calcular",
        params={"anio": next_month.year, "mes": next_month.month},
        headers=_auth(admin_token),
    ).json()
    assert pos_nc["ventas_por_provincia"] == [
        {"provincia": "CHUBUT", "provincia_id": seeded["provincia_id"], "neto": -200.0}
    ]


def test_reconciliar_cae_contingencia_nc_reopens_and_respects_reinvoiced_guard(
    env, isolated_arca_dir
):
    seeded = _seed_invoiced_cobranzas_in_lote(
        env, count=2, capital=100.0, interes=20.0, iva=4.20
    )
    f0_id, f1_id = seeded["factura_ids"]
    cob0_id, cob1_id = seeded["cobranza_ids"]
    hoy = date.today()

    # 1. Reconcile NC for f0 via cae_recovery.jsonl (cob0 still attached to f0)
    # 2. Simulate f1 already unlinked & cob1 re-invoiced to a newer Factura f_new;
    #    replaying contingency NC for f1 must NOT reset cob1.facturada = False
    with env["open_session"]() as db:
        f1 = db.query(Factura).filter(Factura.id == f1_id).one()
        f1.cobranza_id = None
        cob1 = db.query(Cobranza).filter(Cobranza.id == cob1_id).one()
        cob1.facturada = True
        f_new = Factura(
            cobranza_id=cob1_id,
            cobranza_id_origen=cob1_id,
            origen="COBRANZA",
            punto_venta=1,
            tipo_comprobante=6,
            nro_comprobante=888,
            fecha_emision=hoy,
            importe_total=124.20,
            estado_arca="MOCK",
        )
        db.add(f_new)
        db.commit()

    recovery_path = isolated_arca_dir / "cae_recovery.jsonl"
    recovery_path.parent.mkdir(parents=True, exist_ok=True)
    entries = [
        {
            "punto_venta": 1,
            "tipo_comprobante": 8,
            "nro_comprobante": 501,
            "cae": "75000000000501",
            "vencimiento_cae": (hoy + timedelta(days=10)).isoformat(),
            "fecha_emision": hoy.isoformat(),
            "importe_total": 124.20,
            "cobranza_id": None,
            "cobranza_id_origen": cob0_id,
            "comprobante_asociado_id": f0_id,
            "comprobante_asociado_str": "Factura B 0001-00000001",
            "origen": "COBRANZA",
            "importe_no_gravado": 100.0,
            "neto_gravado_21": 20.0,
            "iva_21": 4.20,
            "estado_arca": "MOCK",
        },
        {
            "punto_venta": 1,
            "tipo_comprobante": 8,
            "nro_comprobante": 502,
            "cae": "75000000000502",
            "vencimiento_cae": (hoy + timedelta(days=10)).isoformat(),
            "fecha_emision": hoy.isoformat(),
            "importe_total": 124.20,
            "cobranza_id": None,
            "cobranza_id_origen": cob1_id,
            "comprobante_asociado_id": f1_id,
            "comprobante_asociado_str": "Factura B 0001-00000002",
            "origen": "COBRANZA",
            "importe_no_gravado": 100.0,
            "neto_gravado_21": 20.0,
            "iva_21": 4.20,
            "estado_arca": "MOCK",
        },
    ]
    recovery_path.write_text(
        "\n".join(json.dumps(e) for e in entries) + "\n", encoding="utf-8"
    )

    with env["open_session"]() as db:
        res = reconciliar_cae_contingencia(db)
        assert res["reconciliadas"] == 2
        assert res["pendientes"] == 0

        f0 = db.query(Factura).filter(Factura.id == f0_id).one()
        cob0 = db.query(Cobranza).filter(Cobranza.id == cob0_id).one()
        nc0 = db.query(Factura).filter(Factura.nro_comprobante == 501, Factura.tipo_comprobante == 8).one()
        assert f0.cobranza_id is None
        assert f0.cobranza_id_origen == cob0_id
        assert cob0.facturada is False
        assert nc0.cobranza_id is None
        assert nc0.cobranza_id_origen == cob0_id
        assert nc0.origen == "COBRANZA"

        # cob1 was re-invoiced to f_new -> cob1.facturada MUST remain True!
        cob1 = db.query(Cobranza).filter(Cobranza.id == cob1_id).one()
        assert cob1.facturada is True


def test_anular_masivo_deleted_cobranza_origen_fk_safe_no_423_lock(env):
    """
    Regresión: si una Factura desvinculada conserva `cobranza_id_origen=999` pero la
    Cobranza 999 ya fue eliminada, anular el lote de emisión bajo PRAGMA foreign_keys=ON
    no debe fallar con FK IntegrityError ni dejar `activo_lock=1` (423 Locked).
    """
    _, fin_token = env["create_user"]("fin_fk_reg@test.com", TipoRolEnum.RESPONSABLE_FINANZAS)
    client: TestClient = env["client"]
    hoy = date.today()

    with env["open_session"]() as db:
        assert db.execute(text("PRAGMA foreign_keys")).scalar() == 1
        assert db.query(Cobranza).filter(Cobranza.id == 999).first() is None

        f_orig = Factura(
            cobranza_id=None,
            cobranza_id_origen=999,
            origen="COBRANZA",
            punto_venta=1,
            tipo_comprobante=6,
            nro_comprobante=77,
            fecha_emision=hoy,
            tipo_doc_receptor="DNI",
            cuit_cliente="17129477",
            razon_social_receptor="Cliente Eliminado",
            condicion_iva_receptor="Consumidor Final",
            importe_no_gravado=100.0,
            neto_gravado_21=20.0,
            iva_21=4.20,
            importe_total=124.20,
            estado_arca="MOCK",
        )
        db.add(f_orig)
        db.flush()

        lote_em = LoteFacturacion(
            tipo_lote="EMISION",
            estado="COMPLETADO",
            iniciado_por_nombre="Finanzas",
            punto_venta=1,
            tipo_comprobante=6,
            fecha_emision=hoy,
            total_items=1,
            procesadas=1,
            emitidas_count=1,
            heartbeat_at=datetime.now(timezone.utc),
        )
        db.add(lote_em)
        db.flush()

        db.add(
            LoteFacturacionItem(
                lote_id=lote_em.id,
                orden=1,
                cobranza_id=None,
                estado="EMITIDA",
                factura_id=f_orig.id,
            )
        )
        db.commit()
        lote_em_id = int(lote_em.id)
        f_orig_id = int(f_orig.id)

    resp = client.post(
        "/api/v1/facturacion/anular-masivo",
        json={"lote_origen_id": lote_em_id, "motivo": "Cobranza eliminada FK safe"},
        headers=_auth(fin_token),
    )
    assert resp.status_code == 202
    nc_lote_id = env["track_lote"](resp.json()["lote_id"])
    assert wait_for_lote_worker(nc_lote_id, timeout=15.0) is True

    detail = client.get(
        f"/api/v1/facturacion/lotes/{nc_lote_id}",
        headers=_auth(fin_token),
    ).json()
    assert detail["estado"] == "COMPLETADO"
    assert detail["emitidas_count"] == 1
    assert detail["fallidas_count"] == 0

    active = client.get(
        "/api/v1/facturacion/lotes/activo",
        headers=_auth(fin_token),
    ).json()
    assert active["activo"] is False

    with env["open_session"]() as db:
        nc = (
            db.query(Factura)
            .filter(
                Factura.comprobante_asociado_id == f_orig_id,
                Factura.tipo_comprobante.in_(CODIGOS_NOTA_CREDITO),
            )
            .one()
        )
        assert nc.cobranza_id is None
        assert nc.cobranza_id_origen == 999
        assert nc.origen == "COBRANZA"

        nc_item = (
            db.query(LoteFacturacionItem)
            .filter(LoteFacturacionItem.lote_id == nc_lote_id)
            .one()
        )
        assert nc_item.cobranza_id is None
        assert nc_item.factura_origen_id == f_orig_id
