from datetime import date, timedelta
from io import BytesIO
from pypdf import PdfWriter
import pytest
from fastapi.testclient import TestClient

from src.api.dependencies.auth import create_access_token, get_password_hash
from src.api.main import app
from src.api.routes import creditos as creditos_routes
from src.api.routes import system as system_routes
from src.database.connection import get_db
from src.database.models import (
    Cliente,
    Comercializador,
    Credito,
    Cuota,
    Empleador,
    EstadoClienteEnum,
    EstadoComisionEnum,
    EstadoCredito,
    HistorialEstadoCredito,
    ModoAlcanceExternoEnum,
    Nacionalidad,
    PoliticaCrediticia,
    Provincia,
    Rol,
    SocioComercial,
    TasaYComision,
    TipoCredito,
    TipoRolEnum,
    Transferencia,
    Usuario,
)
from src.database.models.creditos.papeleria import DocumentoPapeleria, DocumentoVariable
from src.database.models.creditos.uif import RiesgoCliente
from src.logic.creditos.status_updater import actualizar_estados
from src.reports import balances as balances_mod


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
    asignados: list[Usuario] | None = None,
) -> Usuario:
    user = Usuario(
        email=email,
        hashed_password=get_password_hash("ValidPass#2026"),
        nombre_completo=nombre_completo or email.split("@")[0],
        rol_id=roles[rol_enum].id,
        is_active=True,
        supervisor_id=supervisor_id,
        modo_alcance=modo_alcance,
        comercializador_id=comercializador_id,
    )
    if socios:
        user.socios_asignados = list(socios)
    if asignados:
        user.comercializadores_asignados = list(asignados)
    db_session.add(user)
    db_session.commit()
    db_session.refresh(user)
    return user


def _auth_headers(user: Usuario) -> dict[str, str]:
    token = create_access_token({"sub": user.email})
    return {"Authorization": f"Bearer {token}"}


def _make_pdf_bytes() -> bytes:
    writer = PdfWriter()
    writer.add_blank_page(width=200, height=200)
    buf = BytesIO()
    writer.write(buf)
    buf.seek(0)
    return buf.read()


