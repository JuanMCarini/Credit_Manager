from datetime import date
import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from starlette.requests import Request

from src.api.dependencies.auth import (
    create_access_token,
    enforce_rbac,
    get_password_hash,
    login_rate_limiter,
)
from src.api.main import app
from src.database.connection import get_db
from src.database.models.auth import (
    ModoAlcanceExternoEnum,
    Rol,
    TipoRolEnum,
    Usuario,
)
from src.database.models.creditos.clientes import Cliente
from src.database.models.creditos.creditos import Credito, EstadoCredito
from src.database.models.socios import Comercializador, SocioComercial
from src.database.models.system import ModuloSistema
from src.services.external_scope import (
    apply_cliente_scope,
    apply_credito_scope,
    assert_can_access_credito,
    assert_can_access_socio,
    can_access_credito,
    get_allowed_socio_ids,
    get_subtree_user_ids,
    get_visible_creator_scope,
    is_external_user,
    is_internal_user_manager,
    validate_no_supervisor_cycle,
)


def _make_request(method: str, path: str, token: str | None = None) -> Request:
    headers = []
    if token:
        headers.append((b"authorization", f"Bearer {token}".encode("utf-8")))
    scope = {
        "type": "http",
        "method": method,
        "path": path,
        "headers": headers,
        "query_string": b"",
        "client": ("127.0.0.1", 12345),
    }
    return Request(scope)


def _run_coro_sync(coro):
    try:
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
    email: str,
    rol_enum: TipoRolEnum,
    *,
    password: str = "ValidPass#2026",
    supervisor_id: int | None = None,
    modo_alcance: ModoAlcanceExternoEnum | None = None,
    comercializador_id: int | None = None,
    socios: list[SocioComercial] | None = None,
) -> Usuario:
    rol = _get_or_create_role(db_session, rol_enum)
    user = Usuario(
        email=email,
        hashed_password=get_password_hash(password),
        nombre_completo=f"User {email.split('@')[0]}",
        rol_id=rol.id,
        is_active=True,
        supervisor_id=supervisor_id,
        modo_alcance=modo_alcance,
        comercializador_id=comercializador_id,
    )
    if socios:
        user.socios_asignados = list(socios)
    db_session.add(user)
    db_session.commit()
    db_session.refresh(user)
    return user


def _create_socio(db_session, razon_social: str, cuit: str) -> SocioComercial:
    socio = SocioComercial(razon_social=razon_social, cuit=cuit, dia_corte=28)
    db_session.add(socio)
    db_session.commit()
    db_session.refresh(socio)
    return socio


def _create_cliente(db_session, cuil: str, doc: str, apellido: str) -> Cliente:
    cli = Cliente(
        cuil=cuil,
        documento=doc,
        apellido=apellido,
        nombre="Test",
        fecha_nacimiento=date(1990, 1, 1),
    )
    db_session.add(cli)
    db_session.commit()
    db_session.refresh(cli)
    return cli


def _create_credito(
    db_session,
    cliente: Cliente,
    socio: SocioComercial,
    *,
    creado_por_usuario_id: int | None = None,
    comercializador_id: int | None = None,
    estado: EstadoCredito = EstadoCredito.APROBADO,
) -> Credito:
    cred = Credito(
        cliente_cuil=cliente.cuil,
        socio_originador_id=socio.id,
        creado_por_usuario_id=creado_por_usuario_id,
        comercializador_id=comercializador_id,
        capital=10000.0,
        tna_c_iva=0.5,
        plazo=6,
        fecha_emision=date(2026, 5, 1),
        estado=estado,
        dia_vencimiento=28,
    )
    db_session.add(cred)
    db_session.commit()
    db_session.refresh(cred)
    return cred


def test_role_helpers_and_allowed_socios(db_session):
    socio_a = _create_socio(db_session, "Mutual AMUF", "30100000001")
    socio_b = _create_socio(db_session, "Otro Socio", "30100000002")

    admin = _create_user(db_session, "admin@test.com", TipoRolEnum.ADMINISTRADOR)
    gerente_int = _create_user(db_session, "gerente@test.com", TipoRolEnum.GERENTE)
    oficial = _create_user(db_session, "oficial@test.com", TipoRolEnum.OFICIAL_CREDITO)
    comercializador = _create_user(
        db_session,
        "vend@test.com",
        TipoRolEnum.COMERCIALIZADOR,
        modo_alcance=ModoAlcanceExternoEnum.PROPIO,
        socios=[socio_b, socio_a],
    )

    assert not is_external_user(admin)
    assert not is_external_user(gerente_int)
    assert not is_external_user(oficial)
    assert is_external_user(comercializador)

    assert is_internal_user_manager(admin)
    assert is_internal_user_manager(gerente_int)
    assert not is_internal_user_manager(oficial)
    assert not is_internal_user_manager(comercializador)

    assert get_allowed_socio_ids(db_session, admin) == []
    assert get_allowed_socio_ids(db_session, comercializador) == sorted([socio_a.id, socio_b.id])


