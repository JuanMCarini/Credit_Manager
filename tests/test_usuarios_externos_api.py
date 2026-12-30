from datetime import date
import pytest
from fastapi.testclient import TestClient

from src.api.dependencies.auth import create_access_token, get_password_hash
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


def _seed_roles(db_session) -> dict[TipoRolEnum, Rol]:
    roles: dict[TipoRolEnum, Rol] = {}
    for rol_enum in TipoRolEnum:
        rol = db_session.query(Rol).filter(Rol.nombre == rol_enum).first()
        if not rol:
            rol = Rol(nombre=rol_enum)
            db_session.add(rol)
            db_session.flush()
        roles[rol_enum] = rol
    db_session.commit()
    return roles


def _create_user(
    db_session,
    roles: dict[TipoRolEnum, Rol],
    email: str,
    rol_enum: TipoRolEnum,
    *,
    nombre_completo: str | None = None,
    supervisor_id: int | None = None,
    modo_alcance: ModoAlcanceExternoEnum | None = None,
    comercializador_id: int | None = None,
    socios: list[SocioComercial] | None = None,
) -> Usuario:
    user = Usuario(
        email=email,
        hashed_password=get_password_hash("ValidPass#2026"),
        nombre_completo=nombre_completo or f"User {email.split('@')[0]}",
        rol_id=roles[rol_enum].id,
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


def _auth_headers(user: Usuario) -> dict[str, str]:
    token = create_access_token({"sub": user.email})
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
def api_client(db_session):
    def _override_get_db():
        yield db_session

    app.dependency_overrides[get_db] = _override_get_db
    try:
        yield TestClient(app)
    finally:
        app.dependency_overrides.clear()


def test_gerente_interno_manages_internal_and_external_except_admin(db_session, api_client):
    roles = _seed_roles(db_session)
    amuf = SocioComercial(razon_social="Mutual AMUF", cuit="30500000001", dia_corte=28)
    db_session.add(amuf)
    db_session.commit()

    admin = _create_user(db_session, roles, "adm@test.com", TipoRolEnum.ADMINISTRADOR)
    gerente = _create_user(db_session, roles, "ger@test.com", TipoRolEnum.GERENTE)
    oficial = _create_user(db_session, roles, "ofi@test.com", TipoRolEnum.OFICIAL_CREDITO)

    headers_ger = _auth_headers(gerente)

    # Roles visibles para Gerente interno: todos menos Administrador
    res_roles = api_client.get("/api/usuarios/roles", headers=headers_ger)
    assert res_roles.status_code == 200
    role_names = {r["nombre"] for r in res_roles.json()}
    assert TipoRolEnum.ADMINISTRADOR.value not in role_names
    assert TipoRolEnum.OFICIAL_CREDITO.value in role_names
    assert TipoRolEnum.COMERCIALIZADOR.value in role_names

    # Gerente puede listar usuarios
    res_list = api_client.get("/api/usuarios", headers=headers_ger)
    assert res_list.status_code == 200
    assert {u["email"] for u in res_list.json()} >= {admin.email, gerente.email, oficial.email}

    # Gerente puede crear usuario interno operativo (Oficial de Crédito)
    res_create_int = api_client.post(
        "/api/usuarios",
        headers=headers_ger,
        json={
            "email": "nuevo_oficial@test.com",
            "nombre_completo": "Nuevo Oficial",
            "password": "ValidPass#2026",
            "rol_id": roles[TipoRolEnum.OFICIAL_CREDITO].id,
        },
    )
    assert res_create_int.status_code == 201
    assert res_create_int.json()["es_externo"] is False

    # Gerente puede crear usuario externo
    res_create_ext = api_client.post(
        "/api/usuarios",
        headers=headers_ger,
        json={
            "email": "vend_ger@test.com",
            "nombre_completo": "Vendedor Creado Por Gerente",
            "password": "ValidPass#2026",
            "rol_id": roles[TipoRolEnum.COMERCIALIZADOR].id,
            "socio_ids": [amuf.id],
        },
    )
    assert res_create_ext.status_code == 201
    assert res_create_ext.json()["es_externo"] is True
    assert res_create_ext.json()["modo_alcance"] == "PROPIO"
    assert res_create_ext.json()["comercializador_id"] is not None

    # Gerente puede editar usuario interno
    res_upd_ofi = api_client.put(
        f"/api/usuarios/{oficial.id}",
        headers=headers_ger,
        json={"nombre_completo": "Oficial Editado"},
    )
    assert res_upd_ofi.status_code == 200
    assert res_upd_ofi.json()["nombre_completo"] == "Oficial Editado"

    # Gerente recibe 403 al intentar crear, modificar, cambiar password o ver auditoría de Administrador
    res_create_adm = api_client.post(
        "/api/usuarios",
        headers=headers_ger,
        json={
            "email": "hack_adm@test.com",
            "nombre_completo": "Hack Admin",
            "password": "ValidPass#2026",
            "rol_id": roles[TipoRolEnum.ADMINISTRADOR].id,
        },
    )
    assert res_create_adm.status_code == 403

    assert (
        api_client.put(
            f"/api/usuarios/{admin.id}",
            headers=headers_ger,
            json={"nombre_completo": "Hack"},
        ).status_code
        == 403
    )
    assert (
        api_client.put(
            f"/api/usuarios/{admin.id}/password",
            headers=headers_ger,
            json={"password": "NewValidPass#2026"},
        ).status_code
        == 403
    )
    assert api_client.get(f"/api/usuarios/{admin.id}/auditoria", headers=headers_ger).status_code == 403
    assert api_client.delete(f"/api/usuarios/{admin.id}", headers=headers_ger).status_code == 403

    # Gerente recibe 403 al intentar promover un usuario a Administrador
    assert (
        api_client.put(
            f"/api/usuarios/{oficial.id}",
            headers=headers_ger,
            json={"rol_id": roles[TipoRolEnum.ADMINISTRADOR].id},
        ).status_code
        == 403
    )


def test_gerente_externo_delegated_management_and_boundaries(db_session, api_client):
    roles = _seed_roles(db_session)
    amuf = SocioComercial(razon_social="Mutual AMUF", cuit="30500000002", dia_corte=28)
    otro_socio = SocioComercial(razon_social="Otro Socio", cuit="30500000003", dia_corte=28)
    db_session.add_all([amuf, otro_socio])
    db_session.commit()

    gext_sub = _create_user(
        db_session,
        roles,
        "gext_sub@test.com",
        TipoRolEnum.GERENTE_EXTERNO,
        modo_alcance=ModoAlcanceExternoEnum.SUBGRUPO,
        socios=[amuf],
    )
    gext_otro = _create_user(
        db_session,
        roles,
        "gext_otro@test.com",
        TipoRolEnum.GERENTE_EXTERNO,
        modo_alcance=ModoAlcanceExternoEnum.TODO_SOCIO,
        socios=[otro_socio],
    )
    vend_ajeno = _create_user(
        db_session,
        roles,
        "vend_ajeno@test.com",
        TipoRolEnum.COMERCIALIZADOR,
        supervisor_id=gext_otro.id,
        modo_alcance=ModoAlcanceExternoEnum.PROPIO,
        socios=[otro_socio],
    )

    h_gext = _auth_headers(gext_sub)

    # Roles visibles para Gerente Externo: solo Analista Externo y Comercializador
    res_roles = api_client.get("/api/usuarios/roles", headers=h_gext)
    assert res_roles.status_code == 200
    assert {r["nombre"] for r in res_roles.json()} == {
        TipoRolEnum.ANALISTA_EXTERNO.value,
        TipoRolEnum.COMERCIALIZADOR.value,
    }

    # Crea Analista Externo omitiendo supervisor_id -> asigna por defecto gext_sub.id
    res_an = api_client.post(
        "/api/usuarios",
        headers=h_gext,
        json={
            "email": "an_sub@test.com",
            "nombre_completo": "Analista Sub",
            "password": "ValidPass#2026",
            "rol_id": roles[TipoRolEnum.ANALISTA_EXTERNO].id,
            "socio_ids": [amuf.id],
            "modo_alcance": "SUBGRUPO",
        },
    )
    assert res_an.status_code == 201
    an_id = res_an.json()["id"]
    assert res_an.json()["supervisor_id"] == gext_sub.id

    # Crea Comercializador debajo del Analista recién creado
    res_vend = api_client.post(
        "/api/usuarios",
        headers=h_gext,
        json={
            "email": "vend_sub@test.com",
            "nombre_completo": "Vendedor Sub",
            "password": "ValidPass#2026",
            "rol_id": roles[TipoRolEnum.COMERCIALIZADOR].id,
            "supervisor_id": an_id,
            "socio_ids": [amuf.id],
        },
    )
    assert res_vend.status_code == 201
    vend_id = res_vend.json()["id"]

    # Lista solo su equipo gestionable
    res_list = api_client.get("/api/usuarios", headers=h_gext)
    assert res_list.status_code == 200
    assert {u["id"] for u in res_list.json()} == {an_id, vend_id}

    # No puede crear otro Gerente Externo ni rol interno -> 403
    assert (
        api_client.post(
            "/api/usuarios",
            headers=h_gext,
            json={
                "email": "otro_gext@test.com",
                "nombre_completo": "Otro Gext",
                "password": "ValidPass#2026",
                "rol_id": roles[TipoRolEnum.GERENTE_EXTERNO].id,
                "socio_ids": [amuf.id],
            },
        ).status_code
        == 403
    )
    assert (
        api_client.post(
            "/api/usuarios",
            headers=h_gext,
            json={
                "email": "ofi_hack@test.com",
                "nombre_completo": "Ofi Hack",
                "password": "ValidPass#2026",
                "rol_id": roles[TipoRolEnum.OFICIAL_CREDITO].id,
            },
        ).status_code
        == 403
    )

    # No puede asignar Socio ajeno -> 403
    assert (
        api_client.post(
            "/api/usuarios",
            headers=h_gext,
            json={
                "email": "vend_sociomal@test.com",
                "nombre_completo": "Vend Mal",
                "password": "ValidPass#2026",
                "rol_id": roles[TipoRolEnum.COMERCIALIZADOR].id,
                "socio_ids": [otro_socio.id],
            },
        ).status_code
        == 403
    )

    # Gerente Externo SUBGRUPO no puede asignar TODO_SOCIO -> 403
    assert (
        api_client.post(
            "/api/usuarios",
            headers=h_gext,
            json={
                "email": "an_esc@test.com",
                "nombre_completo": "Analista Esc",
                "password": "ValidPass#2026",
                "rol_id": roles[TipoRolEnum.ANALISTA_EXTERNO].id,
                "socio_ids": [amuf.id],
                "modo_alcance": "TODO_SOCIO",
            },
        ).status_code
        == 403
    )

    # No puede editar usuario de otra rama/socio ni a sí mismo -> 403
    assert (
        api_client.put(
            f"/api/usuarios/{vend_ajeno.id}",
            headers=h_gext,
            json={"nombre_completo": "Editado"},
        ).status_code
        == 403
    )
    assert (
        api_client.put(
            f"/api/usuarios/{gext_sub.id}",
            headers=h_gext,
            json={"nombre_completo": "AutoEdit"},
        ).status_code
        == 403
    )


def test_admin_hierarchy_shared_nm_comercializador_collision_cycles_and_organigrama(db_session, api_client):
    roles = _seed_roles(db_session)
    amuf = SocioComercial(razon_social="Mutual AMUF Org", cuit="30600000001", dia_corte=28)
    s2 = SocioComercial(razon_social="Socio Dos Org", cuit="30600000002", dia_corte=28)
    db_session.add_all([amuf, s2])
    db_session.commit()

    admin = _create_user(db_session, roles, "adm_org@test.com", TipoRolEnum.ADMINISTRADOR)
    h_adm = _auth_headers(admin)

    # Rechaza externo sin socio_ids o con socio inexistente
    assert (
        api_client.post(
            "/api/usuarios",
            headers=h_adm,
            json={
                "email": "nosocio@test.com",
                "nombre_completo": "Sin Socio",
                "password": "ValidPass#2026",
                "rol_id": roles[TipoRolEnum.COMERCIALIZADOR].id,
                "socio_ids": [],
            },
        ).status_code
        == 400
    )
    assert (
        api_client.post(
            "/api/usuarios",
            headers=h_adm,
            json={
                "email": "badsocio@test.com",
                "nombre_completo": "Mal Socio",
                "password": "ValidPass#2026",
                "rol_id": roles[TipoRolEnum.COMERCIALIZADOR].id,
                "socio_ids": [999999],
            },
        ).status_code
        == 400
    )

    # Cadena completa: Gerente Externo (TODO_SOCIO) -> Analista 1 & 2 (SUBGRUPO) -> Vend 1 & 2
    r_gext = api_client.post(
        "/api/usuarios",
        headers=h_adm,
        json={
            "email": "gext@org.com",
            "nombre_completo": "Gerente AMUF",
            "password": "ValidPass#2026",
            "rol_id": roles[TipoRolEnum.GERENTE_EXTERNO].id,
            "socio_ids": [amuf.id],
            "modo_alcance": "TODO_SOCIO",
        },
    )
    assert r_gext.status_code == 201
    gext_id = r_gext.json()["id"]

    r_an1 = api_client.post(
        "/api/usuarios",
        headers=h_adm,
        json={
            "email": "an1@org.com",
            "nombre_completo": "Analista Uno",
            "password": "ValidPass#2026",
            "rol_id": roles[TipoRolEnum.ANALISTA_EXTERNO].id,
            "supervisor_id": gext_id,
            "socio_ids": [amuf.id],
            "modo_alcance": "SUBGRUPO",
        },
    )
    assert r_an1.status_code == 201
    an1_id = r_an1.json()["id"]

    # Dos vendedores con el mismo nombre_completo -> auto-creación determinística sin error unique
    r_v1 = api_client.post(
        "/api/usuarios",
        headers=h_adm,
        json={
            "email": "v1@org.com",
            "nombre_completo": "Juan Perez",
            "password": "ValidPass#2026",
            "rol_id": roles[TipoRolEnum.COMERCIALIZADOR].id,
            "supervisor_id": an1_id,
            "socio_ids": [amuf.id],
        },
    )
    assert r_v1.status_code == 201
    v1_id = r_v1.json()["id"]

    r_v2 = api_client.post(
        "/api/usuarios",
        headers=h_adm,
        json={
            "email": "v2@org.com",
            "nombre_completo": "Juan Perez",
            "password": "ValidPass#2026",
            "rol_id": roles[TipoRolEnum.COMERCIALIZADOR].id,
            "supervisor_id": an1_id,
            "socio_ids": [amuf.id, s2.id],
        },
    )
    assert r_v2.status_code == 201
    v2_id = r_v2.json()["id"]
    assert r_v1.json()["comercializador_id"] != r_v2.json()["comercializador_id"]
    assert db_session.query(Comercializador).count() >= 4

    # Compartición N:M: Analista 2 comparte a Vend 1 aunque su supervisor sea Analista 1
    r_an2 = api_client.post(
        "/api/usuarios",
        headers=h_adm,
        json={
            "email": "an2@org.com",
            "nombre_completo": "Analista Dos",
            "password": "ValidPass#2026",
            "rol_id": roles[TipoRolEnum.ANALISTA_EXTERNO].id,
            "supervisor_id": gext_id,
            "socio_ids": [amuf.id],
            "modo_alcance": "SUBGRUPO",
            "comercializadores_asignados_ids": [v1_id],
        },
    )
    assert r_an2.status_code == 201
    assert [u["id"] for u in r_an2.json()["comercializadores_asignados"]] == [v1_id]

    # Rechazo de ciclo supervisor_id en PUT
    assert (
        api_client.put(
            f"/api/usuarios/{gext_id}",
            headers=h_adm,
            json={"supervisor_id": v1_id},
        ).status_code
        == 400
    )

    # Organigrama completo y filtrado por socio_id
    res_org = api_client.get(f"/api/usuarios/organigrama?socio_id={amuf.id}", headers=h_adm)
    assert res_org.status_code == 200
    org = res_org.json()
    assert len(org["roots"]) == 1
    assert org["roots"][0]["id"] == gext_id
    root_children = {h["id"]: h for h in org["roots"][0]["hijos"]}
    assert set(root_children.keys()) == {an1_id, r_an2.json()["id"]}
    assert {h["id"] for h in root_children[an1_id]["hijos"]} == {v1_id, v2_id}

    res_org_s2 = api_client.get(f"/api/usuarios/organigrama?socio_id={s2.id}", headers=h_adm)
    assert res_org_s2.status_code == 200
    assert [n["id"] for n in res_org_s2.json()["nodes"]] == [v2_id]

    # Organigrama desde Gerente Externo
    gext_user = db_session.query(Usuario).filter(Usuario.id == gext_id).first()
    res_org_gext = api_client.get("/api/usuarios/organigrama", headers=_auth_headers(gext_user))
    assert res_org_gext.status_code == 200
    assert res_org_gext.json()["roots"][0]["id"] == gext_id

    # Limpiar supervisor_id a null vía PUT (model_fields_set)
    res_clear_sup = api_client.put(
        f"/api/usuarios/{v2_id}",
        headers=h_adm,
        json={"supervisor_id": None},
    )
    assert res_clear_sup.status_code == 200
    assert res_clear_sup.json()["supervisor_id"] is None

    # DELETE rechazado (400) si tiene subordinados o créditos asociados
    assert api_client.delete(f"/api/usuarios/{gext_id}", headers=h_adm).status_code == 400

    cli = Cliente(
        cuil="20777777777",
        documento="77777777",
        apellido="Cli",
        nombre="Test",
        fecha_nacimiento=date(1990, 1, 1),
    )
    db_session.add(cli)
    db_session.flush()
    db_session.add(
        Credito(
            cliente_cuil=cli.cuil,
            socio_originador_id=amuf.id,
            creado_por_usuario_id=v2_id,
            capital=5000.0,
            tna_c_iva=0.5,
            plazo=6,
            fecha_emision=date(2026, 5, 1),
            estado=EstadoCredito.CARGANDO,
            dia_vencimiento=28,
        )
    )
    db_session.commit()
    assert api_client.delete(f"/api/usuarios/{v2_id}", headers=h_adm).status_code == 400


def test_organigrama_gerente_analista_comercializador_nesting_and_unassigned(db_session, api_client):
    roles = _seed_roles(db_session)
    socio = SocioComercial(razon_social="Socio Jerarquia", cuit="30611111111", dia_corte=28)
    db_session.add(socio)
    db_session.commit()

    admin = _create_user(db_session, roles, "adm_j@test.com", TipoRolEnum.ADMINISTRADOR)
    h_adm = _auth_headers(admin)

    gext = _create_user(
        db_session,
        roles,
        "gext_j@test.com",
        TipoRolEnum.GERENTE_EXTERNO,
        nombre_completo="Gerente Jerarquia",
        modo_alcance=ModoAlcanceExternoEnum.TODO_SOCIO,
        socios=[socio],
    )
    an1 = _create_user(
        db_session,
        roles,
        "an1_j@test.com",
        TipoRolEnum.ANALISTA_EXTERNO,
        nombre_completo="Analista Uno",
        supervisor_id=gext.id,
        modo_alcance=ModoAlcanceExternoEnum.SUBGRUPO,
        socios=[socio],
    )
    an2 = _create_user(
        db_session,
        roles,
        "an2_j@test.com",
        TipoRolEnum.ANALISTA_EXTERNO,
        nombre_completo="Analista Dos",
        supervisor_id=gext.id,
        modo_alcance=ModoAlcanceExternoEnum.SUBGRUPO,
        socios=[socio],
    )
    # Comercializador con supervisor_id apuntando al Gerente, pero asignado N:M al Analista 1
    v_assigned_to_an1 = _create_user(
        db_session,
        roles,
        "v_asig_j@test.com",
        TipoRolEnum.COMERCIALIZADOR,
        nombre_completo="Comercializador Asignado A1",
        supervisor_id=gext.id,
        modo_alcance=ModoAlcanceExternoEnum.PROPIO,
        socios=[socio],
    )
    # Comercializador sin analista asignado (permanece directo bajo Gerente)
    v_unassigned = _create_user(
        db_session,
        roles,
        "v_unasig_j@test.com",
        TipoRolEnum.COMERCIALIZADOR,
        nombre_completo="Comercializador Directo Gerente",
        supervisor_id=gext.id,
        modo_alcance=ModoAlcanceExternoEnum.PROPIO,
        socios=[socio],
    )
    an1.comercializadores_asignados = [v_assigned_to_an1]
    db_session.commit()

    res = api_client.get(f"/api/usuarios/organigrama?socio_id={socio.id}", headers=h_adm)
    assert res.status_code == 200
    org = res.json()

    # nodes permanece plano (hijos == []) con exactamente 1 entrada por usuario único
    assert len(org["nodes"]) == 5
    assert len({n["id"] for n in org["nodes"]}) == 5
    assert all(n["hijos"] == [] for n in org["nodes"])

    assert len(org["roots"]) == 1
    root_gerente = org["roots"][0]
    assert root_gerente["id"] == gext.id

    # Bajo Gerente solo quedan Analistas + Comercializador sin analista asignado
    gerente_children = {h["id"]: h for h in root_gerente["hijos"]}
    assert set(gerente_children.keys()) == {an1.id, an2.id, v_unassigned.id}
    assert v_assigned_to_an1.id not in gerente_children

    # Comercializador asignado a Analista 1 queda anidado bajo Analista 1 aunque supervisor_id == gext.id
    an1_children = {h["id"]: h for h in gerente_children[an1.id]["hijos"]}
    assert set(an1_children.keys()) == {v_assigned_to_an1.id}
    assert an1_children[v_assigned_to_an1.id]["es_compartido"] is False
    assert an1_children[v_assigned_to_an1.id]["analistas_compartidos"] == []
    assert gerente_children[an2.id]["hijos"] == []


def test_organigrama_shared_comercializador_under_multiple_analysts_and_socio_filter(db_session, api_client):
    roles = _seed_roles(db_session)
    socio_a = SocioComercial(razon_social="Socio A Org", cuit="30622222221", dia_corte=28)
    socio_b = SocioComercial(razon_social="Socio B Org", cuit="30622222222", dia_corte=28)
    db_session.add_all([socio_a, socio_b])
    db_session.commit()

    admin = _create_user(db_session, roles, "adm_sh@test.com", TipoRolEnum.ADMINISTRADOR)
    h_adm = _auth_headers(admin)

    gext = _create_user(
        db_session,
        roles,
        "gext_sh@test.com",
        TipoRolEnum.GERENTE_EXTERNO,
        nombre_completo="Gerente Compartido",
        modo_alcance=ModoAlcanceExternoEnum.TODO_SOCIO,
        socios=[socio_a, socio_b],
    )
    an1 = _create_user(
        db_session,
        roles,
        "an1_sh@test.com",
        TipoRolEnum.ANALISTA_EXTERNO,
        nombre_completo="Analista Alpha",
        supervisor_id=gext.id,
        modo_alcance=ModoAlcanceExternoEnum.SUBGRUPO,
        socios=[socio_a, socio_b],
    )
    an2 = _create_user(
        db_session,
        roles,
        "an2_sh@test.com",
        TipoRolEnum.ANALISTA_EXTERNO,
        nombre_completo="Analista Beta",
        supervisor_id=gext.id,
        modo_alcance=ModoAlcanceExternoEnum.SUBGRUPO,
        socios=[socio_a],
    )
    v_excl = _create_user(
        db_session,
        roles,
        "v_excl_sh@test.com",
        TipoRolEnum.COMERCIALIZADOR,
        nombre_completo="Comercializador Exclusivo",
        supervisor_id=an1.id,
        modo_alcance=ModoAlcanceExternoEnum.PROPIO,
        socios=[socio_a],
    )
    # Compartido por an1 y an2 aunque su supervisor_id apunte al Gerente
    v_shared = _create_user(
        db_session,
        roles,
        "v_shared_sh@test.com",
        TipoRolEnum.COMERCIALIZADOR,
        nombre_completo="Comercializador Compartido",
        supervisor_id=gext.id,
        modo_alcance=ModoAlcanceExternoEnum.PROPIO,
        socios=[socio_a, socio_b],
    )
    v_unassigned = _create_user(
        db_session,
        roles,
        "v_unasig_sh@test.com",
        TipoRolEnum.COMERCIALIZADOR,
        nombre_completo="Comercializador Sin Analista",
        supervisor_id=gext.id,
        modo_alcance=ModoAlcanceExternoEnum.PROPIO,
        socios=[socio_a, socio_b],
    )

    an1.comercializadores_asignados = [v_shared]
    an2.comercializadores_asignados = [v_shared]
    db_session.commit()

    # Vista completa (ambos analistas visibles)
    res_all = api_client.get("/api/usuarios/organigrama", headers=h_adm)
    assert res_all.status_code == 200
    org_all = res_all.json()

    assert len(org_all["nodes"]) == 6
    assert len({n["id"] for n in org_all["nodes"]}) == 6
    assert all(n["hijos"] == [] for n in org_all["nodes"])

    nodes_by_id = {n["id"]: n for n in org_all["nodes"]}
    assert nodes_by_id[v_shared.id]["es_compartido"] is True
    assert [a["id"] for a in nodes_by_id[v_shared.id]["analistas_compartidos"]] == sorted([an1.id, an2.id])
    assert nodes_by_id[v_excl.id]["es_compartido"] is False
    assert nodes_by_id[v_unassigned.id]["es_compartido"] is False

    gerente_root = org_all["roots"][0]
    gerente_children = {h["id"]: h for h in gerente_root["hijos"]}
    assert set(gerente_children.keys()) == {an1.id, an2.id, v_unassigned.id}

    an1_children = {h["id"]: h for h in gerente_children[an1.id]["hijos"]}
    an2_children = {h["id"]: h for h in gerente_children[an2.id]["hijos"]}
    assert set(an1_children.keys()) == {v_excl.id, v_shared.id}
    assert set(an2_children.keys()) == {v_shared.id}

    assert an1_children[v_excl.id]["es_compartido"] is False
    assert an1_children[v_shared.id]["es_compartido"] is True
    assert an2_children[v_shared.id]["es_compartido"] is True
    assert [a["id"] for a in an1_children[v_shared.id]["analistas_compartidos"]] == sorted([an1.id, an2.id])
    assert [a["id"] for a in an2_children[v_shared.id]["analistas_compartidos"]] == sorted([an1.id, an2.id])

    # Filtrado por socio_b: an2 y v_excl quedan fuera -> v_shared ya NO es compartido en esta vista
    res_b = api_client.get(f"/api/usuarios/organigrama?socio_id={socio_b.id}", headers=h_adm)
    assert res_b.status_code == 200
    org_b = res_b.json()

    assert {n["id"] for n in org_b["nodes"]} == {gext.id, an1.id, v_shared.id, v_unassigned.id}
    assert all(n["hijos"] == [] for n in org_b["nodes"])
    nodes_b = {n["id"]: n for n in org_b["nodes"]}
    assert nodes_b[v_shared.id]["es_compartido"] is False
    assert nodes_b[v_shared.id]["analistas_compartidos"] == []

    root_b = org_b["roots"][0]
    children_b = {h["id"]: h for h in root_b["hijos"]}
    assert set(children_b.keys()) == {an1.id, v_unassigned.id}
    an1_b_children = {h["id"]: h for h in children_b[an1.id]["hijos"]}
    assert set(an1_b_children.keys()) == {v_shared.id}
    assert an1_b_children[v_shared.id]["es_compartido"] is False
    assert an1_b_children[v_shared.id]["analistas_compartidos"] == []


def test_organigrama_unassigned_comercializador_without_gerente_stays_at_root(db_session, api_client):
    roles = _seed_roles(db_session)
    socio = SocioComercial(razon_social="Socio Raiz Solo", cuit="30633333331", dia_corte=28)
    db_session.add(socio)
    db_session.commit()

    admin = _create_user(db_session, roles, "adm_root@test.com", TipoRolEnum.ADMINISTRADOR)
    v_root = _create_user(
        db_session,
        roles,
        "v_root@test.com",
        TipoRolEnum.COMERCIALIZADOR,
        nombre_completo="Comercializador Independiente",
        supervisor_id=None,
        modo_alcance=ModoAlcanceExternoEnum.PROPIO,
        socios=[socio],
    )

    res = api_client.get(f"/api/usuarios/organigrama?socio_id={socio.id}", headers=_auth_headers(admin))
    assert res.status_code == 200
    org = res.json()

    assert len(org["nodes"]) == 1
    assert org["nodes"][0]["id"] == v_root.id
    assert org["nodes"][0]["hijos"] == []
    assert len(org["roots"]) == 1
    assert org["roots"][0]["id"] == v_root.id
    assert org["roots"][0]["es_compartido"] is False


def test_organigrama_socio_filter_excludes_out_of_scope_comercializadores_asignados(db_session, api_client):
    roles = _seed_roles(db_session)
    socio_a = SocioComercial(razon_social="Socio Filtro A", cuit="30644444441", dia_corte=28)
    socio_b = SocioComercial(razon_social="Socio Filtro B", cuit="30644444442", dia_corte=28)
    db_session.add_all([socio_a, socio_b])
    db_session.commit()

    admin = _create_user(db_session, roles, "adm_flt@test.com", TipoRolEnum.ADMINISTRADOR)
    gext = _create_user(
        db_session,
        roles,
        "gext_flt@test.com",
        TipoRolEnum.GERENTE_EXTERNO,
        nombre_completo="Gerente Filtro",
        modo_alcance=ModoAlcanceExternoEnum.TODO_SOCIO,
        socios=[socio_a, socio_b],
    )
    an1 = _create_user(
        db_session,
        roles,
        "an1_flt@test.com",
        TipoRolEnum.ANALISTA_EXTERNO,
        nombre_completo="Analista Filtro",
        supervisor_id=gext.id,
        modo_alcance=ModoAlcanceExternoEnum.SUBGRUPO,
        socios=[socio_a, socio_b],
    )
    v_a = _create_user(
        db_session,
        roles,
        "va_flt@test.com",
        TipoRolEnum.COMERCIALIZADOR,
        nombre_completo="Vend Solo A",
        supervisor_id=an1.id,
        modo_alcance=ModoAlcanceExternoEnum.PROPIO,
        socios=[socio_a],
    )
    v_b = _create_user(
        db_session,
        roles,
        "vb_flt@test.com",
        TipoRolEnum.COMERCIALIZADOR,
        nombre_completo="Vend Solo B",
        supervisor_id=an1.id,
        modo_alcance=ModoAlcanceExternoEnum.PROPIO,
        socios=[socio_b],
    )
    an1.comercializadores_asignados = [v_a, v_b]
    db_session.commit()

    res = api_client.get(f"/api/usuarios/organigrama?socio_id={socio_b.id}", headers=_auth_headers(admin))
    assert res.status_code == 200
    org = res.json()

    nodes_by_id = {n["id"]: n for n in org["nodes"]}
    assert set(nodes_by_id.keys()) == {gext.id, an1.id, v_b.id}
    assert [c["id"] for c in nodes_by_id[an1.id]["comercializadores_asignados"]] == [v_b.id]

    assert len(org["roots"]) == 1
    an1_in_tree = org["roots"][0]["hijos"][0]
    assert an1_in_tree["id"] == an1.id
    assert [c["id"] for c in an1_in_tree["comercializadores_asignados"]] == [v_b.id]
    assert [h["id"] for h in an1_in_tree["hijos"]] == [v_b.id]


def test_organigrama_self_supervised_gerente_keeps_subordinates_attached(db_session, api_client):
    roles = _seed_roles(db_session)
    socio = SocioComercial(razon_social="Socio Self Sup", cuit="30655555551", dia_corte=28)
    db_session.add(socio)
    db_session.commit()

    admin = _create_user(db_session, roles, "adm_self@test.com", TipoRolEnum.ADMINISTRADOR)
    gext = _create_user(
        db_session,
        roles,
        "gext_self@test.com",
        TipoRolEnum.GERENTE_EXTERNO,
        nombre_completo="Gerente AutoSup",
        modo_alcance=ModoAlcanceExternoEnum.TODO_SOCIO,
        socios=[socio],
    )
    # Simula registro heredado con self-supervision en Gerente Externo
    gext.supervisor_id = gext.id
    db_session.commit()

    an1 = _create_user(
        db_session,
        roles,
        "an1_self@test.com",
        TipoRolEnum.ANALISTA_EXTERNO,
        nombre_completo="Analista Sub",
        supervisor_id=gext.id,
        modo_alcance=ModoAlcanceExternoEnum.SUBGRUPO,
        socios=[socio],
    )
    v1 = _create_user(
        db_session,
        roles,
        "v1_self@test.com",
        TipoRolEnum.COMERCIALIZADOR,
        nombre_completo="Comerc Sub",
        supervisor_id=an1.id,
        modo_alcance=ModoAlcanceExternoEnum.PROPIO,
        socios=[socio],
    )

    res = api_client.get(f"/api/usuarios/organigrama?socio_id={socio.id}", headers=_auth_headers(admin))
    assert res.status_code == 200
    org = res.json()

    assert [r["id"] for r in org["roots"]] == [gext.id]
    assert [h["id"] for h in org["roots"][0]["hijos"]] == [an1.id]
    assert [h["id"] for h in org["roots"][0]["hijos"][0]["hijos"]] == [v1.id]


def test_admin_and_gerente_manage_socio_accounts(db_session, api_client):
    roles = _seed_roles(db_session)
    admin = _create_user(db_session, roles, "adm_socio@test.com", TipoRolEnum.ADMINISTRADOR)
    gerente = _create_user(db_session, roles, "ger_socio@test.com", TipoRolEnum.GERENTE)

    h_adm = _auth_headers(admin)
    h_ger = _auth_headers(gerente)

    # Ambos ven Socio / Directorio en /api/usuarios/roles
    for headers in (h_adm, h_ger):
        res_roles = api_client.get("/api/usuarios/roles", headers=headers)
        assert res_roles.status_code == 200
        assert TipoRolEnum.SOCIO.value in {r["nombre"] for r in res_roles.json()}

    # Gerente interno crea, edita, blanquea clave y desactiva/elimina cuenta Socio / Directorio
    res_create_ger = api_client.post(
        "/api/usuarios",
        headers=h_ger,
        json={
            "email": "socio_por_ger@test.com",
            "nombre_completo": "Socio Por Gerente",
            "password": "ValidPass#2026",
            "rol_id": roles[TipoRolEnum.SOCIO].id,
        },
    )
    assert res_create_ger.status_code == 201
    socio_g_id = res_create_ger.json()["id"]
    assert res_create_ger.json()["es_externo"] is False
    assert res_create_ger.json()["rol"]["nombre"] == TipoRolEnum.SOCIO.value

    res_upd = api_client.put(
        f"/api/usuarios/{socio_g_id}",
        headers=h_ger,
        json={"nombre_completo": "Socio Editado Ger", "is_active": False},
    )
    assert res_upd.status_code == 200
    assert res_upd.json()["nombre_completo"] == "Socio Editado Ger"
    assert res_upd.json()["is_active"] is False

    res_pwd = api_client.put(
        f"/api/usuarios/{socio_g_id}/password",
        headers=h_ger,
        json={"password": "NewValidPass#2026"},
    )
    assert res_pwd.status_code == 200

    res_del = api_client.delete(f"/api/usuarios/{socio_g_id}", headers=h_ger)
    assert res_del.status_code == 204

    # Administrador crea, edita, blanquea clave y elimina cuenta Socio / Directorio
    res_create_adm = api_client.post(
        "/api/usuarios",
        headers=h_adm,
        json={
            "email": "socio_por_adm@test.com",
            "nombre_completo": "Socio Por Admin",
            "password": "ValidPass#2026",
            "rol_id": roles[TipoRolEnum.SOCIO].id,
        },
    )
    assert res_create_adm.status_code == 201
    socio_a_id = res_create_adm.json()["id"]
    assert res_create_adm.json()["es_externo"] is False

    assert (
        api_client.put(
            f"/api/usuarios/{socio_a_id}",
            headers=h_adm,
            json={"nombre_completo": "Socio Editado Adm"},
        ).status_code
        == 200
    )
    assert (
        api_client.put(
            f"/api/usuarios/{socio_a_id}/password",
            headers=h_adm,
            json={"password": "AnotherValidPass#2026"},
        ).status_code
        == 200
    )
    assert api_client.delete(f"/api/usuarios/{socio_a_id}", headers=h_adm).status_code == 204


def test_socio_directorio_users_read_only_and_personal_password(db_session, api_client):
    from src.database.models.auth import RegistroAuditoria

    roles = _seed_roles(db_session)
    amuf = SocioComercial(razon_social="Socio Org Lectura", cuit="30677777771", dia_corte=28)
    db_session.add(amuf)
    db_session.commit()

    admin = _create_user(db_session, roles, "adm_read@test.com", TipoRolEnum.ADMINISTRADOR, nombre_completo="Admin Audited")
    socio_user = _create_user(db_session, roles, "socio_ro@test.com", TipoRolEnum.SOCIO, nombre_completo="Socio Lectura")
    auditor = _create_user(db_session, roles, "aud_ro@test.com", TipoRolEnum.AUDITOR, nombre_completo="Auditor Limits")
    gext = _create_user(
        db_session,
        roles,
        "gext_ro@test.com",
        TipoRolEnum.GERENTE_EXTERNO,
        nombre_completo="Gerente Org",
        modo_alcance=ModoAlcanceExternoEnum.TODO_SOCIO,
        socios=[amuf],
    )

    # Registrar un log de auditoría sobre el Administrador para verificar visibilidad
    db_session.add(
        RegistroAuditoria(
            usuario_id=admin.id,
            accion="Actualizar Configuración",
            endpoint="/api/v1/system/arca/config",
            metodo="PUT",
            direccion_ip="127.0.0.1",
            estado="Éxito",
        )
    )
    db_session.commit()

    h_socio = _auth_headers(socio_user)
    h_aud = _auth_headers(auditor)

    # SOCIO lee listado completo, roles, organigrama y auditoría incluso de Administrador
    res_list = api_client.get("/api/usuarios", headers=h_socio)
    assert res_list.status_code == 200
    assert {u["email"] for u in res_list.json()} >= {admin.email, socio_user.email, auditor.email, gext.email}

    res_roles = api_client.get("/api/usuarios/roles", headers=h_socio)
    assert res_roles.status_code == 200
    assert TipoRolEnum.ADMINISTRADOR.value in {r["nombre"] for r in res_roles.json()}

    res_org = api_client.get("/api/usuarios/organigrama", headers=h_socio)
    assert res_org.status_code == 200
    assert [r["id"] for r in res_org.json()["roots"]] == [gext.id]

    res_aud_adm = api_client.get(f"/api/usuarios/{admin.id}/auditoria", headers=h_socio)
    assert res_aud_adm.status_code == 200
    assert any(log["accion"] == "Actualizar Configuración" for log in res_aud_adm.json())

    # Auditor conserva bloqueo 403 en /api/usuarios*
    assert api_client.get("/api/usuarios", headers=h_aud).status_code == 403
    assert api_client.get("/api/usuarios/organigrama", headers=h_aud).status_code == 403
    assert api_client.get(f"/api/usuarios/{admin.id}/auditoria", headers=h_aud).status_code == 403

    # SOCIO recibe 403 en toda escritura sobre /api/usuarios
    assert (
        api_client.post(
            "/api/usuarios",
            headers=h_socio,
            json={
                "email": "no_create@test.com",
                "nombre_completo": "No",
                "password": "ValidPass#2026",
                "rol_id": roles[TipoRolEnum.OFICIAL_CREDITO].id,
            },
        ).status_code
        == 403
    )
    assert (
        api_client.put(
            f"/api/usuarios/{gext.id}",
            headers=h_socio,
            json={"nombre_completo": "Hack"},
        ).status_code
        == 403
    )
    assert (
        api_client.put(
            f"/api/usuarios/{gext.id}/password",
            headers=h_socio,
            json={"password": "NewValidPass#2026"},
        ).status_code
        == 403
    )
    assert api_client.delete(f"/api/usuarios/{gext.id}", headers=h_socio).status_code == 403

    # SOCIO puede cambiar su propia contraseña y queda auditado en RegistroAuditoria
    res_me_pwd = api_client.put(
        "/api/usuarios/me/password",
        headers=h_socio,
        json={"current_password": "ValidPass#2026", "new_password": "MyNewPass#2026"},
    )
    assert res_me_pwd.status_code == 200

    audit_pwd = (
        db_session.query(RegistroAuditoria)
        .filter(
            RegistroAuditoria.usuario_id == socio_user.id,
            RegistroAuditoria.accion == "Cambio Contraseña Personal",
        )
        .first()
    )
    assert audit_pwd is not None