@pytest.fixture
def e2e_env(db_session, tmp_path, monkeypatch):
    uploads_root = tmp_path / "uploads"
    legajos_dir = uploads_root / "legajos"
    legajos_dir.mkdir(parents=True, exist_ok=True)
    monkeypatch.setattr(creditos_routes, "UPLOAD_DIR", str(legajos_dir))
    monkeypatch.setattr(system_routes, "UPLOADS_BASE_DIR", uploads_root.resolve())

    monkeypatch.setattr(
        "src.services.repet.screen_person",
        lambda db, full_name, cuil_cliente=None, user_id=None: {"status": "CLEAR"},
    )
    monkeypatch.setattr(
        "src.services.bcra.consultar_cuit_api",
        lambda cuil: {"Error": False, "Estado": "OK", "periodos": []},
    )
    monkeypatch.setattr(
        "src.logic.uif.riesgo_cliente.consultar_cuit_api",
        lambda cuil: {"Error": False, "Estado": "OK", "periodos": []},
    )

    roles = _seed_roles(db_session)

    prov = Provincia(id=1, nombre="Buenos Aires")
    nac = Nacionalidad(id=1, nombre="Argentina", lista_gafi="Lista Blanca")
    db_session.add_all([prov, nac])
    db_session.flush()

    s1 = SocioComercial(
        razon_social="Mutual AMUF",
        cuit="30500000101",
        dia_corte=28,
        capital_neto_maximo=150000.0,
    )
    s2 = SocioComercial(
        razon_social="Otro Socio SA",
        cuit="30500000102",
        dia_corte=25,
        capital_neto_maximo=200000.0,
    )
    db_session.add_all([s1, s2])
    db_session.flush()

    emp_s1 = Empleador(razon_social="Empleador AMUF", socio_comercial_id=s1.id, es_pasivo=False)
    emp_s2 = Empleador(razon_social="Empleador Otro", socio_comercial_id=s2.id, es_pasivo=False)
    db_session.add_all([emp_s1, emp_s2])
    db_session.flush()

    tasa_s1 = TasaYComision(
        fecha=date.today(),
        socio_originador_id=s1.id,
        socio_intermediario_id=s1.id,
        tna_c_iva=0.60,
        plazo=6,
        gracia=2,
        estado=EstadoComisionEnum.ACTIVA,
    )
    tasa_s2 = TasaYComision(
        fecha=date.today(),
        socio_originador_id=s2.id,
        socio_intermediario_id=s2.id,
        tna_c_iva=0.65,
        plazo=6,
        gracia=2,
        estado=EstadoComisionEnum.ACTIVA,
    )
    db_session.add_all([tasa_s1, tasa_s2])
    db_session.flush()

    com_a_row = Comercializador(nombre="Comercializador A")
    com_b_row = Comercializador(nombre="Comercializador B")
    com_c_row = Comercializador(nombre="Comercializador C")
    db_session.add_all([com_a_row, com_b_row, com_c_row])
    db_session.flush()

    for socio_id in (None, s1.id, s2.id):
        db_session.add(
            PoliticaCrediticia(
                fecha=date.today(),
                socio_originador_id=socio_id,
                edad_minima_hombre=18,
                edad_maxima_hombre=80,
                edad_minima_mujer=18,
                edad_maxima_mujer=80,
                edad_maxima_jubilado=85,
                antiguedad_empleado=0,
            )
        )
    db_session.commit()

    admin = _create_user(db_session, roles, "admin@e2e.com", TipoRolEnum.ADMINISTRADOR)
    gerente_int = _create_user(db_session, roles, "gerente@e2e.com", TipoRolEnum.GERENTE)
    oficial = _create_user(db_session, roles, "oficial@e2e.com", TipoRolEnum.OFICIAL_CREDITO)

    gerente_ext_amuf = _create_user(
        db_session,
        roles,
        "gerente_amuf@ext.com",
        TipoRolEnum.GERENTE_EXTERNO,
        nombre_completo="Gerente Externo AMUF",
        socios=[s1],
        modo_alcance=ModoAlcanceExternoEnum.TODO_SOCIO,
    )
    analista_1 = _create_user(
        db_session,
        roles,
        "analista1@ext.com",
        TipoRolEnum.ANALISTA_EXTERNO,
        nombre_completo="Analista 1",
        supervisor_id=gerente_ext_amuf.id,
        socios=[s1],
        modo_alcance=ModoAlcanceExternoEnum.SUBGRUPO,
    )
    analista_2 = _create_user(
        db_session,
        roles,
        "analista2@ext.com",
        TipoRolEnum.ANALISTA_EXTERNO,
        nombre_completo="Analista 2",
        supervisor_id=gerente_ext_amuf.id,
        socios=[s1],
        modo_alcance=ModoAlcanceExternoEnum.SUBGRUPO,
    )
    comerc_a = _create_user(
        db_session,
        roles,
        "comerc_a@ext.com",
        TipoRolEnum.COMERCIALIZADOR,
        nombre_completo="Comercializador A",
        supervisor_id=analista_1.id,
        comercializador_id=com_a_row.id,
        socios=[s1],
        modo_alcance=ModoAlcanceExternoEnum.PROPIO,
    )
    comerc_b = _create_user(
        db_session,
        roles,
        "comerc_b@ext.com",
        TipoRolEnum.COMERCIALIZADOR,
        nombre_completo="Comercializador B",
        supervisor_id=analista_2.id,
        comercializador_id=com_b_row.id,
        socios=[s1],
        modo_alcance=ModoAlcanceExternoEnum.PROPIO,
    )
    # Compartición N:M: Analista 1 también tiene asignado a Comercializador B
    analista_1.comercializadores_asignados.append(comerc_b)
    db_session.commit()

    comerc_c = _create_user(
        db_session,
        roles,
        "comerc_c@ext.com",
        TipoRolEnum.COMERCIALIZADOR,
        nombre_completo="Comercializador C",
        comercializador_id=com_c_row.id,
        socios=[s2],
        modo_alcance=ModoAlcanceExternoEnum.PROPIO,
    )

    cuil_1 = Cliente(
        cuil="20301111111",
        documento="30111111",
        apellido="Uno",
        nombre="Cliente",
        fecha_nacimiento=date(1990, 1, 10),
        fecha_ingreso=date(2019, 1, 1),
        id_provincia=prov.id,
        id_nacionalidad=nac.id,
        empleador_id=emp_s1.id,
        remuneracion=250000.0,
        estado=EstadoClienteEnum.ACTIVO,
    )
    cuil_2 = Cliente(
        cuil="27352222222",
        documento="35222222",
        apellido="Dos",
        nombre="Cliente",
        fecha_nacimiento=date(1992, 3, 15),
        fecha_ingreso=date(2020, 5, 1),
        id_provincia=prov.id,
        id_nacionalidad=nac.id,
        empleador_id=emp_s1.id,
        remuneracion=280000.0,
        estado=EstadoClienteEnum.ACTIVO,
    )
    cuil_hist = Cliente(
        cuil="20403333333",
        documento="40333333",
        apellido="Historico",
        nombre="Cliente",
        fecha_nacimiento=date(1988, 7, 20),
        fecha_ingreso=date(2018, 3, 1),
        id_provincia=prov.id,
        id_nacionalidad=nac.id,
        empleador_id=emp_s2.id,
        remuneracion=320000.0,
        estado=EstadoClienteEnum.ACTIVO,
    )
    db_session.add_all([cuil_1, cuil_2, cuil_hist])
    db_session.commit()

    def _override_get_db():
        yield db_session

    app.dependency_overrides[get_db] = _override_get_db
    client = TestClient(app)
    try:
        yield {
            "db": db_session,
            "client": client,
            "tmp_path": tmp_path,
            "roles": roles,
            "s1": s1,
            "s2": s2,
            "tasa_s1": tasa_s1,
            "tasa_s2": tasa_s2,
            "admin": admin,
            "gerente_int": gerente_int,
            "oficial": oficial,
            "gerente_ext_amuf": gerente_ext_amuf,
            "analista_1": analista_1,
            "analista_2": analista_2,
            "comerc_a": comerc_a,
            "comerc_b": comerc_b,
            "comerc_c": comerc_c,
            "cuil_1": cuil_1,
            "cuil_2": cuil_2,
            "cuil_hist": cuil_hist,
        }
    finally:
        app.dependency_overrides.clear()


