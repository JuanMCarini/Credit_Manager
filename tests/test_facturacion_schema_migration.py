from __future__ import annotations

from contextlib import contextmanager
from datetime import date, datetime, timezone
from types import SimpleNamespace

import pytest
from sqlalchemy import create_engine, event, inspect, text
from sqlalchemy.pool import StaticPool

import src.database.models.creditos.facturacion as fact_mod
from src.database.models import (
    Cobranza,
    Credito,
    Cuota,
    EstadoCuota,
    EstadoProcesoEnum,
    Factura,
    LoteFacturacion,
    LoteFacturacionItem,
    Proceso,
    TipoCobranzaEnum,
    TipoCredito,
    TipoProcesoEnum,
)
from src.database.models.creditos.facturacion import (
    CODIGOS_NOTA_CREDITO,
    NC_CODE_BY_FACTURA,
    ensure_facturas_schema,
    ensure_lotes_facturacion_schema,
)


def _create_sqlite_fk_engine(db_url: str = "sqlite:///:memory:", *, poolclass=StaticPool):
    engine = create_engine(
        db_url,
        connect_args={"check_same_thread": False},
        poolclass=poolclass,
    )

    @event.listens_for(engine, "connect")
    def _enable_fk(dbapi_connection, _connection_record):
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()

    return engine


def _seed_credito_y_cobranza(db_session, dummy_cliente, dummy_cartera, dummy_socio) -> Cobranza:
    credito = Credito(
        cliente_cuil=dummy_cliente.cuil,
        cartera_id=dummy_cartera.id,
        socio_originador_id=dummy_socio.id,
        capital=1000.0,
        tna_c_iva=0.45,
        plazo=1,
        fecha_emision=date(2026, 10, 1),
        tipo_credito=TipoCredito.FRANCES,
        dia_vencimiento=10,
    )
    db_session.add(credito)
    db_session.flush()

    cuota = Cuota(
        credito_id=credito.id,
        nro_cuota=1,
        fecha_vencimiento=date(2026, 11, 10),
        capital=1000.0,
        interes=100.0,
        iva=21.0,
        estado=EstadoCuota.CANCELADA.value,
    )
    db_session.add(cuota)
    db_session.flush()

    cobranza = Cobranza(
        cuota_id=cuota.id,
        tipo_cobranza=TipoCobranzaEnum.COMUN.value,
        capital=1000.0,
        interes=100.0,
        iva=21.0,
        fecha=date(2026, 11, 10),
        facturada=True,
    )
    db_session.add(cobranza)
    db_session.commit()
    return cobranza


# ---------------------------------------------------------------------------
# 1. NC_CODE_BY_FACTURA & Factura.cobranza_id_origen invariants
# ---------------------------------------------------------------------------

@pytest.mark.parametrize(
    "orig_code,expected_nc",
    [
        (1, 3), (2, 3), (4, 3),
        (6, 8), (7, 8), (9, 8),
        (11, 13), (12, 13), (15, 13),
        (19, 21), (20, 21),
        (51, 53), (52, 53), (54, 53),
        (201, 203), (202, 203),
        (206, 208), (207, 208),
        (211, 213), (212, 213),
    ],
)
def test_nc_code_by_factura_mappings(orig_code, expected_nc):
    assert NC_CODE_BY_FACTURA[orig_code] == expected_nc
    assert expected_nc in CODIGOS_NOTA_CREDITO
    assert orig_code not in CODIGOS_NOTA_CREDITO