def test_subtree_and_cycle_validation(db_session):
    gerente_ext = _create_user(db_session, "gext@test.com", TipoRolEnum.GERENTE_EXTERNO)
    analista = _create_user(
        db_session,
        "an1@test.com",
        TipoRolEnum.ANALISTA_EXTERNO,
        supervisor_id=gerente_ext.id,
    )
    vend1 = _create_user(
        db_session,
        "v1@test.com",
        TipoRolEnum.COMERCIALIZADOR,
        supervisor_id=analista.id,
    )
    vend2 = _create_user(
        db_session,
        "v2@test.com",
        TipoRolEnum.COMERCIALIZADOR,
        supervisor_id=analista.id,
    )

    assert get_subtree_user_ids(db_session, gerente_ext.id) == {
        gerente_ext.id,
        analista.id,
        vend1.id,
        vend2.id,
    }
    assert get_subtree_user_ids(db_session, analista.id) == {analista.id, vend1.id, vend2.id}
    assert get_subtree_user_ids(db_session, vend1.id) == {vend1.id}

    # Auto-supervisión -> ValueError
    with pytest.raises(ValueError):
        validate_no_supervisor_cycle(db_session, gerente_ext.id, gerente_ext.id)

    # Ciclo directo A -> B -> A
    with pytest.raises(ValueError):
        validate_no_supervisor_cycle(db_session, gerente_ext.id, analista.id)

    # Ciclo 3 niveles A -> B -> C -> A
    with pytest.raises(ValueError):
        validate_no_supervisor_cycle(db_session, gerente_ext.id, vend1.id)

    # Reasignación válida sin ciclo
    otro_analista = _create_user(
        db_session,
        "an2@test.com",
        TipoRolEnum.ANALISTA_EXTERNO,
        supervisor_id=gerente_ext.id,
    )
    validate_no_supervisor_cycle(db_session, vend1.id, otro_analista.id)