def _originate_credit(
    client: TestClient,
    headers: dict[str, str],
    cuil: str,
    socio_id: int,
    comision_id: int,
    capital: float = 40000.0,
    fecha_emision: date | None = None,
) -> dict:
    payload = {
        "cliente_cuil": cuil,
        "capital": capital,
        "tna_c_iva": 0.60,
        "plazo": 6,
        "socio_originador_id": socio_id,
        "comision_id": comision_id,
        "fecha_emision": (fecha_emision or date.today()).isoformat(),
        "dia_vencimiento": 28,
        "tipo_credito": TipoCredito.FRANCES.value,
        "transferencias": [
            {
                "cbu": "0110599520000001234567",
                "monto": capital,
                "cuit": cuil,
                "razon_social": "Cliente Titular",
            }
        ],
    }
    res = client.post("/api/v1/creditos/originacion", json=payload, headers=headers)
    assert res.status_code == 200, res.text
    return res.json()


def _upload_doc(
    client: TestClient,
    headers: dict[str, str],
    credito_id: int,
    filename: str = "legajo.pdf",
    es_legajo_firmado: bool = False,
    transferencia_id: int | None = None,
):
    data = {"es_legajo_firmado": "true" if es_legajo_firmado else "false"}
    if transferencia_id is not None:
        data["transferencia_id"] = str(transferencia_id)
    return client.post(
        f"/api/v1/creditos/{credito_id}/documentos",
        files={"file": (filename, _make_pdf_bytes(), "application/pdf")},
        data=data,
        headers=headers,
    )


# =============================================================================
# Escenario A: Aislamiento Horizontal entre Comercializadores (mismo Socio AMUF)
# =============================================================================


def test_escenario_a_horizontal_isolation_between_comercializadores(e2e_env, monkeypatch, tmp_path):
    client = e2e_env["client"]
    s1, s2 = e2e_env["s1"], e2e_env["s2"]
    tasa_s1, tasa_s2 = e2e_env["tasa_s1"], e2e_env["tasa_s2"]
    cuil_1, cuil_2, cuil_hist = e2e_env["cuil_1"], e2e_env["cuil_2"], e2e_env["cuil_hist"]

    h_com_a = _auth_headers(e2e_env["comerc_a"])
    h_com_b = _auth_headers(e2e_env["comerc_b"])
    h_ofi = _auth_headers(e2e_env["oficial"])

    c_a_id = _originate_credit(client, h_com_a, cuil_1.cuil, s1.id, tasa_s1.id, capital=30000.0)["credito_id"]
    c_b_id = _originate_credit(client, h_com_b, cuil_2.cuil, s1.id, tasa_s1.id, capital=35000.0)["credito_id"]
    res_doc_b = _upload_doc(client, h_com_b, c_b_id, filename="b_doc.pdf")
    assert res_doc_b.status_code == 200
    doc_b_id = res_doc_b.json()["id"]

    # Equipo interno origina históricos en S1 (incluyendo uno previo para cuil_1) y S2
    c_hist_1_cuil1 = _originate_credit(client, h_ofi, cuil_1.cuil, s1.id, tasa_s1.id, capital=20000.0)["credito_id"]
    _originate_credit(client, h_ofi, cuil_hist.cuil, s2.id, tasa_s2.id, capital=45000.0)

    # 1. GET /api/v1/creditos para Comercializador A solo devuelve C_A
    ids_visibles_a = [item["ID"] for item in client.get("/api/v1/creditos", headers=h_com_a).json()["items"]]
    assert ids_visibles_a == [c_a_id]

    # 2. Endpoints de C_B y descarga directa IDOR -> 403 Forbidden
    for path in (
        f"/api/v1/creditos/{c_b_id}/documentos",
        f"/api/v1/creditos/{c_b_id}/cuotas",
        f"/api/v1/creditos/{c_b_id}/transferencias",
        f"/api/v1/creditos/{c_b_id}/historial-estados",
        f"/api/v1/creditos/{c_b_id}/documentos/{doc_b_id}/download",
        f"/api/v1/creditos/{c_b_id}/documentos/merged/download",
        f"/api/v1/uploads/legajos/{c_b_id}_b_doc.pdf",
        f"/api/v1/system/uploads/legajos/{c_b_id}_b_doc.pdf",
    ):
        res_idor = client.get(path, headers=h_com_a)
        assert res_idor.status_code == 403, f"Expected 403 on {path}, got {res_idor.status_code}"

    res_pap_b = client.post(f"/api/v1/papeleria/generar_por_credito/{c_b_id}", headers=h_com_a)
    assert res_pap_b.status_code == 403

    # 3. GET /api/v1/clientes como Comercializador A devuelve solo CUIL_1
    cuils_visibles_a = [c["CUIL"] for c in client.get("/api/v1/clientes", headers=h_com_a).json()["items"]]
    assert cuils_visibles_a == [cuil_1.cuil]

    # 4. Búsqueda exacta por CUIL_2 / PUT / histórico solo lectura sin revelar identidad de Comercializador B
    assert client.get(f"/api/v1/clientes/{cuil_2.cuil}", headers=h_com_a).status_code == 200
    assert client.put(
        f"/api/v1/clientes/{cuil_2.cuil}",
        json={
            "cuil": cuil_2.cuil,
            "documento": cuil_2.documento,
            "apellido": cuil_2.apellido,
            "nombre": cuil_2.nombre,
            "localidad": "Lanús",
        },
        headers=h_com_a,
    ).status_code == 200

    res_hist_cuil2 = client.get(f"/api/v1/clientes/{cuil_2.cuil}/historial-creditos", headers=h_com_a)
    assert res_hist_cuil2.status_code == 200
    items_hist2 = res_hist_cuil2.json()["items"]
    assert any(item["id"] == c_b_id for item in items_hist2)
    for item in items_hist2:
        assert "comercializador" not in item
        assert "creado_por" not in item
        assert "creado_por_usuario_id" not in item

    assert client.get(f"/api/v1/clientes/{cuil_2.cuil}/cuenta_corriente", headers=h_com_a).status_code == 200
    assert client.get(f"/api/v1/clientes/{cuil_2.cuil}/historial-estados", headers=h_com_a).status_code == 200

    # Cliente propio CUIL_1 también muestra histórico previo de la empresa (c_hist_1_cuil1)
    hist_ids_cuil1 = [i["id"] for i in client.get(f"/api/v1/clientes/{cuil_1.cuil}/historial-creditos", headers=h_com_a).json()["items"]]
    assert c_hist_1_cuil1 in hist_ids_cuil1

    # Tras consultar CUIL_2, el aislamiento global sigue intacto
    assert [c["CUIL"] for c in client.get("/api/v1/clientes", headers=h_com_a).json()["items"]] == [cuil_1.cuil]
    assert [i["ID"] for i in client.get("/api/v1/creditos", headers=h_com_a).json()["items"]] == [c_a_id]
    assert client.get(f"/api/v1/creditos/{c_b_id}/documentos", headers=h_com_a).status_code == 403