def test_factura_cobranza_id_origen_has_no_fk_allows_cobranza_delete_and_reinvoicing(
    db_session, dummy_cliente, dummy_cartera, dummy_socio
):
    # Verify schema-level constraint: cobranza_id_origen is nullable, indexed, with zero FKs
    col = Factura.__table__.c.cobranza_id_origen
    assert col.nullable is True
    assert col.index is True
    assert len(col.foreign_keys) == 0

    cobranza = _seed_credito_y_cobranza(db_session, dummy_cliente, dummy_cartera, dummy_socio)
    cob_id = cobranza.id

    # 1. Original invoice
    f_orig = Factura(
        cobranza_id=cob_id,
        cobranza_id_origen=cob_id,
        origen="COBRANZA",
        punto_venta=1,
        tipo_comprobante=6,
        nro_comprobante=1,
        fecha_emision=date(2026, 12, 1),
        importe_total=1121.0,
    )
    db_session.add(f_orig)
    db_session.commit()

    # 2. Unlink original + emit NC with cobranza_id=None, cobranza_id_origen=cob_id, and re-invoice cobranza
    f_orig.cobranza_id = None
    f_nc = Factura(
        cobranza_id=None,
        cobranza_id_origen=cob_id,
        origen="COBRANZA",
        punto_venta=1,
        tipo_comprobante=8,
        nro_comprobante=1,
        fecha_emision=date(2026, 12, 2),
        comprobante_asociado_id=f_orig.id,
        importe_total=1121.0,
    )
    f_re = Factura(
        cobranza_id=cob_id,
        cobranza_id_origen=cob_id,
        origen="COBRANZA",
        punto_venta=1,
        tipo_comprobante=6,
        nro_comprobante=2,
        fecha_emision=date(2026, 12, 3),
        importe_total=1121.0,
    )
    db_session.add_all([f_nc, f_re])
    db_session.commit()

    assert f_orig.cobranza_id is None
    assert f_orig.cobranza_id_origen == cob_id
    assert f_nc.cobranza_id is None
    assert f_nc.cobranza_id_origen == cob_id
    assert f_re.cobranza_id == cob_id

    # 3. Unlink f_re and delete Cobranza under PRAGMA foreign_keys=ON -> must NOT raise IntegrityError
    assert db_session.execute(text("PRAGMA foreign_keys")).scalar() == 1
    f_re.cobranza_id = None
    db_session.flush()
    db_session.delete(cobranza)
    db_session.commit()

    persisted_ids = {
        r.id: r.cobranza_id_origen
        for r in db_session.query(Factura).order_by(Factura.id.asc()).all()
    }
    assert persisted_ids == {
        f_orig.id: cob_id,
        f_nc.id: cob_id,
        f_re.id: cob_id,
    }


# ---------------------------------------------------------------------------
# 2. LoteFacturacion & LoteFacturacionItem model & disambiguated relationships
# ---------------------------------------------------------------------------

