from contextlib import nullcontext
from datetime import date
from types import SimpleNamespace

import pytest
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.dialects import postgresql

import src.database.models as db_models
from src.database.models import (
    ESTADOS_PRE_APROBACION,
    ESTADOS_PRE_APROBACION_VALUES,
    ESTADOS_TRAMITE_EXTERNO,
    ESTADOS_TRAMITE_EXTERNO_VALUES,
    Cliente,
    Comercializador,
    Credito,
    Cuota,
    DocumentoLegajo,
    EstadoClienteEnum,
    EstadoCredito,
    EstadoCuota,
    ModoAlcanceExternoEnum,
    Rol,
    SocioComercial,
    TipoCredito,
    TipoRolEnum,
    Usuario,
    usuarios_comercializadores_asignados,
    usuarios_socios,
)
from src.database.models import auth as auth_mod
from src.database.models.auth import ensure_auth_schema
from src.database.models.creditos import creditos as creditos_mod
from src.database.models.creditos.creditos import ensure_creditos_schema
from src.database.seed_admin import seed_admin


def _run_coro_sync(coro):
    """Ejecuta una corrutina sin event loop (seguro en entornos sin socketpair)."""
    try:
        while True:
            coro.send(None)
    except StopIteration as stop:
        return stop.value


def _get_or_create_role(db_session, rol_enum: TipoRolEnum) -> Rol:
    rol = db_session.query(Rol).filter(Rol.nombre == rol_enum).first()
    if not rol:
        rol = Rol(nombre=rol_enum)
        db_session.add(rol)
        db_session.flush()
    return rol


def _create_user(
    db_session,
    *,
    email: str,
    nombre_completo: str,
    rol_enum: TipoRolEnum,
    supervisor_id: int | None = None,
    comercializador_id: int | None = None,
    modo_alcance: ModoAlcanceExternoEnum | None = None,
) -> Usuario:
    rol = _get_or_create_role(db_session, rol_enum)
    user = Usuario(
        email=email,
        hashed_password="fakehashedpassword",
        nombre_completo=nombre_completo,
        rol_id=rol.id,
        is_active=True,
        supervisor_id=supervisor_id,
        comercializador_id=comercializador_id,
        modo_alcance=modo_alcance,
    )
    db_session.add(user)
    db_session.flush()
    return user


# =============================================================================
# 1. Roles y seed_admin idempotente
# =============================================================================


def test_roles_enum_and_seed_admin_idempotent(db_session):
    from src.services.external_scope import (
        EXTERNAL_ROLES,
        INTERNAL_USER_MANAGER_ROLES,
        is_external_user,
        is_internal_user_manager,
    )

    assert TipoRolEnum.SOCIO.value == "Socio / Directorio"
    assert TipoRolEnum.GERENTE_EXTERNO.value == "Gerente Externo"
    assert TipoRolEnum.ANALISTA_EXTERNO.value == "Analista Externo"
    assert TipoRolEnum.COMERCIALIZADOR.value == "Comercializador"
    assert len(TipoRolEnum) == 11

    seed_admin(db_session)
    seed_admin(db_session)

    roles = db_session.query(Rol).all()
    assert len(roles) == len(TipoRolEnum) == 11
    assert len({r.nombre for r in roles}) == 11
    assert db_session.query(Usuario).count() == 1

    for rol_enum in (
        TipoRolEnum.SOCIO,
        TipoRolEnum.GERENTE_EXTERNO,
        TipoRolEnum.ANALISTA_EXTERNO,
        TipoRolEnum.COMERCIALIZADOR,
    ):
        found = db_session.query(Rol).filter(Rol.nombre == rol_enum).first()
        assert found is not None
        assert found.nombre == rol_enum

    assert TipoRolEnum.SOCIO not in EXTERNAL_ROLES
    assert TipoRolEnum.SOCIO not in INTERNAL_USER_MANAGER_ROLES
    socio_user = _create_user(
        db_session,
        email="socio_scope_check@test.com",
        nombre_completo="Socio Scope",
        rol_enum=TipoRolEnum.SOCIO,
    )
    assert is_external_user(socio_user) is False
    assert is_internal_user_manager(socio_user) is False


# =============================================================================
# 2. Jerarquia y relaciones de Usuario externo + compatibilidad nula
# =============================================================================