# =============================================================================
# Escenario B: Jerarquía Híbrida (SUBGRUPO vs TODO_SOCIO y Compartición N:M)
# =============================================================================


def test_escenario_b_hybrid_hierarchy_subgrupo_todo_socio_and_nm_sharing(e2e_env):
    client = e2e_env["client"]
    s1, s2 = e2e_env["s1"], e2e_env["s2"]
    tasa_s1, tasa_s2 = e2e_env["tasa_s1"], e2e_env["tasa_s2"]
    cuil_1, cuil_2, cuil_hist = e2e_env["cuil_1"], e2e_env["cuil_2"], e2e_env["cuil_hist"]

    h_com_a = _auth_headers(e2e_env["comerc_a"])
    h_com_b = _auth_headers(e2e_env["comerc_b"])
    h_com_c = _auth_headers(e2e_env["comerc_c"])
    h_ana1 = _auth_headers(e2e_env["analista_1"])
    h_ana2 = _auth_headers(e2e_env["analista_2"])
    h_ger_ext = _auth_headers(e2e_env["gerente_ext_amuf"])
    h_ofi = _auth_headers(e2e_env["oficial"])

    c_a_id = _originate_credit(client, h_com_a, cuil_1.cuil, s1.id, tasa_s1.id, capital=30000.0)["credito_id"]
    c_b_id = _originate_credit(client, h_com_b, cuil_2.cuil, s1.id, tasa_s1.id, capital=32000.0)["credito_id"]
    c_c_id = _originate_credit(client, h_com_c, cuil_hist.cuil, s2.id, tasa_s2.id, capital=40000.0)["credito_id"]
    c_hist1_id = _originate_credit(client, h_ofi, cuil_1.cuil, s1.id, tasa_s1.id, capital=25000.0)["credito_id"]
    c_hist2_id = _originate_credit(client, h_ofi, cuil_hist.cuil, s2.id, tasa_s2.id, capital=28000.0)["credito_id"]

    ana1_ids = {i["ID"] for i in client.get("/api/v1/creditos", headers=h_ana1).json()["items"]}
    assert ana1_ids == {c_a_id, c_b_id}

    ana2_ids = {i["ID"] for i in client.get("/api/v1/creditos", headers=h_ana2).json()["items"]}
    assert ana2_ids == {c_b_id}

    ger_ids = {i["ID"] for i in client.get("/api/v1/creditos", headers=h_ger_ext).json()["items"]}
    assert ger_ids == {c_a_id, c_b_id, c_hist1_id}
    assert c_c_id not in ger_ids
    assert c_hist2_id not in ger_ids

    # Gerente Externo AMUF en C_HIST_1 (APROBADO) tiene modo estricto solo lectura -> 403 al mutar
    assert client.put(f"/api/v1/creditos/{c_hist1_id}/solicitud", json={"capital": 26000.0}, headers=h_ger_ext).status_code in (400, 403)
    assert client.patch(f"/api/v1/creditos/{c_hist1_id}/estado", json={"estado": "OBSERVADO", "motivo": "Intento"}, headers=h_ger_ext).status_code == 403
    assert client.patch(f"/api/v1/creditos/{c_hist1_id}/estado", json={"estado": "RECHAZADO", "motivo": "Intento"}, headers=h_ger_ext).status_code == 403
    assert _upload_doc(client, h_ger_ext, c_hist1_id, filename="intruso.pdf").status_code == 403


# =============================================================================
# Escenario C: Flujo Completo de Estados y Cuotas Diferidas
# =============================================================================