def test_lote_facturacion_and_item_relationships_disambiguated(
    db_session, dummy_cliente, dummy_cartera, dummy_socio
):
    cobranza = _seed_credito_y_cobranza(db_session, dummy_cliente, dummy_cartera, dummy_socio)
    proceso = Proceso(tipo=TipoProcesoEnum.MASIVO_CSV, estado=EstadoProcesoEnum.COMPLETADO)
    db_session.add(proceso)
    db_session.flush()

    f_orig = Factura(
        cobranza_id=cobranza.id,
        cobranza_id_origen=cobranza.id,
        origen="COBRANZA",
        punto_venta=2,
        tipo_comprobante=6,
        nro_comprobante=10,
        fecha_emision=date(2026, 12, 10),
        importe_total=1121.0,
    )
    f_nc = Factura(
        cobranza_id=None,
        cobranza_id_origen=cobranza.id,
        origen="COBRANZA",
        punto_venta=2,
        tipo_comprobante=8,
        nro_comprobante=1,
        fecha_emision=date(2026, 12, 11),
        comprobante_asociado=f_orig,
        importe_total=1121.0,
    )
    db_session.add_all([f_orig, f_nc])
    db_session.flush()

    now = datetime.now(timezone.utc)
    lote_emision = LoteFacturacion(
        tipo_lote="EMISION",
        estado="COMPLETADO",
        iniciado_por_nombre="Admin",
        punto_venta=2,
        tipo_comprobante=6,
        heartbeat_at=now,
    )
    db_session.add(lote_emision)
    db_session.flush()

    lote_nc = LoteFacturacion(
        tipo_lote="ANULACION_NC",
        motivo="Error en monto de proceso",
        proceso_origen_id=proceso.id,
        lote_origen_id=lote_emision.id,
        estado="COMPLETADO",
        iniciado_por_nombre="Finanzas",
        punto_venta=2,
        tipo_comprobante=8,
        heartbeat_at=now,
    )
    db_session.add(lote_nc)
    db_session.flush()

    # Item without cobranza_id (nullable) referencing both factura and factura_origen
    item_null_cob = LoteFacturacionItem(
        lote_id=lote_nc.id,
        orden=1,
        cobranza_id=None,
        estado="EMITIDA",
        factura_id=f_nc.id,
        factura_origen_id=f_orig.id,
    )
    db_session.add(item_null_cob)
    db_session.commit()
    db_session.expire_all()

    loaded_lote = db_session.query(LoteFacturacion).filter(LoteFacturacion.id == lote_nc.id).one()
    assert loaded_lote.tipo_lote == "ANULACION_NC"
    assert loaded_lote.motivo == "Error en monto de proceso"
    assert loaded_lote.proceso_origen.id == proceso.id
    assert loaded_lote.lote_origen.id == lote_emision.id

    loaded_item = loaded_lote.items[0]
    assert loaded_item.cobranza_id is None
    assert loaded_item.factura_id == f_nc.id
    assert loaded_item.factura_origen_id == f_orig.id
    assert loaded_item.factura.id == f_nc.id
    assert loaded_item.factura.tipo_comprobante == 8
    assert loaded_item.factura_origen.id == f_orig.id
    assert loaded_item.factura_origen.tipo_comprobante == 6


# ---------------------------------------------------------------------------
# 3. ensure_facturas_schema backfill & idempotency
# ---------------------------------------------------------------------------

def test_ensure_facturas_schema_backfills_cobranza_id_origen_and_is_idempotent(tmp_path):
    db_path = tmp_path / "legacy_facturas.db"
    engine = _create_sqlite_fk_engine(f"sqlite:///{db_path}", poolclass=None)
    try:
        with engine.begin() as conn:
            conn.execute(text("CREATE TABLE cobranzas (id INTEGER PRIMARY KEY)"))
            conn.execute(text("CREATE TABLE provincias (id INTEGER PRIMARY KEY)"))
            conn.execute(text("INSERT INTO cobranzas (id) VALUES (101), (102)"))
            # Legacy facturas table without cobranza_id_origen or individual-ARCA columns
            conn.execute(
                text(
                    "CREATE TABLE facturas ("
                    "id INTEGER PRIMARY KEY AUTOINCREMENT, "
                    "cobranza_id INTEGER NULL UNIQUE REFERENCES cobranzas(id), "
                    "punto_venta INTEGER NOT NULL DEFAULT 1, "
                    "tipo_comprobante INTEGER NOT NULL, "
                    "nro_comprobante INTEGER NOT NULL, "
                    "fecha_emision DATE NOT NULL, "
                    "importe_total NUMERIC(15, 2) NOT NULL, "
                    "creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP"
                    ")"
                )
            )
            conn.execute(
                text(
                    "INSERT INTO facturas (cobranza_id, punto_venta, tipo_comprobante, nro_comprobante, fecha_emision, importe_total) "
                    "VALUES (101, 1, 6, 1, '2026-12-01', 500.00), "
                    "       (NULL, 1, 6, 2, '2026-12-01', 200.00)"
                )
            )

        # First run: adds column, index, and backfills cobranza_id_origen from cobranza_id
        ensure_facturas_schema(engine)

        insp = inspect(engine)
        cols = {c["name"]: c for c in insp.get_columns("facturas")}
        assert "cobranza_id_origen" in cols
        assert cols["cobranza_id_origen"]["nullable"] is True
        idx_names = {idx["name"] for idx in insp.get_indexes("facturas")}
        assert "ix_facturas_cobranza_id_origen" in idx_names

        with engine.connect() as conn:
            rows = conn.execute(
                text("SELECT id, cobranza_id, cobranza_id_origen FROM facturas ORDER BY id")
            ).fetchall()
        assert rows == [(1, 101, 101), (2, None, None)]

        # Simulate subsequent unlinking (cobranza_id -> NULL) while preserving cobranza_id_origen,
        # plus manual row where cobranza_id_origen != cobranza_id
        with engine.begin() as conn:
            conn.execute(text("UPDATE facturas SET cobranza_id = NULL WHERE id = 1"))
            conn.execute(text("UPDATE facturas SET cobranza_id = 102, cobranza_id_origen = 999 WHERE id = 2"))

        # Second run: must be strictly idempotent
        ensure_facturas_schema(engine)

        with engine.connect() as conn:
            rows_after = conn.execute(
                text("SELECT id, cobranza_id, cobranza_id_origen FROM facturas ORDER BY id")
            ).fetchall()
        assert rows_after == [(1, None, 101), (2, 102, 999)]
    finally:
        engine.dispose()