def test_external_credit_and_client_scoping_matrix(db_session):
    amuf = _create_socio(db_session, "Mutual AMUF", "30200000001")
    otro_socio = _create_socio(db_session, "Socio B", "30200000002")

    com_v1 = Comercializador(nombre="Vendedor Uno")
    com_v2 = Comercializador(nombre="Vendedor Dos")
    com_v3 = Comercializador(nombre="Vendedor Tres")
    db_session.add_all([com_v1, com_v2, com_v3])
    db_session.flush()

    gerente_todo = _create_user(
        db_session,
        "gerente_amuf@test.com",
        TipoRolEnum.GERENTE_EXTERNO,
        modo_alcance=ModoAlcanceExternoEnum.TODO_SOCIO,
        socios=[amuf],
    )
    analista_1 = _create_user(
        db_session,
        "analista1@test.com",
        TipoRolEnum.ANALISTA_EXTERNO,
        supervisor_id=gerente_todo.id,
        modo_alcance=ModoAlcanceExternoEnum.SUBGRUPO,
        socios=[amuf],
    )
    analista_2 = _create_user(
        db_session,
        "analista2@test.com",
        TipoRolEnum.ANALISTA_EXTERNO,
        supervisor_id=gerente_todo.id,
        modo_alcance=ModoAlcanceExternoEnum.SUBGRUPO,
        socios=[amuf],
    )
    vend_1 = _create_user(
        db_session,
        "vend1@test.com",
        TipoRolEnum.COMERCIALIZADOR,
        supervisor_id=analista_1.id,
        modo_alcance=ModoAlcanceExternoEnum.PROPIO,
        comercializador_id=com_v1.id,
        socios=[amuf],
    )
    vend_2 = _create_user(
        db_session,
        "vend2@test.com",
        TipoRolEnum.COMERCIALIZADOR,
        supervisor_id=analista_2.id,
        modo_alcance=ModoAlcanceExternoEnum.PROPIO,
        comercializador_id=com_v2.id,
        socios=[amuf],
    )
    vend_otro_socio = _create_user(
        db_session,
        "vend3@test.com",
        TipoRolEnum.COMERCIALIZADOR,
        modo_alcance=ModoAlcanceExternoEnum.PROPIO,
        comercializador_id=com_v3.id,
        socios=[otro_socio],
    )
    sin_socios = _create_user(
        db_session,
        "sinsocios@test.com",
        TipoRolEnum.ANALISTA_EXTERNO,
        modo_alcance=ModoAlcanceExternoEnum.TODO_SOCIO,
        socios=[],
    )
    admin = _create_user(db_session, "admin_scope@test.com", TipoRolEnum.ADMINISTRADOR)

    # Compartición N:M: analista_1 también tiene asignado a vend_2 (y a vend_otro_socio, pero sin permiso de otro_socio)
    analista_1.comercializadores_asignados = [vend_2, vend_otro_socio]
    db_session.commit()

    cli_1 = _create_cliente(db_session, "20111111111", "11111111", "Uno")
    cli_2 = _create_cliente(db_session, "20222222222", "22222222", "Dos")
    cli_hist = _create_cliente(db_session, "20333333333", "33333333", "Hist")
    cli_otro = _create_cliente(db_session, "20444444444", "44444444", "Otro")

    c_v1 = _create_credito(
        db_session, cli_1, amuf, creado_por_usuario_id=vend_1.id, comercializador_id=com_v1.id
    )
    c_v2 = _create_credito(
        db_session, cli_2, amuf, creado_por_usuario_id=vend_2.id, comercializador_id=com_v2.id
    )
    c_hist_amuf = _create_credito(
        db_session, cli_hist, amuf, creado_por_usuario_id=None, comercializador_id=None
    )
    c_otro_socio = _create_credito(
        db_session,
        cli_otro,
        otro_socio,
        creado_por_usuario_id=vend_otro_socio.id,
        comercializador_id=com_v3.id,
    )

    # 1. Comercializador 1 ve únicamente su crédito y su cliente
    v1_ids = {c.id for c in apply_credito_scope(db_session.query(Credito), db_session, vend_1).all()}
    assert v1_ids == {c_v1.id}
    assert {c.cuil for c in apply_cliente_scope(db_session.query(Cliente), db_session, vend_1).all()} == {
        cli_1.cuil
    }
    assert can_access_credito(db_session, vend_1, c_v1)
    assert not can_access_credito(db_session, vend_1, c_v2)
    with pytest.raises(HTTPException) as exc_cred:
        assert_can_access_credito(db_session, vend_1, c_v2)
    assert exc_cred.value.status_code == 403
    with pytest.raises(HTTPException) as exc_soc:
        assert_can_access_socio(db_session, vend_1, otro_socio.id)
    assert exc_soc.value.status_code == 403

    # 2. Analista 1 (SUBGRUPO + compartido N:M): ve c_v1 (subárbol) y c_v2 (asignado),
    #    pero NO c_hist_amuf ni c_otro_socio (aunque vend_otro_socio esté asignado, no tiene ese socio)
    a1_ids = {c.id for c in apply_credito_scope(db_session.query(Credito), db_session, analista_1).all()}
    assert a1_ids == {c_v1.id, c_v2.id}
    assert {c.cuil for c in apply_cliente_scope(db_session.query(Cliente), db_session, analista_1).all()} == {
        cli_1.cuil,
        cli_2.cuil,
    }
    vis_u, vis_c = get_visible_creator_scope(db_session, analista_1)
    assert vend_1.id in vis_u and vend_2.id in vis_u
    assert com_v1.id in vis_c and com_v2.id in vis_c

    # 3. Analista 2 (SUBGRUPO sin compartición): ve solo c_v2
    a2_ids = {c.id for c in apply_credito_scope(db_session.query(Credito), db_session, analista_2).all()}
    assert a2_ids == {c_v2.id}

    # 4. Gerente Externo TODO_SOCIO: ve c_v1, c_v2 y c_hist_amuf, pero NO c_otro_socio
    g_ids = {c.id for c in apply_credito_scope(db_session.query(Credito), db_session, gerente_todo).all()}
    assert g_ids == {c_v1.id, c_v2.id, c_hist_amuf.id}
    assert not can_access_credito(db_session, gerente_todo, c_otro_socio)

    # 5. Usuario externo sin socios asignados (fail-closed)
    assert apply_credito_scope(db_session.query(Credito), db_session, sin_socios).all() == []
    assert apply_cliente_scope(db_session.query(Cliente), db_session, sin_socios).all() == []

    # 6. Interno ve todo
    adm_ids = {c.id for c in apply_credito_scope(db_session.query(Credito), db_session, admin).all()}
    assert adm_ids == {c_v1.id, c_v2.id, c_hist_amuf.id, c_otro_socio.id}