def test_escenario_c_complete_state_workflow_and_deferred_schedule(e2e_env, monkeypatch, tmp_path):
    db = e2e_env["db"]
    client = e2e_env["client"]
    s1 = e2e_env["s1"]
    tasa_s1 = e2e_env["tasa_s1"]
    cuil_1 = e2e_env["cuil_1"]

    h_com_a = _auth_headers(e2e_env["comerc_a"])
    h_ana1 = _auth_headers(e2e_env["analista_1"])
    h_ger_ext = _auth_headers(e2e_env["gerente_ext_amuf"])
    h_ofi = _auth_headers(e2e_env["oficial"])

    # 1. Nace en CARGANDO sin cuotas persistidas
    c1_id = _originate_credit(client, h_com_a, cuil_1.cuil, s1.id, tasa_s1.id, capital=45000.0)["credito_id"]
    cred1 = db.query(Credito).filter_by(id=c1_id).first()
    assert cred1.estado == EstadoCredito.CARGANDO
    assert db.query(Cuota).filter_by(credito_id=c1_id).count() == 0

    # 2. Papelería PDF en CARGANDO funciona
    tpl_path = tmp_path / "mutuo.docx"
    tpl_path.write_bytes(b"docx")
    tpl_doc = DocumentoPapeleria(socio_id=s1.id, nombre_archivo="mutuo.docx", ruta_archivo=str(tpl_path), tipo_archivo=".docx", categoria="creditos", orden=1)
    db.add(tpl_doc)
    db.flush()
    db.add(DocumentoVariable(documento_id=tpl_doc.id, placeholder="{{CUOTA}}", system_field="credito.valor_cuota"))
    db.commit()

    def _fake_pdf(src, out_pdf, data):
        w = PdfWriter()
        w.add_blank_page(width=200, height=200)
        with open(out_pdf, "wb") as f:
            w.write(f)

    monkeypatch.setattr("src.logic.creditos.legajos.process_document", _fake_pdf)
    monkeypatch.chdir(tmp_path)
    res_pdf = client.post(f"/api/v1/papeleria/generar_por_credito/{c1_id}", headers=h_com_a)
    assert res_pdf.status_code == 200
    assert res_pdf.headers["content-type"] == "application/pdf"

    # 3. Enviar a análisis sin documentos -> 400
    assert client.post(f"/api/v1/creditos/{c1_id}/enviar-analisis", headers=h_com_a).status_code == 400

    # 4. Sube doc -> enviar-analisis -> PENDIENTE_ANALISIS
    assert _upload_doc(client, h_com_a, c1_id, filename="dni.pdf").status_code == 200
    assert client.post(f"/api/v1/creditos/{c1_id}/enviar-analisis", headers=h_com_a).json()["estado"] == "PENDIENTE_ANALISIS"

    # 5. Analista 1 observa sin motivo -> 400; con motivo -> OBSERVADO
    assert client.patch(f"/api/v1/creditos/{c1_id}/estado", json={"estado": "OBSERVADO", "motivo": ""}, headers=h_ana1).status_code == 400
    assert client.patch(f"/api/v1/creditos/{c1_id}/estado", json={"estado": "OBSERVADO", "motivo": "Adjuntar CBU legible"}, headers=h_ana1).status_code == 200

    # 6. Comercializador A edita y reenvía -> PENDIENTE_ANALISIS
    assert client.put(f"/api/v1/creditos/{c1_id}/solicitud", json={"capital": 48000.0, "plazo": 6}, headers=h_com_a).status_code == 200
    assert client.post(f"/api/v1/creditos/{c1_id}/enviar-analisis", headers=h_com_a).json()["estado"] == "PENDIENTE_ANALISIS"

    # 7. Analista 1 pre-aprueba -> ANALIZADO (sin cuotas)
    assert client.patch(f"/api/v1/creditos/{c1_id}/estado", json={"estado": "ANALIZADO"}, headers=h_ana1).status_code == 200
    assert db.query(Cuota).filter_by(credito_id=c1_id).count() == 0

    # 8. Analista 1 intenta aprobar a APROBADO -> 403
    assert client.patch(f"/api/v1/creditos/{c1_id}/estado", json={"estado": "APROBADO"}, headers=h_ana1).status_code == 403

    # 9. Oficial de Crédito interno observa ANALIZADO -> OBSERVADO (exige motivo)
    assert client.patch(f"/api/v1/creditos/{c1_id}/estado", json={"estado": "OBSERVADO"}, headers=h_ofi).status_code == 400
    assert client.patch(f"/api/v1/creditos/{c1_id}/estado", json={"estado": "OBSERVADO", "motivo": "Ajustar plazo"}, headers=h_ofi).status_code == 200

    # 10. En OBSERVADO, Comercializador y Analista/Gerente Externo editan/suben/eliminan docs; Analista reenvía -> ANALIZADO
    res_extra = _upload_doc(client, h_com_a, c1_id, filename="temp_cbu.pdf")
    assert res_extra.status_code == 200
    assert client.delete(f"/api/v1/creditos/{c1_id}/documentos/{res_extra.json()['id']}", headers=h_ana1).status_code == 200
    assert client.put(f"/api/v1/creditos/{c1_id}/solicitud", json={"capital": 50000.0}, headers=h_ger_ext).status_code == 200
    assert client.post(f"/api/v1/creditos/{c1_id}/enviar-analisis", headers=h_ana1).json()["estado"] == "ANALIZADO"

    # 11. Oficial intenta aprobar ANALIZADO -> APROBADO sin legajo firmado -> 400
    assert client.patch(f"/api/v1/creditos/{c1_id}/estado", json={"estado": "APROBADO"}, headers=h_ofi).status_code == 400

    # 12. Analista 1 sube documento con es_legajo_firmado=True en ANALIZADO -> FIRMADO (0 cuotas, excluido de balances)
    assert _upload_doc(client, h_ana1, c1_id, filename="legajo_firmado.pdf", es_legajo_firmado=True).status_code == 200
    db.refresh(cred1)
    assert cred1.estado == EstadoCredito.FIRMADO
    assert db.query(Cuota).filter_by(credito_id=c1_id).count() == 0

    monkeypatch.setattr(balances_mod, "engine", db.get_bind())
    df_saldos = balances_mod.saldos(fecha=date.today(), con_saldo=False)
    assert df_saldos.empty or c1_id not in df_saldos.index

    # 13. Comprobante de transferencia en FIRMADO -> 400 interno / 403 externo
    transf = db.query(Transferencia).filter_by(credito_id=c1_id).first()
    assert _upload_doc(client, h_ofi, c1_id, filename="comp_f.pdf", transferencia_id=transf.id).status_code == 400
    assert _upload_doc(client, h_ana1, c1_id, filename="comp_ext.pdf", transferencia_id=transf.id).status_code == 403

    # 14. Oficial aprueba FIRMADO -> APROBADO -> genera cuotas + UIF + historial; luego transferencia activa a ACTIVO
    riesgos_prev = db.query(RiesgoCliente).filter_by(cuil_cliente=cuil_1.cuil).count()
    assert client.patch(f"/api/v1/creditos/{c1_id}/estado", json={"estado": "APROBADO"}, headers=h_ofi).status_code == 200
    db.refresh(cred1)
    assert cred1.estado == EstadoCredito.APROBADO
    assert db.query(Cuota).filter_by(credito_id=c1_id).count() == 6
    assert db.query(RiesgoCliente).filter_by(cuil_cliente=cuil_1.cuil).count() > riesgos_prev
    assert db.query(HistorialEstadoCredito).filter_by(credito_id=c1_id, estado_nuevo="APROBADO").count() >= 1

    assert _upload_doc(client, h_ofi, c1_id, filename="comp_desemb.pdf", transferencia_id=transf.id).status_code == 200
    db.refresh(cred1)
    assert cred1.estado == EstadoCredito.ACTIVO

    # 15 & 16. Analista/Gerente Externo pasan CARGANDO/OBSERVADO/PENDIENTE a ANALIZADO; Oficial actúa sobre PENDIENTE_ANALISIS
    c2_id = _originate_credit(client, h_com_a, cuil_1.cuil, s1.id, tasa_s1.id, capital=20000.0)["credito_id"]
    assert client.patch(f"/api/v1/creditos/{c2_id}/estado", json={"estado": "ANALIZADO"}, headers=h_ger_ext).status_code == 400
    assert _upload_doc(client, h_com_a, c2_id, filename="c2.pdf").status_code == 200
    assert client.patch(f"/api/v1/creditos/{c2_id}/estado", json={"estado": "ANALIZADO"}, headers=h_ger_ext).status_code == 200

    c3_id = _originate_credit(client, h_com_a, cuil_1.cuil, s1.id, tasa_s1.id, capital=20000.0)["credito_id"]
    assert _upload_doc(client, h_com_a, c3_id, filename="c3.pdf", es_legajo_firmado=True).status_code == 200
    assert client.post(f"/api/v1/creditos/{c3_id}/enviar-analisis", headers=h_com_a).json()["estado"] == "PENDIENTE_ANALISIS"
    # Oficial aprueba directo PENDIENTE_ANALISIS -> APROBADO porque ya tiene legajo firmado
    assert client.patch(f"/api/v1/creditos/{c3_id}/estado", json={"estado": "APROBADO"}, headers=h_ofi).status_code == 200
    assert db.query(Cuota).filter_by(credito_id=c3_id).count() == 6