# ---------------------------------------------------------------------------
# 4. ensure_lotes_facturacion_schema on SQLite legacy DB
# ---------------------------------------------------------------------------

def test_ensure_lotes_facturacion_schema_sqlite_legacy_rebuild_preserves_rows_fks_indexes_and_fk_pragma(
    tmp_path,
):
    db_path = tmp_path / "legacy_lotes.db"
    engine = _create_sqlite_fk_engine(f"sqlite:///{db_path}", poolclass=None)
    try:
        # Build legacy parent tables + legacy lotes tables (NOT NULL cobranza_id, missing new cols)
        with engine.begin() as conn:
            conn.execute(text("CREATE TABLE usuarios (id INTEGER PRIMARY KEY)"))
            conn.execute(text("CREATE TABLE procesos (id INTEGER PRIMARY KEY)"))
            conn.execute(text("CREATE TABLE cobranzas (id INTEGER PRIMARY KEY)"))
            conn.execute(text("CREATE TABLE facturas (id INTEGER PRIMARY KEY)"))
            conn.execute(text("INSERT INTO usuarios (id) VALUES (1)"))
            conn.execute(text("INSERT INTO procesos (id) VALUES (5)"))
            conn.execute(text("INSERT INTO cobranzas (id) VALUES (10), (11)"))
            conn.execute(text("INSERT INTO facturas (id) VALUES (200), (201)"))

            conn.execute(
                text(
                    "CREATE TABLE lotes_facturacion ("
                    "id INTEGER PRIMARY KEY AUTOINCREMENT, "
                    "estado VARCHAR(30) NOT NULL DEFAULT 'COMPLETADO', "
                    "activo_lock INTEGER NULL UNIQUE, "
                    "iniciado_por_usuario_id INTEGER NULL REFERENCES usuarios(id) ON DELETE SET NULL, "
                    "iniciado_por_nombre VARCHAR(255) NOT NULL, "
                    "cancelado_por_usuario_id INTEGER NULL REFERENCES usuarios(id) ON DELETE SET NULL, "
                    "cancelado_por_nombre VARCHAR(255) NULL, "
                    "cancelacion_solicitada BOOLEAN NOT NULL DEFAULT 0, "
                    "environment VARCHAR(30) NOT NULL DEFAULT 'mock', "
                    "punto_venta INTEGER NOT NULL DEFAULT 1, "
                    "tipo_comprobante INTEGER NOT NULL DEFAULT 6, "
                    "fecha_emision DATE NULL, "
                    "total_items INTEGER NOT NULL DEFAULT 0, "
                    "procesadas INTEGER NOT NULL DEFAULT 0, "
                    "emitidas_count INTEGER NOT NULL DEFAULT 0, "
                    "fallidas_count INTEGER NOT NULL DEFAULT 0, "
                    "canceladas_pendientes_count INTEGER NOT NULL DEFAULT 0, "
                    "lote_abortado BOOLEAN NOT NULL DEFAULT 0, "
                    "motivo_aborto VARCHAR(1000) NULL, "
                    "worker_id VARCHAR(100) NULL, "
                    "attempt INTEGER NOT NULL DEFAULT 0, "
                    "heartbeat_at DATETIME NOT NULL, "
                    "creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, "
                    "iniciado_en DATETIME NULL, "
                    "finalizado_en DATETIME NULL"
                    ")"
                )
            )
            conn.execute(
                text(
                    "CREATE TABLE lotes_facturacion_items ("
                    "id INTEGER PRIMARY KEY AUTOINCREMENT, "
                    "lote_id INTEGER NOT NULL REFERENCES lotes_facturacion(id) ON DELETE CASCADE, "
                    "orden INTEGER NOT NULL, "
                    "cobranza_id INTEGER NOT NULL REFERENCES cobranzas(id) ON DELETE CASCADE, "
                    "estado VARCHAR(20) NOT NULL DEFAULT 'PENDIENTE', "
                    "factura_id INTEGER NULL REFERENCES facturas(id) ON DELETE SET NULL, "
                    "error_mensaje VARCHAR(1000) NULL, "
                    "procesado_en DATETIME NULL"
                    ")"
                )
            )
            conn.execute(
                text(
                    "INSERT INTO lotes_facturacion "
                    "(id, estado, iniciado_por_usuario_id, iniciado_por_nombre, total_items, procesadas, emitidas_count, heartbeat_at) "
                    "VALUES (7, 'COMPLETADO', 1, 'Admin Legacy', 2, 2, 2, '2026-12-01 10:00:00')"
                )
            )
            conn.execute(
                text(
                    "INSERT INTO lotes_facturacion_items "
                    "(id, lote_id, orden, cobranza_id, estado, factura_id, error_mensaje, procesado_en) "
                    "VALUES "
                    "(50, 7, 1, 10, 'EMITIDA', 200, NULL, '2026-12-01 10:00:01'), "
                    "(51, 7, 2, 11, 'FALLIDA', NULL, 'Error simulado', '2026-12-01 10:00:02')"
                )
            )

        # Verify legacy precondition: cobranza_id is NOT NULL
        with engine.connect() as conn:
            pre_cols = {
                row[1]: row for row in conn.execute(text("PRAGMA table_info(lotes_facturacion_items)")).fetchall()
            }
            assert pre_cols["cobranza_id"][3] == 1  # notnull == 1

        # Execute migration
        ensure_lotes_facturacion_schema(engine)

        # 1. Verify PRAGMA foreign_keys=ON is preserved on connections
        with engine.connect() as conn:
            assert conn.execute(text("PRAGMA foreign_keys")).scalar() == 1

            # 2. Verify cobranza_id is now nullable (notnull == 0) & factura_origen_id added
            post_cols = {
                row[1]: row for row in conn.execute(text("PRAGMA table_info(lotes_facturacion_items)")).fetchall()
            }
            assert post_cols["cobranza_id"][3] == 0
            assert "factura_origen_id" in post_cols

            # 3. Verify zero row loss & exact preserved values
            lote_row = conn.execute(
                text(
                    "SELECT id, tipo_lote, motivo, proceso_origen_id, lote_origen_id, iniciado_por_nombre "
                    "FROM lotes_facturacion WHERE id = 7"
                )
            ).fetchone()
            assert lote_row == (7, "EMISION", None, None, None, "Admin Legacy")

            item_rows = conn.execute(
                text(
                    "SELECT id, lote_id, orden, cobranza_id, estado, factura_id, factura_origen_id, error_mensaje "
                    "FROM lotes_facturacion_items ORDER BY id"
                )
            ).fetchall()
            assert item_rows == [
                (50, 7, 1, 10, "EMITIDA", 200, None, None),
                (51, 7, 2, 11, "FALLIDA", None, None, "Error simulado"),
            ]

        # 4. Verify FKs and indexes on rebuilt tables
        insp = inspect(engine)
        lote_cols = {c["name"] for c in insp.get_columns("lotes_facturacion")}
        assert {"tipo_lote", "motivo", "proceso_origen_id", "lote_origen_id"}.issubset(lote_cols)

        lote_idxs = {i["name"] for i in insp.get_indexes("lotes_facturacion")}
        assert {
            "ix_lotes_facturacion_estado",
            "ix_lotes_facturacion_iniciado_por_usuario_id",
            "ix_lotes_facturacion_tipo_lote",
            "ix_lotes_facturacion_proceso_origen_id",
            "ix_lotes_facturacion_lote_origen_id",
            "uq_lotes_facturacion_activo_lock",
        }.issubset(lote_idxs)

        item_idxs = {i["name"] for i in insp.get_indexes("lotes_facturacion_items")}
        assert {
            "ix_lotes_facturacion_items_lote_id",
            "ix_lotes_facturacion_items_cobranza_id",
            "ix_lotes_facturacion_items_estado",
            "ix_lotes_facturacion_items_lote_estado_orden",
            "ix_lotes_facturacion_items_factura_origen_id",
        }.issubset(item_idxs)

        fk_targets = {
            (tuple(fk["constrained_columns"]), fk["referred_table"], fk.get("options", {}).get("ondelete"))
            for fk in insp.get_foreign_keys("lotes_facturacion_items")
        }
        assert (("lote_id",), "lotes_facturacion", "CASCADE") in fk_targets
        assert (("cobranza_id",), "cobranzas", "SET NULL") in fk_targets
        assert (("factura_id",), "facturas", "SET NULL") in fk_targets
        assert (("factura_origen_id",), "facturas", "SET NULL") in fk_targets

        # 5. Insert ANULACION_NC lote + item with cobranza_id=NULL post-migration
        with engine.begin() as conn:
            conn.execute(
                text(
                    "INSERT INTO lotes_facturacion "
                    "(id, tipo_lote, motivo, proceso_origen_id, lote_origen_id, estado, iniciado_por_nombre, heartbeat_at) "
                    "VALUES (8, 'ANULACION_NC', 'Anulacion prueba', 5, 7, 'COMPLETADO', 'Finanzas', '2026-12-02 10:00:00')"
                )
            )
            conn.execute(
                text(
                    "INSERT INTO lotes_facturacion_items "
                    "(id, lote_id, orden, cobranza_id, estado, factura_id, factura_origen_id) "
                    "VALUES (52, 8, 1, NULL, 'EMITIDA', 201, 200)"
                )
            )

        # 6. Idempotent re-run must keep all rows (both legacy and newly inserted NULL-cobranza row)
        ensure_lotes_facturacion_schema(engine)

        with engine.connect() as conn:
            assert conn.execute(text("PRAGMA foreign_keys")).scalar() == 1
            all_items = conn.execute(
                text("SELECT id, cobranza_id, factura_id, factura_origen_id FROM lotes_facturacion_items ORDER BY id")
            ).fetchall()
        assert all_items == [
            (50, 10, 200, None),
            (51, 11, None, None),
            (52, None, 201, 200),
        ]
    finally:
        engine.dispose()