def test_usuario_external_hierarchy_relationships_and_null_compatibility(db_session, dummy_socio):
    socio_2 = SocioComercial(
        razon_social="Fideicomiso Secundario",
        cuit="30222222229",
        domicilio_legal="Av. Siempre Viva 742",
        contacto_nombre="Laura Socia",
        mail="laura@test.com",
        telefono="654321",
        dia_corte=28,
    )
    comercializador = Comercializador(nombre="Comercializadora Norte SA")
    db_session.add_all([socio_2, comercializador])
    db_session.flush()

    gerente = _create_user(
        db_session,
        email="gerente.ext@test.com",
        nombre_completo="Gerente Externo",
        rol_enum=TipoRolEnum.GERENTE_EXTERNO,
        modo_alcance=ModoAlcanceExternoEnum.TODO_SOCIO,
    )
    gerente.socios_asignados.extend([dummy_socio, socio_2])

    analista = _create_user(
        db_session,
        email="analista.ext@test.com",
        nombre_completo="Analista Externo",
        rol_enum=TipoRolEnum.ANALISTA_EXTERNO,
        supervisor_id=gerente.id,
        modo_alcance=ModoAlcanceExternoEnum.SUBGRUPO,
    )
    analista.socios_asignados.append(dummy_socio)

    comerc_user = _create_user(
        db_session,
        email="comerc.ext@test.com",
        nombre_completo="Comercializador Externo",
        rol_enum=TipoRolEnum.COMERCIALIZADOR,
        supervisor_id=analista.id,
        comercializador_id=comercializador.id,
        modo_alcance=ModoAlcanceExternoEnum.PROPIO,
    )
    comerc_user.socios_asignados.append(dummy_socio)
    analista.comercializadores_asignados.append(comerc_user)

    interno = _create_user(
        db_session,
        email="interno@test.com",
        nombre_completo="Oficial Interno",
        rol_enum=TipoRolEnum.OFICIAL_CREDITO,
    )
    db_session.commit()

    gerente_id = gerente.id
    analista_id = analista.id
    comerc_user_id = comerc_user.id
    interno_id = interno.id
    socio_ids = {dummy_socio.id, socio_2.id}

    db_session.expire_all()

    gerente_db = db_session.get(Usuario, gerente_id)
    analista_db = db_session.get(Usuario, analista_id)
    comerc_db = db_session.get(Usuario, comerc_user_id)
    interno_db = db_session.get(Usuario, interno_id)

    assert gerente_db.modo_alcance == ModoAlcanceExternoEnum.TODO_SOCIO
    assert analista_db.modo_alcance == ModoAlcanceExternoEnum.SUBGRUPO
    assert comerc_db.modo_alcance == ModoAlcanceExternoEnum.PROPIO

    assert analista_db.supervisor.id == gerente_id
    assert analista_db in gerente_db.subordinados
    assert comerc_db.supervisor.id == analista_id
    assert comerc_db in analista_db.subordinados

    assert comerc_db.comercializador_id == comercializador.id
    assert comerc_db.comercializador.nombre == "Comercializadora Norte SA"

    assert {s.id for s in gerente_db.socios_asignados} == socio_ids
    assert [s.id for s in analista_db.socios_asignados] == [dummy_socio.id]
    assert [u.id for u in analista_db.comercializadores_asignados] == [comerc_user_id]

    assert interno_db.supervisor_id is None
    assert interno_db.comercializador_id is None
    assert interno_db.modo_alcance is None
    assert interno_db.supervisor is None
    assert interno_db.comercializador is None
    assert interno_db.socios_asignados == []
    assert interno_db.comercializadores_asignados == []


# =============================================================================
# 3. Orden de EstadoCredito, constantes, Credito.creado_por_usuario_id y actualizar_estado
# =============================================================================


def test_estado_credito_ordering_and_exported_constants():
    ordered = list(EstadoCredito)
    aprobado_idx = ordered.index(EstadoCredito.APROBADO)
    for estado in (
        EstadoCredito.CARGANDO,
        EstadoCredito.PENDIENTE_ANALISIS,
        EstadoCredito.OBSERVADO,
        EstadoCredito.ANALIZADO,
        EstadoCredito.FIRMADO,
    ):
        assert ordered.index(estado) < aprobado_idx

    assert ESTADOS_TRAMITE_EXTERNO == (
        EstadoCredito.CARGANDO,
        EstadoCredito.PENDIENTE_ANALISIS,
        EstadoCredito.OBSERVADO,
        EstadoCredito.ANALIZADO,
    )
    assert ESTADOS_PRE_APROBACION == ESTADOS_TRAMITE_EXTERNO + (EstadoCredito.FIRMADO,)
    assert ESTADOS_TRAMITE_EXTERNO_VALUES == {
        "CARGANDO",
        "PENDIENTE_ANALISIS",
        "OBSERVADO",
        "ANALIZADO",
    }
    assert ESTADOS_PRE_APROBACION_VALUES == {
        "CARGANDO",
        "PENDIENTE_ANALISIS",
        "OBSERVADO",
        "ANALIZADO",
        "FIRMADO",
    }

    for symbol in (
        "ModoAlcanceExternoEnum",
        "usuarios_socios",
        "usuarios_comercializadores_asignados",
        "ESTADOS_TRAMITE_EXTERNO",
        "ESTADOS_PRE_APROBACION",
        "ESTADOS_TRAMITE_EXTERNO_VALUES",
        "ESTADOS_PRE_APROBACION_VALUES",
    ):
        assert hasattr(db_models, symbol)
        assert symbol in db_models.__all__


def test_credito_creado_por_usuario_relationship(db_session, dummy_cliente):
    ext_user = _create_user(
        db_session,
        email="originador@test.com",
        nombre_completo="Originador Externo",
        rol_enum=TipoRolEnum.COMERCIALIZADOR,
    )
    cred = Credito(
        cliente_cuil=dummy_cliente.cuil,
        creado_por_usuario_id=ext_user.id,
        capital=15000.0,
        tna_c_iva=0.55,
        plazo=6,
        fecha_emision=date(2026, 5, 1),
        estado=EstadoCredito.CARGANDO,
        tipo_credito=TipoCredito.FRANCES,
        dia_vencimiento=28,
    )
    db_session.add(cred)
    db_session.commit()
    cred_id = cred.id

    db_session.expire_all()
    cred_db = db_session.get(Credito, cred_id)
    assert cred_db.creado_por_usuario_id == ext_user.id
    assert cred_db.creado_por_usuario is not None
    assert cred_db.creado_por_usuario.email == "originador@test.com"