# =============================================================================
# Escenario D: Cupo, Reportes, Cierre Superficie de Ataque y RBAC Usuarios
# =============================================================================


def test_escenario_d_capacity_reports_attack_surface_and_user_rbac(e2e_env, monkeypatch):
    db = e2e_env["db"]
    client = e2e_env["client"]
    roles = e2e_env["roles"]
    s1, s2 = e2e_env["s1"], e2e_env["s2"]
    tasa_s1 = e2e_env["tasa_s1"]
    cuil_1 = e2e_env["cuil_1"]

    h_com_a = _auth_headers(e2e_env["comerc_a"])
    h_ana1 = _auth_headers(e2e_env["analista_1"])
    h_ger_ext = _auth_headers(e2e_env["gerente_ext_amuf"])
    h_ger_int = _auth_headers(e2e_env["gerente_int"])
    h_ofi = _auth_headers(e2e_env["oficial"])

    # 1. Crédito pre-aprobación cuenta para tope capital_neto_maximo (150000), pero no en balances ni status_updater
    c_cap_id = _originate_credit(
        client,
        h_com_a,
        cuil_1.cuil,
        s1.id,
        tasa_s1.id,
        capital=110000.0,
        fecha_emision=date.today() - timedelta(days=60),
    )["credito_id"]

    cred_cap = db.query(Credito).filter_by(id=c_cap_id).first()
    cred_cap.estado = EstadoCredito.FIRMADO
    db.commit()

    monkeypatch.setattr(balances_mod, "engine", db.get_bind())
    df_saldos = balances_mod.saldos(fecha=date.today(), con_saldo=False)
    assert df_saldos.empty or c_cap_id not in df_saldos.index

    df_upd = actualizar_estados(fecha=date.today(), db=db)
    assert df_upd.empty
    db.refresh(cred_cap)
    assert cred_cap.estado == EstadoCredito.FIRMADO

    # Segundo crédito simultáneo (110000 + 50000 > 150000) rechazado por límite
    res_over = client.post(
        "/api/v1/creditos/originacion",
        json={
            "cliente_cuil": cuil_1.cuil,
            "capital": 50000.0,
            "tna_c_iva": 0.60,
            "plazo": 6,
            "socio_originador_id": s1.id,
            "comision_id": tasa_s1.id,
        },
        headers=h_com_a,
    )
    assert res_over.status_code == 400

    # Crédito interno para probar DELETE creditos/clientes bloqueados
    c_int_id = _originate_credit(client, h_ofi, cuil_1.cuil, s1.id, tasa_s1.id, capital=10000.0)["credito_id"]

    # 2. Cierre de superficie de ataque: todos los roles externos reciben 403 en módulos internos
    blocked_endpoints = [
        ("GET", "/api/finanzas/bancos"),
        ("GET", "/api/cheques/operadores"),
        ("GET", "/api/v1/inversores"),
        ("GET", "/api/v1/carteras"),
        ("GET", "/api/v1/cobranzas"),
        ("GET", "/api/v1/liquidaciones"),
        ("GET", "/api/v1/facturacion/emitidas"),
        ("GET", "/api/v1/bcra/export"),
        ("GET", "/api/v1/reports/balances"),
        ("GET", "/api/v1/system/arca/status"),
        ("PUT", "/api/v1/system/arca/config"),
        ("POST", "/api/v1/auxiliares/socios_originadores"),
        ("POST", "/api/v1/papeleria/upload"),
        ("DELETE", f"/api/v1/creditos/{c_int_id}"),
        ("DELETE", f"/api/v1/clientes/{cuil_1.cuil}"),
    ]

    for ext_headers in (h_com_a, h_ana1, h_ger_ext):
        for method, path in blocked_endpoints:
            res = client.request(method, path, headers=ext_headers)
            assert res.status_code == 403, f"Expected 403 on {method} {path}, got {res.status_code}"

    # 3. Analista Externo y Comercializador reciben 403 en /api/usuarios/*
    for low_headers in (h_com_a, h_ana1):
        assert client.get("/api/usuarios", headers=low_headers).status_code == 403
        assert client.get("/api/usuarios/organigrama", headers=low_headers).status_code == 403
        assert client.post("/api/usuarios", json={}, headers=low_headers).status_code == 403

    # 4. Gerente Externo en /api/usuarios: gestión permitida vs bloqueos de escalación/rama/socio
    res_new_com = client.post(
        "/api/usuarios",
        json={
            "email": "nuevo_com_amuf@ext.com",
            "nombre_completo": "Nuevo Vendedor AMUF",
            "password": "ValidPassword#2026",
            "rol_id": roles[TipoRolEnum.COMERCIALIZADOR].id,
            "socio_ids": [s1.id],
            "supervisor_id": e2e_env["analista_1"].id,
        },
        headers=h_ger_ext,
    )
    assert res_new_com.status_code in (200, 201)

    # Prohibido crear Gerente Externo o Oficial interno o asignar socio S2 o tocar Comerc C
    assert client.post(
        "/api/usuarios",
        json={
            "email": "otro_ger@ext.com",
            "nombre_completo": "Otro Gerente Ext",
            "password": "ValidPassword#2026",
            "rol_id": roles[TipoRolEnum.GERENTE_EXTERNO].id,
            "socio_ids": [s1.id],
        },
        headers=h_ger_ext,
    ).status_code == 403

    assert client.post(
        "/api/usuarios",
        json={
            "email": "hack_ofi@ext.com",
            "nombre_completo": "Intento Interno",
            "password": "ValidPassword#2026",
            "rol_id": roles[TipoRolEnum.OFICIAL_CREDITO].id,
            "socio_ids": [s1.id],
        },
        headers=h_ger_ext,
    ).status_code == 403

    assert client.post(
        "/api/usuarios",
        json={
            "email": "bad_socio@ext.com",
            "nombre_completo": "Socio Ajeno",
            "password": "ValidPassword#2026",
            "rol_id": roles[TipoRolEnum.COMERCIALIZADOR].id,
            "socio_ids": [s2.id],
        },
        headers=h_ger_ext,
    ).status_code == 403

    assert client.put(
        f"/api/usuarios/{e2e_env['comerc_c'].id}",
        json={"nombre_completo": "Secuestrado"},
        headers=h_ger_ext,
    ).status_code == 403

    # Gerente Externo SUBGRUPO no puede escalar alcance a TODO_SOCIO
    ger_sub = _create_user(
        db,
        roles,
        "ger_sub@ext.com",
        TipoRolEnum.GERENTE_EXTERNO,
        socios=[s1],
        modo_alcance=ModoAlcanceExternoEnum.SUBGRUPO,
    )
    assert client.post(
        "/api/usuarios",
        json={
            "email": "esc_todo@ext.com",
            "nombre_completo": "Escalacion",
            "password": "ValidPassword#2026",
            "rol_id": roles[TipoRolEnum.ANALISTA_EXTERNO].id,
            "socio_ids": [s1.id],
            "modo_alcance": "TODO_SOCIO",
        },
        headers=_auth_headers(ger_sub),
    ).status_code == 403

    # 5. Gerente interno gestiona internos/externos excepto Administrador
    assert client.post(
        "/api/usuarios",
        json={
            "email": "nuevo_ofi@e2e.com",
            "nombre_completo": "Oficial Nuevo",
            "password": "ValidPassword#2026",
            "rol_id": roles[TipoRolEnum.OFICIAL_CREDITO].id,
        },
        headers=h_ger_int,
    ).status_code in (200, 201)

    assert client.post(
        "/api/usuarios",
        json={
            "email": "esc_admin@e2e.com",
            "nombre_completo": "Admin Ilegal",
            "password": "ValidPassword#2026",
            "rol_id": roles[TipoRolEnum.ADMINISTRADOR].id,
        },
        headers=h_ger_int,
    ).status_code == 403

    assert client.put(
        f"/api/usuarios/{e2e_env['admin'].id}",
        json={"nombre_completo": "Admin Editado"},
        headers=h_ger_int,
    ).status_code == 403

    assert client.delete(f"/api/usuarios/{e2e_env['admin'].id}", headers=h_ger_int).status_code == 403