def test_rbac_external_and_manager_permissions(db_session):
    socio = _create_socio(db_session, "AMUF RBAC", "30300000001")
    vend = _create_user(db_session, "rbac_vend@test.com", TipoRolEnum.COMERCIALIZADOR, socios=[socio])
    analista = _create_user(db_session, "rbac_an@test.com", TipoRolEnum.ANALISTA_EXTERNO, socios=[socio])
    gerente_ext = _create_user(db_session, "rbac_gext@test.com", TipoRolEnum.GERENTE_EXTERNO, socios=[socio])
    gerente_int = _create_user(db_session, "rbac_gint@test.com", TipoRolEnum.GERENTE)
    oficial = _create_user(db_session, "rbac_ofi@test.com", TipoRolEnum.OFICIAL_CREDITO)

    t_vend = create_access_token({"sub": vend.email})
    t_an = create_access_token({"sub": analista.email})
    t_gext = create_access_token({"sub": gerente_ext.email})
    t_gint = create_access_token({"sub": gerente_int.email})
    t_ofi = create_access_token({"sub": oficial.email})

    # Módulos internos bloqueados para los 3 roles externos
    blocked_reads = [
        "/api/finanzas/bancos",
        "/api/cheques",
        "/api/v1/inversores",
        "/api/v1/carteras",
        "/api/v1/cobranzas",
        "/api/v1/liquidaciones",
        "/api/v1/facturacion/emitidas",
        "/api/v1/reports/balances",
        "/api/v1/bcra/deudores",
        "/api/v1/planes",
        "/api/v1/system/arca/descargar-key",
    ]
    for tok in (t_vend, t_an, t_gext):
        for path in blocked_reads:
            with pytest.raises(HTTPException) as exc:
                _run_coro_sync(enforce_rbac(_make_request("GET", path, tok), db=db_session))
            assert exc.value.status_code == 403, f"Expected 403 for {path}"

    # Escrituras restringidas para externos (auxiliares, papeleria CRUD, system, procesos/import masiva)
    blocked_writes = [
        ("POST", "/api/v1/auxiliares/socios"),
        ("PUT", "/api/v1/auxiliares/socios/1"),
        ("DELETE", "/api/v1/auxiliares/socios/1"),
        ("POST", "/api/v1/papeleria/upload"),
        ("DELETE", "/api/v1/papeleria/1"),
        ("PUT", "/api/v1/system/modules"),
        ("POST", "/api/v1/creditos/procesos/upload-batch"),
        ("POST", "/api/v1/creditos/importacion-masiva"),
    ]
    for tok in (t_vend, t_an, t_gext):
        for method, path in blocked_writes:
            with pytest.raises(HTTPException) as exc:
                _run_coro_sync(enforce_rbac(_make_request(method, path, tok), db=db_session))
            assert exc.value.status_code == 403, f"Expected 403 for {method} {path}"

    # /api/usuarios: ANALISTA_EXTERNO, COMERCIALIZADOR y OFICIAL_CREDITO -> 403
    for tok in (t_vend, t_an, t_ofi):
        with pytest.raises(HTTPException) as exc:
            _run_coro_sync(enforce_rbac(_make_request("GET", "/api/usuarios", tok), db=db_session))
        assert exc.value.status_code == 403

    # /api/usuarios: GERENTE interno y GERENTE_EXTERNO pasan enforce_rbac
    assert _run_coro_sync(enforce_rbac(_make_request("GET", "/api/usuarios", t_gint), db=db_session)).id == gerente_int.id
    assert _run_coro_sync(enforce_rbac(_make_request("GET", "/api/usuarios", t_gext), db=db_session)).id == gerente_ext.id
    assert _run_coro_sync(enforce_rbac(_make_request("POST", "/api/usuarios", t_gext), db=db_session)).id == gerente_ext.id

    # Rutas permitidas para todos los roles externos
    allowed_calls = [
        ("GET", "/api/v1/creditos"),
        ("GET", "/api/v1/clientes"),
        ("GET", "/api/v1/auxiliares/socios"),
        ("POST", "/api/v1/auxiliares/socios/data"),
        ("GET", "/api/v1/system/modules"),
        ("POST", "/api/v1/creditos/originacion"),
        ("POST", "/api/v1/papeleria/generar_por_credito/1"),
    ]
    for tok, expected_id in ((t_vend, vend.id), (t_an, analista.id), (t_gext, gerente_ext.id)):
        for method, path in allowed_calls:
            res_user = _run_coro_sync(enforce_rbac(_make_request(method, path, tok), db=db_session))
            assert res_user.id == expected_id