# ---------------------------------------------------------------------------
# 5. Mocked PostgreSQL dialect verification of ALTER TABLE DDL
# ---------------------------------------------------------------------------

def test_ensure_lotes_facturacion_schema_postgresql_ddl_statements(monkeypatch):
    executed_sql: list[str] = []

    class _FakeConn:
        def execute(self, stmt, *_args, **_kwargs):
            executed_sql.append(str(stmt))
            return None

    class _FakeEngine:
        dialect = SimpleNamespace(name="postgresql")

        @contextmanager
        def begin(self):
            yield _FakeConn()

    class _FakeInspector:
        def has_table(self, name: str) -> bool:
            return name in ("lotes_facturacion", "lotes_facturacion_items")

        def get_columns(self, table_name: str) -> list[dict]:
            if table_name == "lotes_facturacion":
                return [
                    {"name": "id", "nullable": False},
                    {"name": "estado", "nullable": False},
                    {"name": "activo_lock", "nullable": True},
                ]
            if table_name == "lotes_facturacion_items":
                return [
                    {"name": "id", "nullable": False},
                    {"name": "lote_id", "nullable": False},
                    {"name": "orden", "nullable": False},
                    {"name": "cobranza_id", "nullable": False},
                    {"name": "estado", "nullable": False},
                    {"name": "factura_id", "nullable": True},
                ]
            return []

    monkeypatch.setattr(fact_mod, "inspect", lambda _eng: _FakeInspector())

    ensure_lotes_facturacion_schema(_FakeEngine())

    joined = "\n".join(executed_sql)
    # lotes_facturacion new columns
    assert "ALTER TABLE lotes_facturacion ADD COLUMN tipo_lote VARCHAR(30) NOT NULL DEFAULT 'EMISION'" in joined
    assert "ALTER TABLE lotes_facturacion ADD COLUMN motivo VARCHAR(500) NULL" in joined
    assert "ALTER TABLE lotes_facturacion ADD COLUMN proceso_origen_id INTEGER NULL REFERENCES procesos(id) ON DELETE SET NULL" in joined
    assert "ALTER TABLE lotes_facturacion ADD COLUMN lote_origen_id INTEGER NULL REFERENCES lotes_facturacion(id) ON DELETE SET NULL" in joined
    # lotes_facturacion_items DROP NOT NULL & ADD COLUMN factura_origen_id
    assert "ALTER TABLE lotes_facturacion_items ALTER COLUMN cobranza_id DROP NOT NULL" in joined
    assert "ALTER TABLE lotes_facturacion_items ADD COLUMN factura_origen_id INTEGER NULL REFERENCES facturas(id) ON DELETE SET NULL" in joined
    # Key indexes
    assert "CREATE INDEX IF NOT EXISTS ix_lotes_facturacion_tipo_lote" in joined
    assert "CREATE INDEX IF NOT EXISTS ix_lotes_facturacion_items_factura_origen_id" in joined