def test_escenario_e_external_supervisor_edit_scope_and_pre_approval_states(e2e_env):
    db = e2e_env["db"]
    client = e2e_env["client"]
    s1, s2 = e2e_env["s1"], e2e_env["s2"]
    tasa_s1, tasa_s2 = e2e_env["tasa_s1"], e2e_env["tasa_s2"]
    cuil_1, cuil_2, cuil_hist = e2e_env["cuil_1"], e2e_env["cuil_2"], e2e_env["cuil_hist"]

    h_com_a = _auth_headers(e2e_env["comerc_a"])
    h_com_b = _auth_headers(e2e_env["comerc_b"])
    h_ana1 = _auth_headers(e2e_env["analista_1"])
    h_ana2 = _auth_headers(e2e_env["analista_2"])
    h_ger_ext = _auth_headers(e2e_env["gerente_ext_amuf"])
    h_ofi = _auth_headers(e2e_env["oficial"])

    c_a_id = _originate_credit(client, h_com_a, cuil_1.cuil, s1.id, tasa_s1.id, capital=30000.0)["credito_id"]
    c_b_id = _originate_credit(client, h_com_b, cuil_2.cuil, s1.id, tasa_s1.id, capital=32000.0)["credito_id"]
    c_other_socio_id = _originate_credit(client, h_ofi, cuil_hist.cuil, s2.id, tasa_s2.id, capital=25000.0)["credito_id"]

    cred_a = db.query(Credito).filter_by(id=c_a_id).first()
    cred_other = db.query(Credito).filter_by(id=c_other_socio_id).first()
    cred_other.estado = EstadoCredito.PENDIENTE_ANALISIS
    db.commit()

    # Analista 2 (SUBGRUPO sin comerc_a) recibe 403 en todos los estados pre-aprobación de c_a_id
    for est in (
        EstadoCredito.CARGANDO,
        EstadoCredito.PENDIENTE_ANALISIS,
        EstadoCredito.OBSERVADO,
        EstadoCredito.ANALIZADO,
        EstadoCredito.FIRMADO,
    ):
        cred_a.estado = est
        db.commit()
        assert client.put(f"/api/v1/creditos/{c_a_id}/solicitud", json={"capital": 31000.0}, headers=h_ana2).status_code == 403

        # Analista 1 (supervisor directo) y Gerente Externo (TODO_SOCIO) sí pueden editar c_a_id
        res_a1 = client.put(f"/api/v1/creditos/{c_a_id}/solicitud", json={"capital": 31500.0}, headers=h_ana1)
        assert res_a1.status_code == 200
        res_ge = client.put(f"/api/v1/creditos/{c_a_id}/solicitud", json={"capital": 32500.0}, headers=h_ger_ext)
        assert res_ge.status_code == 200

    # Analista 1 tiene acceso N:M a comerc_b -> puede editar c_b_id en PENDIENTE_ANALISIS
    cred_b = db.query(Credito).filter_by(id=c_b_id).first()
    cred_b.estado = EstadoCredito.PENDIENTE_ANALISIS
    db.commit()
    assert client.put(f"/api/v1/creditos/{c_b_id}/solicitud", json={"capital": 33500.0}, headers=h_ana1).status_code == 200

    # Crédito de otro socio (s2) permanece bloqueado con 403 incluso en estado pre-aprobación
    assert client.put(f"/api/v1/creditos/{c_other_socio_id}/solicitud", json={"capital": 26000.0}, headers=h_ger_ext).status_code == 403
    assert client.put(f"/api/v1/creditos/{c_other_socio_id}/solicitud", json={"capital": 26000.0}, headers=h_ana1).status_code == 403