@pytest.mark.parametrize(
    "estado_pre",
    [
        EstadoCredito.CARGANDO,
        EstadoCredito.PENDIENTE_ANALISIS,
        EstadoCredito.OBSERVADO,
        EstadoCredito.ANALIZADO,
        EstadoCredito.FIRMADO,
    ],
)
def test_credito_actualizar_estado_skips_pre_aprobacion_without_cuotas(
    db_session, dummy_cliente, estado_pre
):
    cred = Credito(
        cliente_cuil=dummy_cliente.cuil,
        capital=10000.0,
        tna_c_iva=0.50,
        plazo=3,
        fecha_emision=date(2026, 5, 1),
        estado=estado_pre,
        tipo_credito=TipoCredito.FRANCES,
        dia_vencimiento=28,
    )
    db_session.add(cred)
    db_session.commit()

    result = cred.actualizar_estado()
    assert result == estado_pre.value
    assert cred.estado == estado_pre


def test_credito_actualizar_estado_skips_tramite_externo_with_cuotas_and_recalculates_firmado_with_cuotas(
    db_session, dummy_cliente
):
    cred_cargando = Credito(
        cliente_cuil=dummy_cliente.cuil,
        capital=10000.0,
        tna_c_iva=0.50,
        plazo=1,
        fecha_emision=date(2026, 5, 1),
        estado=EstadoCredito.CARGANDO,
        tipo_credito=TipoCredito.FRANCES,
        dia_vencimiento=28,
    )
    cred_firmado = Credito(
        cliente_cuil=dummy_cliente.cuil,
        capital=10000.0,
        tna_c_iva=0.50,
        plazo=1,
        fecha_emision=date(2026, 5, 1),
        estado=EstadoCredito.FIRMADO,
        tipo_credito=TipoCredito.FRANCES,
        dia_vencimiento=28,
    )
    db_session.add_all([cred_cargando, cred_firmado])
    db_session.flush()

    db_session.add_all(
        [
            Cuota(
                credito_id=cred_cargando.id,
                nro_cuota=1,
                fecha_vencimiento=date(2026, 6, 28),
                capital=10000.0,
                interes=500.0,
                iva=105.0,
                estado=EstadoCuota.PENDIENTE,
            ),
            Cuota(
                credito_id=cred_firmado.id,
                nro_cuota=1,
                fecha_vencimiento=date(2026, 6, 28),
                capital=10000.0,
                interes=500.0,
                iva=105.0,
                estado=EstadoCuota.PENDIENTE,
            ),
        ]
    )
    db_session.commit()

    assert cred_cargando.actualizar_estado() == EstadoCredito.CARGANDO.value
    assert cred_cargando.estado == EstadoCredito.CARGANDO

    assert cred_firmado.actualizar_estado() == EstadoCredito.ACTIVO.value
    assert cred_firmado.estado in (EstadoCredito.ACTIVO, EstadoCredito.ACTIVO.value)


# =============================================================================
# 4. DocumentoLegajo.es_legajo_firmado
# =============================================================================


def test_documento_legajo_es_legajo_firmado_defaults_and_true(db_session, dummy_cliente):
    cred = Credito(
        cliente_cuil=dummy_cliente.cuil,
        capital=8000.0,
        tna_c_iva=0.50,
        plazo=2,
        fecha_emision=date(2026, 5, 1),
        estado=EstadoCredito.CARGANDO,
        tipo_credito=TipoCredito.FRANCES,
        dia_vencimiento=28,
    )
    db_session.add(cred)
    db_session.flush()

    doc_default = DocumentoLegajo(
        credito_id=cred.id,
        nombre_archivo="dni.pdf",
        ruta_archivo="/tmp/dni.pdf",
        tipo_archivo="application/pdf",
    )
    doc_firmado = DocumentoLegajo(
        credito_id=cred.id,
        nombre_archivo="legajo_firmado.pdf",
        ruta_archivo="/tmp/legajo_firmado.pdf",
        tipo_archivo="application/pdf",
        es_legajo_firmado=True,
    )
    db_session.add_all([doc_default, doc_firmado])
    db_session.commit()

    doc_default_id = doc_default.id
    doc_firmado_id = doc_firmado.id

    db_session.execute(
        text(
            "INSERT INTO documentos_legajo "
            "(credito_id, nombre_archivo, ruta_archivo, tipo_archivo, fecha_subida) "
            "VALUES (:cid, 'raw_sql.pdf', '/tmp/raw_sql.pdf', 'application/pdf', CURRENT_TIMESTAMP)"
        ),
        {"cid": cred.id},
    )
    db_session.commit()
    db_session.expire_all()

    doc_default_db = db_session.get(DocumentoLegajo, doc_default_id)
    doc_firmado_db = db_session.get(DocumentoLegajo, doc_firmado_id)
    doc_raw_db = (
        db_session.query(DocumentoLegajo)
        .filter(DocumentoLegajo.nombre_archivo == "raw_sql.pdf")
        .one()
    )

    assert doc_default_db.es_legajo_firmado is False
    assert doc_raw_db.es_legajo_firmado is False
    assert doc_firmado_db.es_legajo_firmado is True