def test_ensure_facturas_schema_postgresql_ddl_and_backfill(monkeypatch):
    executed_sql: list[str] = []

    class _FakeConn:
        def execute(self, stmt, *_args, **_kwargs):
            executed_sql.append(str(stmt))
            return None

    class _FakeEngine:
        dialect = SimpleNamespace(name="postgresql")

        @contextmanager
        def begin(self):
            yield _FakeConn()

    class _FakeInspector:
        def has_table(self, name: str) -> bool:
            return name == "facturas"

        def get_columns(self, table_name: str) -> list[dict]:
            assert table_name == "facturas"
            return [
                {"name": "id", "nullable": False},
                {"name": "cobranza_id", "nullable": False},
                {"name": "punto_venta", "nullable": False},
                {"name": "tipo_comprobante", "nullable": False},
                {"name": "nro_comprobante", "nullable": False},
                {"name": "fecha_emision", "nullable": False},
                {"name": "importe_total", "nullable": False},
            ]

    monkeypatch.setattr(fact_mod, "inspect", lambda _eng: _FakeInspector())

    ensure_facturas_schema(_FakeEngine())

    joined = "\n".join(executed_sql)
    assert "ALTER TABLE facturas ALTER COLUMN cobranza_id DROP NOT NULL" in joined
    assert "ALTER TABLE facturas ADD COLUMN cobranza_id_origen INTEGER NULL" in joined
    assert "CREATE INDEX IF NOT EXISTS ix_facturas_cobranza_id_origen ON facturas (cobranza_id_origen)" in joined
    assert "UPDATE facturas SET cobranza_id_origen = cobranza_id WHERE cobranza_id IS NOT NULL AND cobranza_id_origen IS NULL" in joined