def test_login_and_refresh_enriched_user_payload_and_testclient_rbac(db_session):
    login_rate_limiter.clear_all()
    amuf = _create_socio(db_session, "Mutual AMUF Login", "30400000001")
    com = Comercializador(nombre="Comercializador Login")
    db_session.add(com)
    db_session.flush()

    db_session.add(ModuloSistema(codigo="creditos", nombre="Cartera de Créditos", activo=True))
    db_session.add(ModuloSistema(codigo="finanzas", nombre="Finanzas", activo=True))
    db_session.commit()

    ext_user = _create_user(
        db_session,
        "ext_login@test.com",
        TipoRolEnum.ANALISTA_EXTERNO,
        password="ValidPass#2026",
        modo_alcance=ModoAlcanceExternoEnum.SUBGRUPO,
        comercializador_id=com.id,
        socios=[amuf],
    )
    int_user = _create_user(
        db_session,
        "int_login@test.com",
        TipoRolEnum.OFICIAL_CREDITO,
        password="ValidPass#2026",
    )

    def _override_get_db():
        yield db_session

    app.dependency_overrides[get_db] = _override_get_db
    try:
        client = TestClient(app)

        # Login usuario externo
        resp_ext = client.post(
            "/api/auth/login",
            data={"username": ext_user.email, "password": "ValidPass#2026"},
        )
        assert resp_ext.status_code == 200
        body_ext = resp_ext.json()
        user_payload = body_ext["user"]
        assert user_payload["id"] == ext_user.id
        assert user_payload["rol"] == TipoRolEnum.ANALISTA_EXTERNO.value
        assert user_payload["es_externo"] is True
        assert user_payload["modo_alcance"] == "SUBGRUPO"
        assert user_payload["comercializador_id"] == com.id
        assert user_payload["socios_asignados"] == [
            {"id": amuf.id, "razon_social": "Mutual AMUF Login"}
        ]

        ext_headers = {"Authorization": f"Bearer {body_ext['access_token']}"}

        # Refresh mantiene campos enriquecidos
        resp_ref = client.post("/api/auth/refresh", headers=ext_headers)
        assert resp_ref.status_code == 200
        ref_user = resp_ref.json()["user"]
        assert ref_user["id"] == ext_user.id
        assert ref_user["es_externo"] is True
        assert ref_user["socios_asignados"] == [
            {"id": amuf.id, "razon_social": "Mutual AMUF Login"}
        ]

        # TestClient real bloquea rutas internas con 403 y permite GET /api/v1/system/modules
        assert client.get("/api/finanzas/bancos", headers=ext_headers).status_code == 403
        assert client.get("/api/usuarios", headers=ext_headers).status_code == 403
        assert client.post("/api/v1/auxiliares/socios", json={"razon_social": "X", "cuit": "30999999999"}, headers=ext_headers).status_code == 403
        assert client.get("/api/v1/system/modules", headers=ext_headers).status_code == 200

        # Login usuario interno
        resp_int = client.post(
            "/api/auth/login",
            data={"username": int_user.email, "password": "ValidPass#2026"},
        )
        assert resp_int.status_code == 200
        int_payload = resp_int.json()["user"]
        assert int_payload["id"] == int_user.id
        assert int_payload["es_externo"] is False
        assert int_payload["modo_alcance"] is None
        assert int_payload["comercializador_id"] is None
        assert int_payload["socios_asignados"] == []
    finally:
        app.dependency_overrides.clear()
        login_rate_limiter.clear_all()