# =============================================================================
# 5. Cliente.actualizar_estado()
# =============================================================================


@pytest.mark.parametrize(
    "estado_pre",
    [
        EstadoCredito.CARGANDO,
        EstadoCredito.PENDIENTE_ANALISIS,
        EstadoCredito.OBSERVADO,
        EstadoCredito.ANALIZADO,
        EstadoCredito.FIRMADO,
    ],
)
def test_cliente_actualizar_estado_ignores_single_pre_aprobacion_credit(
    db_session, dummy_cliente, estado_pre
):
    dummy_cliente.estado = EstadoClienteEnum.ACTIVO
    cred = Credito(
        cliente_cuil=dummy_cliente.cuil,
        capital=10000.0,
        tna_c_iva=0.50,
        plazo=2,
        fecha_emision=date(2026, 5, 1),
        estado=estado_pre,
        tipo_credito=TipoCredito.FRANCES,
        dia_vencimiento=28,
    )
    db_session.add(cred)
    db_session.commit()
    db_session.refresh(dummy_cliente)

    assert dummy_cliente.actualizar_estado() == EstadoClienteEnum.INACTIVO.value
    assert dummy_cliente.estado == EstadoClienteEnum.INACTIVO


@pytest.mark.parametrize(
    ("other_estado", "expected_cliente_estado"),
    [
        (EstadoCredito.ACTIVO, EstadoClienteEnum.ACTIVO),
        (EstadoCredito.MOROSO, EstadoClienteEnum.MOROSO),
        (EstadoCredito.CANCELADO, EstadoClienteEnum.INACTIVO),
    ],
)
def test_cliente_actualizar_estado_mixed_portfolios(
    db_session, dummy_cliente, other_estado, expected_cliente_estado
):
    pre_estado = (
        EstadoCredito.PENDIENTE_ANALISIS
        if other_estado == EstadoCredito.CANCELADO
        else EstadoCredito.CARGANDO
    )
    cred_pre = Credito(
        cliente_cuil=dummy_cliente.cuil,
        capital=5000.0,
        tna_c_iva=0.50,
        plazo=1,
        fecha_emision=date(2026, 5, 1),
        estado=pre_estado,
        tipo_credito=TipoCredito.FRANCES,
        dia_vencimiento=28,
    )
    cred_other = Credito(
        cliente_cuil=dummy_cliente.cuil,
        capital=5000.0,
        tna_c_iva=0.50,
        plazo=1,
        fecha_emision=date(2026, 4, 1),
        estado=other_estado,
        tipo_credito=TipoCredito.FRANCES,
        dia_vencimiento=28,
    )
    db_session.add_all([cred_pre, cred_other])
    db_session.commit()
    db_session.refresh(dummy_cliente)

    assert dummy_cliente.actualizar_estado() == expected_cliente_estado.value
    assert dummy_cliente.estado == expected_cliente_estado


# =============================================================================
# 6. Idempotencia de ensure_auth_schema y ensure_creditos_schema en SQLite legacy
# =============================================================================


def test_ensure_schemas_idempotent_on_legacy_sqlite_and_inserts_work():
    legacy_engine = create_engine("sqlite:///:memory:")
    with legacy_engine.begin() as conn:
        conn.execute(
            text(
                "CREATE TABLE roles ("
                "id INTEGER PRIMARY KEY AUTOINCREMENT, "
                "nombre VARCHAR(20) NOT NULL UNIQUE, "
                "descripcion VARCHAR(255))"
            )
        )
        conn.execute(
            text(
                "CREATE TABLE socios_comerciales ("
                "id INTEGER PRIMARY KEY AUTOINCREMENT, "
                "razon_social VARCHAR(150) NOT NULL UNIQUE, "
                "cuit VARCHAR(11) NOT NULL UNIQUE)"
            )
        )
        conn.execute(
            text(
                "CREATE TABLE comercializadores ("
                "id INTEGER PRIMARY KEY AUTOINCREMENT, "
                "nombre VARCHAR(150) NOT NULL UNIQUE)"
            )
        )
        conn.execute(
            text(
                "CREATE TABLE usuarios ("
                "id INTEGER PRIMARY KEY AUTOINCREMENT, "
                "email VARCHAR(255) NOT NULL UNIQUE, "
                "hashed_password VARCHAR(255) NOT NULL, "
                "nombre_completo VARCHAR(255) NOT NULL, "
                "is_active BOOLEAN, "
                "rol_id INTEGER NOT NULL)"
            )
        )
        conn.execute(
            text(
                "CREATE TABLE clientes ("
                "cuil VARCHAR(11) PRIMARY KEY, "
                "documento VARCHAR(10) NOT NULL UNIQUE, "
                "apellido VARCHAR(100) NOT NULL, "
                "nombre VARCHAR(100) NOT NULL)"
            )
        )
        conn.execute(
            text(
                "CREATE TABLE creditos ("
                "id INTEGER PRIMARY KEY AUTOINCREMENT, "
                "cliente_cuil VARCHAR(11) NOT NULL, "
                "capital NUMERIC(15, 2) NOT NULL, "
                "tna_c_iva NUMERIC(15, 6) NOT NULL, "
                "plazo INTEGER NOT NULL, "
                "fecha_emision DATE NOT NULL, "
                "estado VARCHAR(20), "
                "tipo_credito VARCHAR(20) NOT NULL, "
                "dia_vencimiento INTEGER NOT NULL)"
            )
        )
        conn.execute(
            text(
                "CREATE TABLE cuotas ("
                "id INTEGER PRIMARY KEY AUTOINCREMENT, "
                "credito_id INTEGER NOT NULL, "
                "nro_cuota INTEGER NOT NULL, "
                "fecha_vencimiento DATE NOT NULL, "
                "capital NUMERIC(15, 2) NOT NULL, "
                "interes NUMERIC(15, 2) NOT NULL, "
                "iva NUMERIC(15, 2), "
                "estado VARCHAR(20) NOT NULL, "
                "estado_cesion VARCHAR(20) NOT NULL)"
            )
        )
        conn.execute(
            text(
                "CREATE TABLE documentos_legajo ("
                "id INTEGER PRIMARY KEY AUTOINCREMENT, "
                "credito_id INTEGER NOT NULL, "
                "nombre_archivo VARCHAR(255) NOT NULL, "
                "ruta_archivo VARCHAR(500) NOT NULL, "
                "tipo_archivo VARCHAR(50) NOT NULL, "
                "fecha_subida DATETIME NOT NULL, "
                "transferencia_id INTEGER)"
            )
        )

    ensure_auth_schema(legacy_engine)
    ensure_auth_schema(legacy_engine)
    ensure_creditos_schema(legacy_engine)
    ensure_creditos_schema(legacy_engine)

    insp = inspect(legacy_engine)
    usuario_cols = {c["name"] for c in insp.get_columns("usuarios")}
    assert {"supervisor_id", "comercializador_id", "modo_alcance"} <= usuario_cols
    usuario_idxs = {idx["name"] for idx in insp.get_indexes("usuarios")}
    assert {"ix_usuarios_supervisor_id", "ix_usuarios_comercializador_id"} <= usuario_idxs
    assert insp.has_table("usuarios_socios")
    assert insp.has_table("usuarios_comercializadores_asignados")

    cred_cols = {c["name"] for c in insp.get_columns("creditos")}
    assert "creado_por_usuario_id" in cred_cols
    cred_idxs = {idx["name"] for idx in insp.get_indexes("creditos")}
    assert "ix_creditos_creado_por_usuario_id" in cred_idxs

    doc_cols = {c["name"] for c in insp.get_columns("documentos_legajo")}
    assert {"es_legajo_firmado", "orden"} <= doc_cols

    with legacy_engine.begin() as conn:
        conn.execute(text("INSERT INTO roles (nombre) VALUES ('ADMINISTRADOR')"))
        conn.execute(
            text(
                "INSERT INTO usuarios (email, hashed_password, nombre_completo, is_active, rol_id) "
                "VALUES ('legacy@test.com', 'hash', 'Legacy User', 1, 1)"
            )
        )
        conn.execute(
            text(
                "INSERT INTO clientes (cuil, documento, apellido, nombre) "
                "VALUES ('20123456789', '12345678', 'Legacy', 'Cliente')"
            )
        )
        conn.execute(
            text(
                "INSERT INTO creditos (cliente_cuil, capital, tna_c_iva, plazo, fecha_emision, estado, tipo_credito, dia_vencimiento) "
                "VALUES ('20123456789', 1000, 0.5, 1, '2026-05-01', 'CARGANDO', 'FRANCES', 28)"
            )
        )
        conn.execute(
            text(
                "INSERT INTO documentos_legajo (credito_id, nombre_archivo, ruta_archivo, tipo_archivo, fecha_subida) "
                "VALUES (1, 'legacy.pdf', '/tmp/legacy.pdf', 'application/pdf', CURRENT_TIMESTAMP)"
            )
        )

        u_row = conn.execute(
            text("SELECT supervisor_id, comercializador_id, modo_alcance FROM usuarios WHERE email = 'legacy@test.com'")
        ).one()
        assert u_row == (None, None, None)

        c_row = conn.execute(
            text("SELECT creado_por_usuario_id FROM creditos WHERE id = 1")
        ).one()
        assert c_row == (None,)

        d_row = conn.execute(
            text("SELECT es_legajo_firmado, orden FROM documentos_legajo WHERE id = 1")
        ).one()
        assert d_row[0] in (0, False)
        assert d_row[1] is None

    legacy_engine.dispose()


# =============================================================================
# 7. Pruebas unitarias de dialecto PostgreSQL sin servidor activo
# =============================================================================


class _FakeScalarAndFetchResult:
    def __init__(self, scalar_val=None, list_vals=None):
        self._scalar_val = scalar_val
        self._list_vals = list_vals or []

    def scalar(self):
        return self._scalar_val

    def scalars(self):
        vals = self._list_vals

        class _Scalars:
            def all(self_inner):
                return list(vals)

        return _Scalars()

    def fetchall(self):
        return [(v,) for v in self._list_vals]


def _make_fake_pg_engine(
    events: list[str],
    *,
    tiporol_exists: bool = True,
    pg_enum_labels: list[str] | None = None,
    modo_enum_exists: bool = False,
    in_tx: bool = False,
):
    pg_enum_labels = pg_enum_labels or []

    class _FakeAutocommitConn:
        def __init__(self):
            self._tx_active = False

        def __enter__(self):
            events.append("autocommit_enter")
            return self

        def __exit__(self, exc_type, exc, tb):
            events.append("autocommit_exit")
            return False

        def in_transaction(self):
            return self._tx_active

        def commit(self):
            events.append("autocommit_commit")
            self._tx_active = False

        def execute(self, stmt):
            sql = str(stmt)
            if in_tx:
                self._tx_active = True
            events.append(f"autocommit_exec:{sql}")
            if "typname = 'tiporolenum'" in sql and "pg_enum" not in sql:
                return _FakeScalarAndFetchResult(scalar_val=1 if tiporol_exists else None)
            if "FROM pg_enum" in sql:
                return _FakeScalarAndFetchResult(list_vals=pg_enum_labels)
            if "typname = 'modoalcanceexternoenum'" in sql:
                return _FakeScalarAndFetchResult(scalar_val=1 if modo_enum_exists else None)
            if "pg_type" in sql:
                return _FakeScalarAndFetchResult(scalar_val=1)
            return _FakeScalarAndFetchResult()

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
            return _FakeScalarAndFetchResult()

    class _FakePGEngine:
        dialect = SimpleNamespace(name="postgresql")

        def connect(self):
            events.append("connect")
            return _FakeRawConn()

        def begin(self):
            events.append("begin")
            return _FakeBeginConn()

    return _FakePGEngine()


def test_ensure_auth_schema_postgresql_name_based_enum(monkeypatch):
    events: list[str] = []
    created_tables: list[str] = []
    fake_engine = _make_fake_pg_engine(
        events,
        tiporol_exists=True,
        pg_enum_labels=[
            "ADMINISTRADOR",
            "GERENTE",
            "AUDITOR",
            "OPERADOR_COBRANZAS",
            "OFICIAL_CREDITO",
            "OPERADOR_INVERSIONES",
            "RESPONSABLE_FINANZAS",
        ],
        modo_enum_exists=False,
    )

    class _FakeAuthPGInspector:
        def has_table(self, name: str) -> bool:
            return name in ("usuarios", "socios_comerciales", "comercializadores")

        def get_columns(self, name: str):
            return [{"name": "id"}, {"name": "email"}] if name == "usuarios" else []

    monkeypatch.setattr(auth_mod, "inspect", lambda eng: _FakeAuthPGInspector())
    monkeypatch.setattr(
        auth_mod.Base.metadata,
        "create_all",
        lambda bind=None, tables=None, checkfirst=True: created_tables.extend(
            t.name for t in (tables or [])
        ),
    )

    ensure_auth_schema(fake_engine)

    assert "execution_options:AUTOCOMMIT" in events
    autocommit_exit_idx = events.index("autocommit_exit")
    begin_idx = events.index("begin")
    assert autocommit_exit_idx < begin_idx

    autocommit_sqls = [e for e in events[:autocommit_exit_idx] if e.startswith("autocommit_exec:")]
    assert any("FROM pg_type" in s and "tiporolenum" in s for s in autocommit_sqls)
    assert any("FROM pg_enum" in s and "tiporolenum" in s for s in autocommit_sqls)

    for label in ("SOCIO", "GERENTE_EXTERNO", "ANALISTA_EXTERNO", "COMERCIALIZADOR"):
        idx = events.index(f"autocommit_exec:ALTER TYPE tiporolenum ADD VALUE IF NOT EXISTS '{label}'")
        assert idx < autocommit_exit_idx < begin_idx

    for bad_label in ("Socio / Directorio", "Gerente Externo", "Analista Externo", "Comercializador"):
        assert not any(bad_label in e for e in events)

    assert (
        "autocommit_exec:CREATE TYPE modoalcanceexternoenum AS ENUM ('PROPIO', 'SUBGRUPO', 'TODO_SOCIO')"
        in events
    )

    begin_sqls = [e for e in events[begin_idx:] if e.startswith("begin_exec:")]
    assert any(
        "ALTER TABLE usuarios ADD COLUMN supervisor_id INTEGER NULL REFERENCES usuarios(id) ON DELETE SET NULL"
        in s
        for s in begin_sqls
    )
    assert any(
        "ALTER TABLE usuarios ADD COLUMN comercializador_id INTEGER NULL REFERENCES comercializadores(id) ON DELETE SET NULL"
        in s
        for s in begin_sqls
    )
    assert any(
        "ALTER TABLE usuarios ADD COLUMN modo_alcance modoalcanceexternoenum NULL" in s
        for s in begin_sqls
    )
    assert any("CREATE INDEX IF NOT EXISTS ix_usuarios_supervisor_id ON usuarios (supervisor_id)" in s for s in begin_sqls)
    assert any("CREATE INDEX IF NOT EXISTS ix_usuarios_comercializador_id ON usuarios (comercializador_id)" in s for s in begin_sqls)
    assert set(created_tables) == {"usuarios_socios", "usuarios_comercializadores_asignados"}


def test_ensure_auth_schema_postgresql_legacy_value_based_enum(monkeypatch):
    events: list[str] = []
    fake_engine = _make_fake_pg_engine(
        events,
        tiporol_exists=True,
        pg_enum_labels=[
            "Administrador",
            "Gerente",
            "Auditor / Solo Lectura",
            "Operador de Cobranzas",
            "Oficial de Crédito",
            "Operador de Inversiones",
            "Responsable de Finanzas",
        ],
        modo_enum_exists=True,
    )

    class _FakeAuthPGInspector:
        def has_table(self, name: str) -> bool:
            return name in (
                "usuarios",
                "socios_comerciales",
                "comercializadores",
                "usuarios_socios",
                "usuarios_comercializadores_asignados",
            )

        def get_columns(self, name: str):
            return [
                {"name": "id"},
                {"name": "supervisor_id"},
                {"name": "comercializador_id"},
                {"name": "modo_alcance"},
            ]

    monkeypatch.setattr(auth_mod, "inspect", lambda eng: _FakeAuthPGInspector())

    ensure_auth_schema(fake_engine)

    for label in ("Socio / Directorio", "Gerente Externo", "Analista Externo", "Comercializador"):
        assert f"autocommit_exec:ALTER TYPE tiporolenum ADD VALUE IF NOT EXISTS '{label}'" in events

    for bad_label in ("SOCIO", "GERENTE_EXTERNO", "ANALISTA_EXTERNO", "COMERCIALIZADOR"):
        assert f"autocommit_exec:ALTER TYPE tiporolenum ADD VALUE IF NOT EXISTS '{bad_label}'" not in events

    for val in ("PROPIO", "SUBGRUPO", "TODO_SOCIO"):
        assert (
            f"autocommit_exec:ALTER TYPE modoalcanceexternoenum ADD VALUE IF NOT EXISTS '{val}'"
            in events
        )


def test_ensure_creditos_schema_postgresql_autocommit_and_separate_transactions(monkeypatch):
    events: list[str] = []
    fake_engine = _make_fake_pg_engine(events)

    class _FakeCreditosPGInspector:
        def has_table(self, name: str) -> bool:
            return name in (
                "creditos",
                "cuotas",
                "documentos_legajo",
                "usuarios",
                "cobranzas",
                "liquidaciones_cuotas",
                "operaciones_cartera",
                "carteras",
            )

        def get_columns(self, name: str):
            if name == "creditos":
                return [{"name": "id"}, {"name": "estado"}]
            if name == "documentos_legajo":
                return [{"name": "id"}, {"name": "nombre_archivo"}]
            if name == "cuotas":
                return [{"name": "estado_cesion"}]
            return []

    monkeypatch.setattr(creditos_mod, "inspect", lambda eng: _FakeCreditosPGInspector())

    ensure_creditos_schema(fake_engine)

    autocommit_exit_idx = events.index("autocommit_exit")
    first_begin_idx = events.index("begin")
    assert autocommit_exit_idx < first_begin_idx

    expected_autocommit_alters = [
        "ALTER TYPE estadocuota ADD VALUE IF NOT EXISTS 'ANULADA'",
        "ALTER TYPE estadocredito ADD VALUE IF NOT EXISTS 'CARGANDO'",
        "ALTER TYPE estadocredito ADD VALUE IF NOT EXISTS 'PENDIENTE_ANALISIS'",
        "ALTER TYPE estadocredito ADD VALUE IF NOT EXISTS 'OBSERVADO'",
        "ALTER TYPE estadocredito ADD VALUE IF NOT EXISTS 'ANALIZADO'",
    ]
    for sql in expected_autocommit_alters:
        idx = events.index(f"autocommit_exec:{sql}")
        assert idx < autocommit_exit_idx

    # Transacciones separadas: creditos, documentos_legajo, backfill cuotas
    begin_indices = [i for i, e in enumerate(events) if e == "begin"]
    assert len(begin_indices) == 3

    cred_tx_events = events[begin_indices[0] : begin_indices[1]]
    doc_tx_events = events[begin_indices[1] : begin_indices[2]]
    cuota_tx_events = events[begin_indices[2] :]

    assert any(
        "ALTER TABLE creditos ADD COLUMN creado_por_usuario_id INTEGER NULL REFERENCES usuarios(id) ON DELETE SET NULL"
        in e
        for e in cred_tx_events
    )
    assert any(
        "CREATE INDEX IF NOT EXISTS ix_creditos_creado_por_usuario_id ON creditos (creado_por_usuario_id)"
        in e
        for e in cred_tx_events
    )
    assert any(
        "ALTER TABLE documentos_legajo ADD COLUMN es_legajo_firmado BOOLEAN NOT NULL DEFAULT FALSE"
        in e
        for e in doc_tx_events
    )
    assert any(
        "ALTER TABLE documentos_legajo ADD COLUMN orden INTEGER NULL"
        in e
        for e in doc_tx_events
    )
    assert any("UPDATE cuotas SET estado = 'ANULADA'" in e for e in cuota_tx_events)


def test_rol_nombre_postgresql_dialect_bind_processor():
    pg_dialect = postgresql.dialect()
    bind_proc = Rol.nombre.type.bind_processor(pg_dialect)
    assert bind_proc is not None

    for role in (
        TipoRolEnum.SOCIO,
        TipoRolEnum.GERENTE_EXTERNO,
        TipoRolEnum.ANALISTA_EXTERNO,
        TipoRolEnum.COMERCIALIZADOR,
    ):
        assert bind_proc(role) == role.name
        assert bind_proc(role.value) == role.name
        assert bind_proc(role.name) == role.name


# =============================================================================
# 8. Verificacion de lifespan() en src/api/main.py
# =============================================================================


def test_main_lifespan_calls_ensure_auth_schema_before_seed_admin(monkeypatch):
    import src.api.main as main_mod
    from src.database.models import socios as socios_mod
    from src.database.models.creditos import cobranzas as cobranzas_mod
    from src.database.models.creditos import facturacion as facturacion_mod
    from src.database.models.finance import bancos as bancos_mod

    calls: list[str] = []

    monkeypatch.setattr(main_mod, "_startup_db_lock", lambda eng: nullcontext())
    monkeypatch.setattr(
        main_mod.Base.metadata,
        "create_all",
        lambda bind=None: calls.append("create_all"),
    )
    monkeypatch.setattr(
        auth_mod,
        "ensure_auth_schema",
        lambda eng: calls.append("ensure_auth_schema"),
    )
    monkeypatch.setattr(
        creditos_mod,
        "ensure_creditos_schema",
        lambda eng: calls.append("ensure_creditos_schema"),
    )
    monkeypatch.setattr(
        facturacion_mod,
        "ensure_facturas_schema",
        lambda eng: calls.append("ensure_facturas_schema"),
    )
    monkeypatch.setattr(
        socios_mod,
        "ensure_tasas_comisiones_schema",
        lambda eng: calls.append("ensure_tasas_comisiones_schema"),
    )
    monkeypatch.setattr(
        socios_mod,
        "ensure_socios_anticipos_schema",
        lambda eng: calls.append("ensure_socios_anticipos_schema"),
    )
    monkeypatch.setattr(
        cobranzas_mod,
        "ensure_procesos_schema",
        lambda eng: calls.append("ensure_procesos_schema"),
    )
    monkeypatch.setattr(
        bancos_mod,
        "ensure_bancos_schema",
        lambda eng: calls.append("ensure_bancos_schema"),
    )
    monkeypatch.setattr(main_mod, "init_main_company", lambda: calls.append("init_main_company"))
    monkeypatch.setattr(main_mod, "seed_admin", lambda: calls.append("seed_admin"))
    monkeypatch.setattr(main_mod, "seed_bancos", lambda: calls.append("seed_bancos"))
    monkeypatch.setattr(main_mod, "SessionLocal", lambda: nullcontext(SimpleNamespace(rollback=lambda: None)))
    monkeypatch.setattr(main_mod, "seed_provincias", lambda db: calls.append("seed_provincias"))
    monkeypatch.setattr(main_mod, "seed_conceptos", lambda db: calls.append("seed_conceptos"))
    monkeypatch.setattr(main_mod, "seed_modulos", lambda db: calls.append("seed_modulos"))
    monkeypatch.setattr(main_mod, "start_scheduler", lambda: calls.append("start_scheduler"))
    monkeypatch.setattr(main_mod, "stop_scheduler", lambda: calls.append("stop_scheduler"))

    cm = main_mod.lifespan(main_mod.app)
    _run_coro_sync(cm.__aenter__())
    _run_coro_sync(cm.__aexit__(None, None, None))

    assert "ensure_auth_schema" in calls
    assert "ensure_creditos_schema" in calls
    assert "seed_admin" in calls
    assert calls.index("create_all") < calls.index("ensure_auth_schema") < calls.index("seed_admin")


def test_ensure_schemas_commit_when_pg8000_stays_in_transaction(monkeypatch):
    """Simula pg8000 manteniendo in_transaction()=True bajo AUTOCOMMIT y verifica commit explícito."""
    auth_events: list[str] = []
    auth_engine = _make_fake_pg_engine(
        auth_events,
        tiporol_exists=True,
        pg_enum_labels=["ADMINISTRADOR", "GERENTE"],
        modo_enum_exists=False,
        in_tx=True,
    )

    class _FakePGInspector:
        def has_table(self, name: str) -> bool:
            return name in ("usuarios", "creditos", "documentos_legajo")

        def get_columns(self, name: str):
            return [{"name": "id"}]

    monkeypatch.setattr(auth_mod, "inspect", lambda eng: _FakePGInspector())
    monkeypatch.setattr(creditos_mod, "inspect", lambda eng: _FakePGInspector())
    monkeypatch.setattr(
        auth_mod.Base.metadata,
        "create_all",
        lambda bind=None, tables=None, checkfirst=True: None,
    )

    ensure_auth_schema(auth_engine)
    assert "autocommit_commit" in auth_events
    assert auth_events.index("autocommit_commit") < auth_events.index("autocommit_exit") < auth_events.index("begin")

    cred_events: list[str] = []
    cred_engine = _make_fake_pg_engine(cred_events, in_tx=True)
    ensure_creditos_schema(cred_engine)
    assert "autocommit_commit" in cred_events
    assert cred_events.index("autocommit_commit") < cred_events.index("autocommit_exit") < cred_events.index("begin")
