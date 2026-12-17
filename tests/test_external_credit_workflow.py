from datetime import date, timedelta
from io import BytesIO
from pypdf import PdfWriter
import pytest
from fastapi.testclient import TestClient

from src.api.dependencies.auth import create_access_token, get_password_hash
from src.api.main import app
from src.api.routes import creditos as creditos_routes
from src.api.routes import papeleria as papeleria_routes
from src.database.connection import get_db
from src.database.models import (
    Cliente,
    Cobranza,
    Comercializador,
    Credito,
    Cuota,
    DocumentoLegajo,
    Empleador,
    EstadoClienteEnum,
    EstadoComisionEnum,
    EstadoCredito,
    EstadoCuota,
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
from src.database.models.creditos.perfil_trans import (
    PerfilTransaccional,
    ReglasPerfilTransaccional,
    TipoSueldo,
)
from src.database.models.creditos.uif import RiesgoCliente
from src.logic.creditos.status_updater import actualizar_estados
from src.portfolio.sell import PortfolioSell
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


@pytest.fixture
def env_setup(db_session, tmp_path, monkeypatch):
    monkeypatch.setattr(creditos_routes, "UPLOAD_DIR", str(tmp_path / "legajos_uploads"))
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

    amuf = SocioComercial(
        razon_social="Mutual AMUF",
        cuit="30500000001",
        dia_corte=28,
        capital_neto_maximo=150000.0,
    )
    otro_socio = SocioComercial(
        razon_social="Socio Competidor SA",
        cuit="30500000002",
        dia_corte=25,
        capital_neto_maximo=200000.0,
    )
    db_session.add_all([amuf, otro_socio])
    db_session.flush()

    emp_amuf = Empleador(razon_social="Empleador AMUF", socio_comercial_id=amuf.id, es_pasivo=False)
    emp_otro = Empleador(razon_social="Empleador Competidor", socio_comercial_id=otro_socio.id, es_pasivo=False)
    db_session.add_all([emp_amuf, emp_otro])
    db_session.flush()

    tasa_amuf = TasaYComision(
        fecha=date.today(),
        socio_originador_id=amuf.id,
        socio_intermediario_id=amuf.id,
        tna_c_iva=0.60,
        plazo=12,
        gracia=2,
        estado=EstadoComisionEnum.ACTIVA,
    )
    tasa_otro = TasaYComision(
        fecha=date.today(),
        socio_originador_id=otro_socio.id,
        socio_intermediario_id=otro_socio.id,
        tna_c_iva=0.65,
        plazo=12,
        gracia=2,
        estado=EstadoComisionEnum.ACTIVA,
    )
    db_session.add_all([tasa_amuf, tasa_otro])
    db_session.flush()

    com_a = Comercializador(nombre="Comercializador Org A")
    com_b = Comercializador(nombre="Comercializador Org B")
    db_session.add_all([com_a, com_b])
    db_session.flush()

    pol_global = PoliticaCrediticia(
        fecha=date.today(),
        socio_originador_id=None,
        edad_minima_hombre=18,
        edad_maxima_hombre=80,
        edad_minima_mujer=18,
        edad_maxima_mujer=80,
        edad_maxima_jubilado=85,
        antiguedad_empleado=0,
    )
    pol_amuf = PoliticaCrediticia(
        fecha=date.today(),
        socio_originador_id=amuf.id,
        edad_minima_hombre=18,
        edad_maxima_hombre=80,
        edad_minima_mujer=18,
        edad_maxima_mujer=80,
        edad_maxima_jubilado=85,
        antiguedad_empleado=0,
    )
    pol_otro = PoliticaCrediticia(
        fecha=date.today(),
        socio_originador_id=otro_socio.id,
        edad_minima_hombre=18,
        edad_maxima_hombre=80,
        edad_minima_mujer=18,
        edad_maxima_mujer=80,
        edad_maxima_jubilado=85,
        antiguedad_empleado=0,
    )
    db_session.add_all([pol_global, pol_amuf, pol_otro])
    db_session.commit()

    admin = _create_user(db_session, roles, "admin@test.com", TipoRolEnum.ADMINISTRADOR)
    oficial = _create_user(db_session, roles, "oficial@test.com", TipoRolEnum.OFICIAL_CREDITO)
    gerente_int = _create_user(db_session, roles, "gerente_int@test.com", TipoRolEnum.GERENTE)

    gerente_ext = _create_user(
        db_session,
        roles,
        "gerente_ext@amuf.com",
        TipoRolEnum.GERENTE_EXTERNO,
        socios=[amuf],
        modo_alcance=ModoAlcanceExternoEnum.TODO_SOCIO,
    )
    analista_ext = _create_user(
        db_session,
        roles,
        "analista_ext@amuf.com",
        TipoRolEnum.ANALISTA_EXTERNO,
        supervisor_id=gerente_ext.id,
        socios=[amuf],
        modo_alcance=ModoAlcanceExternoEnum.TODO_SOCIO,
    )
    comerc_a = _create_user(
        db_session,
        roles,
        "comerc_a@amuf.com",
        TipoRolEnum.COMERCIALIZADOR,
        supervisor_id=analista_ext.id,
        comercializador_id=com_a.id,
        socios=[amuf],
    )
    comerc_b = _create_user(
        db_session,
        roles,
        "comerc_b@amuf.com",
        TipoRolEnum.COMERCIALIZADOR,
        supervisor_id=analista_ext.id,
        comercializador_id=com_b.id,
        socios=[amuf],
    )

    cli = Cliente(
        cuil="20301234567",
        documento="30123456",
        apellido="Perez",
        nombre="Juan",
        fecha_nacimiento=date(1990, 5, 10),
        fecha_ingreso=date(2020, 1, 10),
        id_provincia=prov.id,
        id_nacionalidad=nac.id,
        empleador_id=emp_amuf.id,
        remuneracion=250000.0,
        estado=EstadoClienteEnum.ACTIVO,
    )
    cli_otro = Cliente(
        cuil="27359999888",
        documento="35999988",
        apellido="Gomez",
        nombre="Maria",
        fecha_nacimiento=date(1992, 3, 15),
        fecha_ingreso=date(2021, 2, 1),
        id_provincia=prov.id,
        id_nacionalidad=nac.id,
        empleador_id=emp_otro.id,
        remuneracion=300000.0,
        estado=EstadoClienteEnum.ACTIVO,
    )
    db_session.add_all([cli, cli_otro])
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
            "amuf": amuf,
            "otro_socio": otro_socio,
            "tasa_amuf": tasa_amuf,
            "tasa_otro": tasa_otro,
            "emp_amuf": emp_amuf,
            "emp_otro": emp_otro,
            "com_a": com_a,
            "com_b": com_b,
            "admin": admin,
            "oficial": oficial,
            "gerente_int": gerente_int,
            "gerente_ext": gerente_ext,
            "analista_ext": analista_ext,
            "comerc_a": comerc_a,
            "comerc_b": comerc_b,
            "cli": cli,
            "cli_otro": cli_otro,
        }
    finally:
        app.dependency_overrides.clear()


def _create_external_credit(client: TestClient, headers: dict, cuil: str, socio_id: int, comision_id: int, capital: float = 50000.0):
    payload = {
        "cliente_cuil": cuil,
        "capital": capital,
        "tna_c_iva": 0.60,
        "plazo": 6,
        "socio_originador_id": socio_id,
        "comision_id": comision_id,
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
    return client.post("/api/v1/creditos/originacion", json=payload, headers=headers)


def _upload_doc(client: TestClient, headers: dict, credito_id: int, filename: str = "dni.pdf", es_legajo_firmado: bool = False, transferencia_id: int | None = None):
    writer = PdfWriter()
    writer.add_blank_page(width=200, height=200)
    buf = BytesIO()
    writer.write(buf)
    buf.seek(0)
    data = {"es_legajo_firmado": "true" if es_legajo_firmado else "false"}
    if transferencia_id is not None:
        data["transferencia_id"] = str(transferencia_id)
    return client.post(
        f"/api/v1/creditos/{credito_id}/documentos",
        files={"file": (filename, buf.read(), "application/pdf")},
        data=data,
        headers=headers,
    )


def test_full_external_origination_observed_firmado_approved_and_activo_flow(env_setup, monkeypatch, tmp_path):
    db = env_setup["db"]
    client = env_setup["client"]
    amuf = env_setup["amuf"]
    otro_socio = env_setup["otro_socio"]
    tasa_amuf = env_setup["tasa_amuf"]
    tasa_otro = env_setup["tasa_otro"]
    cli = env_setup["cli"]

    h_com_a = _auth_headers(env_setup["comerc_a"])
    h_com_b = _auth_headers(env_setup["comerc_b"])
    h_ana = _auth_headers(env_setup["analista_ext"])
    h_ger_ext = _auth_headers(env_setup["gerente_ext"])
    h_ofi = _auth_headers(env_setup["oficial"])

    # Validación socio permitido y tasa perteneciente al socio
    res_bad_socio = _create_external_credit(client, h_com_a, cli.cuil, otro_socio.id, tasa_otro.id)
    assert res_bad_socio.status_code == 403

    res_bad_tasa = _create_external_credit(client, h_com_a, cli.cuil, amuf.id, tasa_otro.id)
    assert res_bad_tasa.status_code == 400

    # 1. Comercializador A crea crédito -> nace en CARGANDO sin cuotas persistidas
    res_create = _create_external_credit(client, h_com_a, cli.cuil, amuf.id, tasa_amuf.id, capital=60000.0)
    assert res_create.status_code == 200
    cred_id = res_create.json()["credito_id"]
    assert res_create.json()["estado"] == "CARGANDO"
    assert db.query(Cuota).filter_by(credito_id=cred_id).count() == 0

    # 2. Descarga papelería PDF en CARGANDO usando cuotas transitorias en memoria
    tpl_file = tmp_path / "pagare.docx"
    tpl_file.write_bytes(b"fake-docx")
    tpl_doc = DocumentoPapeleria(socio_id=amuf.id, nombre_archivo="pagare.docx", ruta_archivo=str(tpl_file), tipo_archivo=".docx", categoria="creditos", orden=1)
    db.add(tpl_doc)
    db.flush()
    db.add_all([
        DocumentoVariable(documento_id=tpl_doc.id, placeholder="{{VALOR_CUOTA}}", system_field="credito.valor_cuota"),
        DocumentoVariable(documento_id=tpl_doc.id, placeholder="{{PRIMER_VTO}}", system_field="credito.primer_vto"),
        DocumentoVariable(documento_id=tpl_doc.id, placeholder="{{MONTO_TOTAL}}", system_field="credito.monto_total"),
    ])
    db.commit()

    captured_data = {}

    def _fake_process_document(src, out_pdf, data):
        captured_data.update(data)
        w = PdfWriter()
        w.add_blank_page(width=200, height=200)
        with open(out_pdf, "wb") as f:
            w.write(f)

    monkeypatch.setattr("src.logic.creditos.legajos.process_document", _fake_process_document)
    monkeypatch.chdir(tmp_path)

    res_pap = client.post(f"/api/v1/papeleria/generar_por_credito/{cred_id}", headers=h_com_a)
    assert res_pap.status_code == 200
    assert res_pap.headers["content-type"] == "application/pdf"
    assert captured_data["{{VALOR_CUOTA}}"] != "$ 0,00"
    assert captured_data["{{PRIMER_VTO}}"] != ""
    assert captured_data["{{MONTO_TOTAL}}"] != "$ 0,00"
    # Sigue sin cuotas persistidas en BD
    assert db.query(Cuota).filter_by(credito_id=cred_id).count() == 0

    # Comercializador B no puede generar papelería ni editar ni enviar crédito de Comercializador A
    assert client.post(f"/api/v1/papeleria/generar_por_credito/{cred_id}", headers=h_com_b).status_code == 403
    assert client.post("/api/v1/papeleria/upload", headers=h_com_a).status_code == 403

    # 3. Enviar a análisis sin documentos -> 400
    res_no_docs = client.post(f"/api/v1/creditos/{cred_id}/enviar-analisis", headers=h_com_a)
    assert res_no_docs.status_code == 400

    # En CARGANDO, Analista Externo / Gerente Externo dentro del alcance sí puede editar PUT /solicitud
    # preservando estado, creador y comercializador; otro Comercializador sigue bloqueado con 403
    assert client.put(f"/api/v1/creditos/{cred_id}/solicitud", json={"capital": 55000.0}, headers=h_com_b).status_code == 403
    res_sup_edit_cargando = client.put(f"/api/v1/creditos/{cred_id}/solicitud", json={"capital": 55000.0}, headers=h_ana)
    assert res_sup_edit_cargando.status_code == 200
    assert res_sup_edit_cargando.json()["estado"] == "CARGANDO"
    db_cred_carg = db.query(Credito).filter_by(id=cred_id).first()
    db.refresh(db_cred_carg)
    assert float(db_cred_carg.capital) == 55000.0
    assert db_cred_carg.estado == EstadoCredito.CARGANDO
    assert db_cred_carg.creado_por_usuario_id == env_setup["comerc_a"].id
    assert db_cred_carg.comercializador_id == env_setup["com_a"].id

    # 4. Sube documento (es_legajo_firmado=True en CARGANDO guarda flag sin saltar etapa de análisis) -> enviar-analisis -> PENDIENTE_ANALISIS
    res_up1 = _upload_doc(client, h_com_a, cred_id, filename="dni_frente.pdf", es_legajo_firmado=False)
    assert res_up1.status_code == 200
    assert res_up1.json()["es_legajo_firmado"] is False

    res_send1 = client.post(f"/api/v1/creditos/{cred_id}/enviar-analisis", headers=h_com_a)
    assert res_send1.status_code == 200
    assert res_send1.json()["estado"] == "PENDIENTE_ANALISIS"

    # 5. Analista Externo observa (exige motivo) -> OBSERVADO; Comercializador edita monto/plazo y reenvía -> PENDIENTE_ANALISIS
    assert client.patch(f"/api/v1/creditos/{cred_id}/estado", json={"estado": "OBSERVADO", "motivo": "   "}, headers=h_ana).status_code == 400
    res_obs1 = client.patch(
        f"/api/v1/creditos/{cred_id}/estado",
        json={"estado": "OBSERVADO", "motivo": "Falta recibo de sueldo actualizado"},
        headers=h_ana,
    )
    assert res_obs1.status_code == 200

    res_edit_com = client.put(
        f"/api/v1/creditos/{cred_id}/solicitud",
        json={"capital": 55000.0, "plazo": 9},
        headers=h_com_a,
    )
    assert res_edit_com.status_code == 200
    db_cred = db.query(Credito).filter_by(id=cred_id).first()
    db.refresh(db_cred)
    assert float(db_cred.capital) == 55000.0
    assert db_cred.plazo == 9

    res_send2 = client.post(f"/api/v1/creditos/{cred_id}/enviar-analisis", headers=h_com_a)
    assert res_send2.status_code == 200
    assert res_send2.json()["estado"] == "PENDIENTE_ANALISIS"

    # 6. Analista Externo pre-aprueba -> ANALIZADO
    res_ana1 = client.patch(f"/api/v1/creditos/{cred_id}/estado", json={"estado": "ANALIZADO"}, headers=h_ana)
    assert res_ana1.status_code == 200
    db.refresh(db_cred)
    assert db_cred.estado == EstadoCredito.ANALIZADO

    # 7. Analista Externo / Gerente Externo intenta aprobar a APROBADO -> 403
    assert client.patch(f"/api/v1/creditos/{cred_id}/estado", json={"estado": "APROBADO"}, headers=h_ana).status_code == 403
    assert client.patch(f"/api/v1/creditos/{cred_id}/estado", json={"estado": "APROBADO"}, headers=h_ger_ext).status_code == 403

    # 8. Oficial de Crédito interno observa ANALIZADO -> OBSERVADO (sin motivo 400; con motivo OBSERVADO)
    assert client.patch(f"/api/v1/creditos/{cred_id}/estado", json={"estado": "OBSERVADO", "motivo": ""}, headers=h_ofi).status_code == 400
    res_obs2 = client.patch(
        f"/api/v1/creditos/{cred_id}/estado",
        json={"estado": "OBSERVADO", "motivo": "Corregir CBU"},
        headers=h_ofi,
    )
    assert res_obs2.status_code == 200

    # 9. En OBSERVADO, tanto Comercializador como Analista Externo pueden editar y adjuntar/eliminar documentos
    res_up_temp = _upload_doc(client, h_com_a, cred_id, filename="temp_borrador.pdf")
    assert res_up_temp.status_code == 200
    doc_temp_id = res_up_temp.json()["id"]
    assert client.delete(f"/api/v1/creditos/{cred_id}/documentos/{doc_temp_id}", headers=h_ana).status_code == 200
    assert client.put(f"/api/v1/creditos/{cred_id}/solicitud", json={"capital": 58000.0}, headers=h_ana).status_code == 200

    # Analista Externo reenvía desde OBSERVADO -> pasa directo a ANALIZADO
    res_send_ana = client.post(f"/api/v1/creditos/{cred_id}/enviar-analisis", headers=h_ana)
    assert res_send_ana.status_code == 200
    assert res_send_ana.json()["estado"] == "ANALIZADO"

    # 10. Oficial de Crédito intenta aprobar ANALIZADO -> APROBADO sin legajo firmado -> 400
    res_aprob_sin_firma = client.patch(f"/api/v1/creditos/{cred_id}/estado", json={"estado": "APROBADO"}, headers=h_ofi)
    assert res_aprob_sin_firma.status_code == 400
    assert "legajo firmado" in res_aprob_sin_firma.json()["detail"].lower()

    # 11. Subir documento con es_legajo_firmado=True en ANALIZADO -> auto-transiciona a FIRMADO (aún sin cuotas)
    res_up_firmado = _upload_doc(client, h_ana, cred_id, filename="legajo_firmado.pdf", es_legajo_firmado=True)
    assert res_up_firmado.status_code == 200
    assert res_up_firmado.json()["es_legajo_firmado"] is True
    db.refresh(db_cred)
    assert db_cred.estado == EstadoCredito.FIRMADO
    assert db.query(Cuota).filter_by(credito_id=cred_id).count() == 0

    # 13a. Subida de comprobante de transferencia bloqueada en FIRMADO (403 externo, 400 interno)
    transf = db.query(Transferencia).filter_by(credito_id=cred_id).first()
    assert transf is not None
    assert _upload_doc(client, h_ana, cred_id, filename="comp_ext.pdf", transferencia_id=transf.id).status_code == 403
    assert _upload_doc(client, h_ofi, cred_id, filename="comp_int.pdf", transferencia_id=transf.id).status_code == 400

    # 12. Oficial de Crédito aprueba FIRMADO -> APROBADO -> genera cuotas y UIF
    riesgos_antes = db.query(RiesgoCliente).filter_by(cuil_cliente=cli.cuil).count()
    res_aprob_ok = client.patch(f"/api/v1/creditos/{cred_id}/estado", json={"estado": "APROBADO"}, headers=h_ofi)
    assert res_aprob_ok.status_code == 200
    db.refresh(db_cred)
    assert db_cred.estado == EstadoCredito.APROBADO
    cuotas = db.query(Cuota).filter_by(credito_id=cred_id).all()
    assert len(cuotas) == 9
    assert db.query(RiesgoCliente).filter_by(cuil_cliente=cli.cuil).count() > riesgos_antes

    # 13b. En APROBADO, usuario interno sube comprobante de transferencia -> pasa a ACTIVO
    res_desemb = _upload_doc(client, h_ofi, cred_id, filename="comprobante_transf.pdf", transferencia_id=transf.id)
    assert res_desemb.status_code == 200
    db.refresh(db_cred)
    assert db_cred.estado == EstadoCredito.ACTIVO

    # Verificar listado enriquecido
    res_list = client.get(f"/api/v1/creditos?id={cred_id}", headers=h_ofi)
    assert res_list.status_code == 200
    row = res_list.json()["items"][0]
    assert row["Documentos Count"] == 3
    assert row["Tiene Legajo Firmado"] is True
    assert row["Creado Por Usuario ID"] == env_setup["comerc_a"].id


def test_internal_officer_actions_and_external_supervisor_direct_paths(env_setup):
    db = env_setup["db"]
    client = env_setup["client"]
    amuf = env_setup["amuf"]
    tasa_amuf = env_setup["tasa_amuf"]
    cli = env_setup["cli"]

    h_com_a = _auth_headers(env_setup["comerc_a"])
    h_ana = _auth_headers(env_setup["analista_ext"])
    h_ger_ext = _auth_headers(env_setup["gerente_ext"])
    h_ofi = _auth_headers(env_setup["oficial"])

    # A. Oficial de Crédito sobre PENDIENTE_ANALISIS: observar, pre-aprobar, pasar a FIRMADO y aprobar directo (exigiendo firma)
    c_id = _create_external_credit(client, h_com_a, cli.cuil, amuf.id, tasa_amuf.id, capital=30000.0).json()["credito_id"]
    _upload_doc(client, h_com_a, c_id, filename="solicitud.pdf", es_legajo_firmado=False)
    assert client.post(f"/api/v1/creditos/{c_id}/enviar-analisis", headers=h_com_a).json()["estado"] == "PENDIENTE_ANALISIS"

    # Intenta aprobar directo sin firma -> 400
    assert client.patch(f"/api/v1/creditos/{c_id}/estado", json={"estado": "APROBADO"}, headers=h_ofi).status_code == 400
    # Oficial observa y luego pre-aprueba
    assert client.patch(f"/api/v1/creditos/{c_id}/estado", json={"estado": "OBSERVADO", "motivo": "Verificar firma"}, headers=h_ofi).status_code == 200
    assert client.post(f"/api/v1/creditos/{c_id}/enviar-analisis", headers=h_com_a).json()["estado"] == "PENDIENTE_ANALISIS"
    # Sube firmado en PENDIENTE_ANALISIS como Analista -> sigue en PENDIENTE_ANALISIS (sin saltar análisis), pero ya tiene firma
    res_signed_pend = _upload_doc(client, h_ana, c_id, filename="legajo_ok.pdf", es_legajo_firmado=True)
    assert res_signed_pend.status_code == 200
    cred_a = db.query(Credito).filter_by(id=c_id).first()
    assert cred_a.estado == EstadoCredito.PENDIENTE_ANALISIS

    # Oficial puede aprobar directo PENDIENTE_ANALISIS -> APROBADO porque ya tiene firma
    assert client.patch(f"/api/v1/creditos/{c_id}/estado", json={"estado": "APROBADO"}, headers=h_ofi).status_code == 200
    db.refresh(cred_a)
    assert cred_a.estado == EstadoCredito.APROBADO
    assert db.query(Cuota).filter_by(credito_id=c_id).count() == 6

    # B. Gerente Externo origina -> CARGANDO -> envía a análisis -> directo ANALIZADO; Analista/Gerente pueden poner en ANALIZADO desde CARGANDO/PENDIENTE/OBSERVADO
    c2_id = _create_external_credit(client, h_ger_ext, cli.cuil, amuf.id, tasa_amuf.id, capital=20000.0).json()["credito_id"]
    assert client.patch(f"/api/v1/creditos/{c2_id}/estado", json={"estado": "ANALIZADO"}, headers=h_ger_ext).status_code == 400  # sin docs
    _upload_doc(client, h_ger_ext, c2_id, filename="doc1.pdf")
    assert client.post(f"/api/v1/creditos/{c2_id}/enviar-analisis", headers=h_ger_ext).json()["estado"] == "ANALIZADO"
    # Analista intenta tocar crédito ya APROBADO (c_id) -> 403
    assert client.patch(f"/api/v1/creditos/{c_id}/estado", json={"estado": "RECHAZADO", "motivo": "No puede"}, headers=h_ana).status_code == 403

    # C. Gerente Externo pasa crédito de Comercializador B de CARGANDO directo a ANALIZADO y luego a FIRMADO vía PATCH /estado
    c3_id = _create_external_credit(client, _auth_headers(env_setup["comerc_b"]), cli.cuil, amuf.id, tasa_amuf.id, capital=15000.0).json()["credito_id"]
    _upload_doc(client, _auth_headers(env_setup["comerc_b"]), c3_id, filename="dni_b.pdf", es_legajo_firmado=True)
    assert client.patch(f"/api/v1/creditos/{c3_id}/estado", json={"estado": "ANALIZADO"}, headers=h_ger_ext).status_code == 200
    assert client.patch(f"/api/v1/creditos/{c3_id}/estado", json={"estado": "FIRMADO"}, headers=h_ana).status_code == 200
    cred_c3 = db.query(Credito).filter_by(id=c3_id).first()
    assert cred_c3.estado == EstadoCredito.FIRMADO


def test_pre_approval_capacity_balances_status_updater_and_portfolio_shield(env_setup, monkeypatch):
    db = env_setup["db"]
    client = env_setup["client"]
    amuf = env_setup["amuf"]
    tasa_amuf = env_setup["tasa_amuf"]
    cli = env_setup["cli"]
    h_com_a = _auth_headers(env_setup["comerc_a"])

    # Configurar PerfilTransaccional y ReglasPerfilTransaccional para cuota_afectable
    periodo = date.today().replace(day=1)
    db.add(ReglasPerfilTransaccional(
        id_socio_comercial=amuf.id,
        sueldo_tipo=TipoSueldo.neto,
        cupo=0.30,
        cap_min=1000.0,
        cap_max=200000.0,
    ))
    db.add(PerfilTransaccional(
        cuil_cliente=cli.cuil,
        periodo=periodo,
        ingreso_bruto=300000.0,
        ingreso_neto=200000.0,
        asignacion_familiar=0.0,
        horas_extras=0.0,
        vacaciones=0.0,
        descuentos_voluntarios=0.0,
        otros=0.0,
    ))
    db.commit()

    cap_before = client.get(f"/api/v1/clientes/{cli.cuil}/cuota_afectable?socio_id={amuf.id}", headers=h_com_a).json()
    assert cap_before["cupo"] == pytest.approx(60000.0, rel=1e-3)

    # Crear crédito en CARGANDO (cap=100000, vencimiento pasado en teoría pero sin cuotas)
    res_c1 = _create_external_credit(client, h_com_a, cli.cuil, amuf.id, tasa_amuf.id, capital=100000.0)
    assert res_c1.status_code == 200
    c1_id = res_c1.json()["credito_id"]

    # Límite de socio (150000): intentar crear otro de 60000 simultáneo debe fallar (100000 + 60000 > 150000)
    res_exceed = _create_external_credit(client, h_com_a, cli.cuil, amuf.id, tasa_amuf.id, capital=60000.0)
    assert res_exceed.status_code == 400
    assert "Límite excedido" in res_exceed.json()["detail"]

    # cuota_afectable descontó la cuota estimada del trámite CARGANDO
    cap_after = client.get(f"/api/v1/clientes/{cli.cuil}/cuota_afectable?socio_id={amuf.id}", headers=h_com_a).json()
    assert cap_after["cupo"] < cap_before["cupo"]

    # Listado /api/v1/creditos muestra mora 0 y primer vencimiento "-"
    item = client.get(f"/api/v1/creditos?id={c1_id}", headers=h_com_a).json()["items"][0]
    assert item["Saldo en Mora"] == 0.0
    assert item["Días de Mora"] == 0
    assert item["Primer Vencimiento"] == "-"

    # Poner crédito manualmente en FIRMADO (sin aprobar, sin cuotas) y fecha_emision pasada
    cred1 = db.query(Credito).filter_by(id=c1_id).first()
    cred1.estado = EstadoCredito.FIRMADO
    cred1.fecha_emision = date.today() - timedelta(days=90)
    db.commit()

    # Shield 1: balances.saldos no debe incluir créditos pre-aprobación ni FIRMADO sin cuotas
    monkeypatch.setattr(balances_mod, "engine", db.get_bind())
    df_saldos = balances_mod.saldos(fecha=date.today(), con_saldo=False)
    if not df_saldos.empty:
        assert c1_id not in df_saldos.index

    # Shield 2: actualizar_estados no falla ni toca FIRMADO/pre-aprobación
    df_upd = actualizar_estados(fecha=date.today(), db=db)
    assert df_upd.empty
    db.refresh(cred1)
    assert cred1.estado == EstadoCredito.FIRMADO

    # Shield 3: PortfolioSell excluye FIRMADO
    df_venta = PortfolioSell(db_session=db).fetch_available_installments_for_sale()
    assert df_venta.empty or c1_id not in df_venta["credito_id"].values


def test_auxiliares_clientes_history_and_privacy_isolation(env_setup):
    db = env_setup["db"]
    client = env_setup["client"]
    amuf = env_setup["amuf"]
    otro_socio = env_setup["otro_socio"]
    tasa_amuf = env_setup["tasa_amuf"]
    cli = env_setup["cli"]
    cli_otro = env_setup["cli_otro"]

    h_com_a = _auth_headers(env_setup["comerc_a"])
    h_com_b = _auth_headers(env_setup["comerc_b"])

    # Auxiliares filtrados para externos
    res_socios = client.get("/api/v1/auxiliares/socios", headers=h_com_a)
    assert res_socios.status_code == 200
    assert [s["id"] for s in res_socios.json()] == [amuf.id]

    res_tasas = client.get("/api/v1/auxiliares/tasas_y_comisiones", headers=h_com_a)
    assert res_tasas.status_code == 200
    assert [t["id"] for t in res_tasas.json()] == [tasa_amuf.id]

    res_emp = client.get("/api/v1/auxiliares/empleadores", headers=h_com_a)
    assert res_emp.status_code == 200
    assert [e["id"] for e in res_emp.json()] == [env_setup["emp_amuf"].id]

    res_comerc = client.get("/api/v1/auxiliares/comercializadores", headers=h_com_a)
    assert res_comerc.status_code == 200
    assert [c["id"] for c in res_comerc.json()] == [env_setup["com_a"].id]

    # Geográficos permitidos; restringidos y escrituras -> 403
    assert client.get("/api/v1/auxiliares/provincias", headers=h_com_a).status_code == 200
    assert client.get("/api/v1/auxiliares/nacionalidades", headers=h_com_a).status_code == 200
    assert client.get("/api/v1/auxiliares/relaciones", headers=h_com_a).status_code == 403
    assert client.get("/api/v1/auxiliares/penalties", headers=h_com_a).status_code == 403
    assert client.post("/api/v1/auxiliares/provincias", json={"nombre": "Nueva"}, headers=h_com_a).status_code == 403
    assert client.post(f"/api/v1/auxiliares/socios/{amuf.id}/anticipos", json={"monto": 100.0, "fecha": "2026-01-01"}, headers=h_com_a).status_code == 403

    # Crédito histórico previo colocado por Comercializador B (o por otra línea) sobre cliente cli
    res_b = _create_external_credit(client, h_com_b, cli.cuil, amuf.id, tasa_amuf.id, capital=40000.0)
    assert res_b.status_code == 200
    cred_b_id = res_b.json()["credito_id"]
    _upload_doc(client, h_com_b, cred_b_id, filename="doc_privado_b.pdf")

    # Listado GET /clientes filtrado por alcance: Comercializador A aún no colocó a cli ni cli_otro -> vacío
    assert client.get("/api/v1/clientes", headers=h_com_a).json()["total"] == 0

    # Comercializador A busca cliente por CUIL o DNI exacto
    assert client.get(f"/api/v1/clientes/{cli.cuil}", headers=h_com_a).status_code == 200
    assert client.get(f"/api/v1/clientes/{cli.documento}", headers=h_com_a).status_code == 200

    # Histórico de créditos y cuenta corriente solo lectura disponible por CUIL o DNI sin identidad de Comercializador B
    res_hist = client.get(f"/api/v1/clientes/{cli.documento}/historial-creditos", headers=h_com_a)
    assert res_hist.status_code == 200
    items = res_hist.json()["items"]
    assert len(items) == 1
    assert items[0]["id"] == cred_b_id
    assert items[0]["capital"] == 40000.0
    assert "comercializador" not in items[0]
    assert "creado_por" not in items[0]
    assert "creado_por_usuario_id" not in items[0]

    assert client.get(f"/api/v1/clientes/{cli.cuil}/cuenta_corriente", headers=h_com_a).status_code == 200
    assert client.get(f"/api/v1/clientes/{cli.cuil}/historial-estados", headers=h_com_a).status_code == 200

    # Pero GET /api/v1/creditos y documentos de cred_b_id siguen aislados (403 / no aparece)
    assert client.get("/api/v1/creditos", headers=h_com_a).json()["total"] == 0
    assert client.get(f"/api/v1/creditos/{cred_b_id}/documentos", headers=h_com_a).status_code == 403

    # Bloqueos de clientes y operaciones administrativas para externos -> 403
    assert client.delete(f"/api/v1/clientes/{cli_otro.cuil}", headers=h_com_a).status_code == 403
    assert client.get(f"/api/v1/clientes/{cli.cuil}/validar_politicas?socio_id={otro_socio.id}", headers=h_com_a).status_code == 403
    assert client.get(f"/api/v1/clientes/{cli.cuil}/cuota_afectable?socio_id={otro_socio.id}", headers=h_com_a).status_code == 403
    assert client.delete(f"/api/v1/creditos/{cred_b_id}", headers=h_com_b).status_code == 403
    assert client.patch(f"/api/v1/creditos/{cred_b_id}/correr-vencimientos", json={"meses": 1}, headers=h_com_b).status_code == 403
    assert client.post(f"/api/v1/creditos/{cred_b_id}/penalty", headers=h_com_b).status_code == 403
    assert client.post("/api/v1/creditos/procesos/upload-batch", files={"files": ("1_doc.pdf", b"x", "application/pdf")}, headers=h_com_b).status_code == 403
    assert client.post("/api/v1/creditos/importacion-masiva", headers=h_com_b).status_code == 403


def test_external_tasas_include_minimal_gasto_socio_metadata_while_scoping_socios(env_setup):
    db = env_setup["db"]
    client = env_setup["client"]
    amuf = env_setup["amuf"]
    otro_socio = env_setup["otro_socio"]
    tasa_amuf = env_setup["tasa_amuf"]
    h_com_a = _auth_headers(env_setup["comerc_a"])

    otro_socio.cbu = "0110599520000009999999"
    tasa_amuf.gasto_1_porcentaje = 0.05
    tasa_amuf.gasto_1_socio_id = otro_socio.id
    tasa_amuf.gasto_2_porcentaje = 0.0
    tasa_amuf.gasto_2_socio_id = None
    db.commit()

    # /socios debe seguir estrictamente acotado a los socios asignados al usuario externo
    res_socios = client.get("/api/v1/auxiliares/socios", headers=h_com_a)
    assert res_socios.status_code == 200
    assert [s["id"] for s in res_socios.json()] == [amuf.id]

    expected_gasto_1_socio = {
        "id": otro_socio.id,
        "razon_social": otro_socio.razon_social,
        "cuit": otro_socio.cuit,
        "cbu": "0110599520000009999999",
    }

    res_tasas = client.get("/api/v1/auxiliares/tasas_y_comisiones", headers=h_com_a)
    assert res_tasas.status_code == 200
    tasas_list = res_tasas.json()
    assert [t["id"] for t in tasas_list] == [tasa_amuf.id]
    assert tasas_list[0]["gasto_1_socio"] == expected_gasto_1_socio
    assert tasas_list[0]["gasto_2_socio"] is None
    assert set(tasas_list[0]["gasto_1_socio"].keys()) == {"id", "razon_social", "cuit", "cbu"}

    res_tasas_data = client.post(
        "/api/v1/auxiliares/tasas_y_comisiones/data",
        json={"page": 1, "size": 50},
        headers=h_com_a,
    )
    assert res_tasas_data.status_code == 200
    data_rows = res_tasas_data.json()["data"]
    assert [t["id"] for t in data_rows] == [tasa_amuf.id]
    assert data_rows[0]["gasto_1_socio"] == expected_gasto_1_socio
    assert data_rows[0]["gasto_2_socio"] is None


def test_tasas_fee_sanitization_and_negative_rate_validation(env_setup):
    from src.database.models.socios import ensure_tasas_comisiones_schema

    db = env_setup["db"]
    client = env_setup["client"]
    amuf = env_setup["amuf"]
    otro_socio = env_setup["otro_socio"]
    tasa_amuf = env_setup["tasa_amuf"]
    h_admin = _auth_headers(env_setup["admin"])
    h_com_a = _auth_headers(env_setup["comerc_a"])

    # 1. _serialize_gasto_socio normaliza 'None' a cadena vacía
    otro_socio.cuit = "None"
    tasa_amuf.gasto_1_porcentaje = 0.14
    tasa_amuf.gasto_1_socio_id = otro_socio.id
    tasa_amuf.gasto_2_porcentaje = -0.01
    db.commit()

    res_tasas = client.get("/api/v1/auxiliares/tasas_y_comisiones", headers=h_com_a)
    assert res_tasas.status_code == 200
    assert res_tasas.json()[0]["gasto_1_socio"]["cuit"] == ""

    # 2. ensure_tasas_comisiones_schema normaliza porcentajes negativos en DB a 0
    ensure_tasas_comisiones_schema(db.get_bind())
    db.expire_all()
    db.refresh(tasa_amuf)
    assert float(tasa_amuf.gasto_2_porcentaje) == 0.0

    # 3. POST /api/v1/auxiliares/tasas_y_comisiones rechaza porcentajes negativos con 400
    bad_payload = {
        "fecha": date.today().isoformat(),
        "estado": "ACTIVA",
        "socio_originador_id": amuf.id,
        "socio_intermediario_id": amuf.id,
        "plazo": 12,
        "gracia": 2,
        "tna_c_iva": 0.60,
        "gasto_1_porcentaje": 0.14,
        "gasto_2_porcentaje": -0.01,
        "porcentaje_sellado": 0.0,
    }
    res_bad = client.post("/api/v1/auxiliares/tasas_y_comisiones", json=bad_payload, headers=h_admin)
    assert res_bad.status_code == 400
    assert "negativos" in res_bad.json()["detail"].lower()


def test_external_supervisors_can_edit_credit_and_client_across_all_pre_approval_states(env_setup):
    db = env_setup["db"]
    client = env_setup["client"]
    amuf = env_setup["amuf"]
    otro_socio = env_setup["otro_socio"]
    tasa_amuf = env_setup["tasa_amuf"]
    tasa_otro = env_setup["tasa_otro"]
    cli = env_setup["cli"]
    cli_otro = env_setup["cli_otro"]

    h_com_a = _auth_headers(env_setup["comerc_a"])
    h_com_b = _auth_headers(env_setup["comerc_b"])
    h_ana = _auth_headers(env_setup["analista_ext"])
    h_ger_ext = _auth_headers(env_setup["gerente_ext"])
    h_ofi = _auth_headers(env_setup["oficial"])

    # Crédito originado por Comercializador A sobre cli/amuf
    cred_id = _create_external_credit(client, h_com_a, cli.cuil, amuf.id, tasa_amuf.id, capital=30000.0).json()["credito_id"]
    _upload_doc(client, h_com_a, cred_id, filename="legajo_base.pdf", es_legajo_firmado=True)
    cred = db.query(Credito).filter_by(id=cred_id).first()

    # 1. ANALISTA_EXTERNO y GERENTE_EXTERNO pueden editar crédito y cliente en todos los estados pre-aprobación sin cuotas
    pre_approval_cases = [
        (EstadoCredito.CARGANDO, h_ana, 31000.0, 7, "Avellaneda", "ana1@cli.com"),
        (EstadoCredito.PENDIENTE_ANALISIS, h_ger_ext, 32000.0, 8, "Quilmes", "ger1@cli.com"),
        (EstadoCredito.OBSERVADO, h_ana, 33000.0, 9, "Lanús", "ana2@cli.com"),
        (EstadoCredito.ANALIZADO, h_ger_ext, 34000.0, 10, "Banfield", "ger2@cli.com"),
        (EstadoCredito.FIRMADO, h_ana, 35000.0, 11, "Lomas", "ana3@cli.com"),
    ]

    for estado, headers, new_cap, new_plazo, new_loc, new_mail in pre_approval_cases:
        cred.estado = estado
        db.commit()

        res_cli = client.put(
            f"/api/v1/clientes/{cli.cuil}",
            json={
                "cuil": cli.cuil,
                "documento": cli.documento,
                "apellido": cli.apellido,
                "nombre": cli.nombre,
                "localidad": new_loc,
                "mail": new_mail,
                "empleador_id": env_setup["emp_amuf"].id,
                "id_provincia": 1,
                "id_nacionalidad": 1,
            },
            headers=headers,
        )
        assert res_cli.status_code == 200, f"Client edit failed in {estado.value}: {res_cli.text}"

        res_cred = client.put(
            f"/api/v1/creditos/{cred_id}/solicitud",
            json={
                "capital": new_cap,
                "plazo": new_plazo,
                "tna_c_iva": 0.62,
                "dia_vencimiento": 20,
                "id_externo": f"EXT-{estado.value}",
                "transferencias": [
                    {
                        "cbu": "0110599520000001234567",
                        "monto": new_cap,
                        "cuit": cli.cuil,
                        "razon_social": "Cliente Editado",
                    }
                ],
            },
            headers=headers,
        )
        assert res_cred.status_code == 200, f"Credit edit failed in {estado.value}: {res_cred.text}"
        assert res_cred.json()["estado"] == estado.value

        db.expire_all()
        refreshed_cred = db.query(Credito).filter_by(id=cred_id).first()
        refreshed_cli = db.query(Cliente).filter_by(cuil=cli.cuil).first()
        assert float(refreshed_cred.capital) == new_cap
        assert refreshed_cred.plazo == new_plazo
        assert float(refreshed_cred.tna_c_iva) == pytest.approx(0.62)
        assert refreshed_cred.dia_vencimiento == 20
        assert refreshed_cred.id_externo == f"EXT-{estado.value}"
        assert refreshed_cred.estado == estado
        assert refreshed_cred.creado_por_usuario_id == env_setup["comerc_a"].id
        assert refreshed_cred.comercializador_id == env_setup["com_a"].id
        assert refreshed_cli.localidad == new_loc
        assert refreshed_cli.mail == new_mail
        cred = refreshed_cred

    # 2. Roles internos de escritura también pueden editar estados pre-aprobación sin cuotas (ej. PENDIENTE_ANALISIS, ANALIZADO, FIRMADO)
    for estado in (EstadoCredito.PENDIENTE_ANALISIS, EstadoCredito.ANALIZADO, EstadoCredito.FIRMADO):
        cred.estado = estado
        db.commit()
        res_int = client.put(
            f"/api/v1/creditos/{cred_id}/solicitud",
            json={"capital": 36000.0},
            headers=h_ofi,
        )
        assert res_int.status_code == 200
        assert res_int.json()["estado"] == estado.value

    # 3. COMERCIALIZADOR conserva restricción: solo propio CARGANDO y OBSERVADO; 403 en PENDIENTE_ANALISIS, ANALIZADO, FIRMADO y CARGANDO ajeno
    cred.estado = EstadoCredito.CARGANDO
    db.commit()
    assert client.put(f"/api/v1/creditos/{cred_id}/solicitud", json={"capital": 37000.0}, headers=h_com_a).status_code == 200
    assert client.put(f"/api/v1/creditos/{cred_id}/solicitud", json={"capital": 37000.0}, headers=h_com_b).status_code == 403

    cred.estado = EstadoCredito.OBSERVADO
    db.commit()
    assert client.put(f"/api/v1/creditos/{cred_id}/solicitud", json={"capital": 37500.0}, headers=h_com_a).status_code == 200

    for blocked_for_com in (EstadoCredito.PENDIENTE_ANALISIS, EstadoCredito.ANALIZADO, EstadoCredito.FIRMADO):
        cred.estado = blocked_for_com
        db.commit()
        assert client.put(f"/api/v1/creditos/{cred_id}/solicitud", json={"capital": 38000.0}, headers=h_com_a).status_code == 403

    # 4. Estados posteriores a la aprobación, rechazados, históricos o FIRMADO con cuotas quedan bloqueados (403 externos, 400 internos)
    for terminal_estado in (
        EstadoCredito.APROBADO,
        EstadoCredito.ACTIVO,
        EstadoCredito.RECHAZADO,
        EstadoCredito.CANCELADO,
        EstadoCredito.MOROSO,
    ):
        cred.estado = terminal_estado
        db.commit()
        assert client.put(f"/api/v1/creditos/{cred_id}/solicitud", json={"capital": 39000.0}, headers=h_ana).status_code == 403
        assert client.put(f"/api/v1/creditos/{cred_id}/solicitud", json={"capital": 39000.0}, headers=h_ger_ext).status_code == 403
        assert client.put(f"/api/v1/creditos/{cred_id}/solicitud", json={"capital": 39000.0}, headers=h_ofi).status_code == 400

    # FIRMADO pero con cuotas ya generadas -> bloqueado
    cred.estado = EstadoCredito.FIRMADO
    db.add(
        Cuota(
            credito_id=cred.id,
            nro_cuota=1,
            fecha_vencimiento=date.today() + timedelta(days=30),
            capital=5000.0,
            interes=500.0,
            iva=105.0,
            estado=EstadoCuota.PENDIENTE,
        )
    )
    db.commit()
    assert client.put(f"/api/v1/creditos/{cred_id}/solicitud", json={"capital": 39500.0}, headers=h_ana).status_code == 403
    assert client.put(f"/api/v1/creditos/{cred_id}/solicitud", json={"capital": 39500.0}, headers=h_ger_ext).status_code == 403
    assert client.put(f"/api/v1/creditos/{cred_id}/solicitud", json={"capital": 39500.0}, headers=h_ofi).status_code == 400

    # 5. Crédito fuera de alcance (otro socio) -> 403 para Analista Externo y Gerente Externo
    res_other = _create_external_credit(client, h_ofi, cli_otro.cuil, otro_socio.id, tasa_otro.id, capital=25000.0)
    assert res_other.status_code == 200
    other_cred = db.query(Credito).filter_by(id=res_other.json()["credito_id"]).first()
    other_cred.estado = EstadoCredito.PENDIENTE_ANALISIS
    db.commit()
    assert client.put(f"/api/v1/creditos/{other_cred.id}/solicitud", json={"capital": 26000.0}, headers=h_ana).status_code == 403
    assert client.put(f"/api/v1/creditos/{other_cred.id}/solicitud", json={"capital": 26000.0}, headers=h_ger_ext).status_code == 403


def test_historial_creditos_and_cuota_afectable_exclude_credito_id(env_setup):
    db = env_setup["db"]
    client = env_setup["client"]
    amuf = env_setup["amuf"]
    tasa_amuf = env_setup["tasa_amuf"]
    cli = env_setup["cli"]

    h_com_a = _auth_headers(env_setup["comerc_a"])
    h_ana = _auth_headers(env_setup["analista_ext"])
    h_ofi = _auth_headers(env_setup["oficial"])

    periodo = date.today().replace(day=1)
    db.add(ReglasPerfilTransaccional(
        id_socio_comercial=amuf.id,
        sueldo_tipo=TipoSueldo.neto,
        cupo=0.30,
        cap_min=1000.0,
        cap_max=200000.0,
    ))
    db.add(PerfilTransaccional(
        cuil_cliente=cli.cuil,
        periodo=periodo,
        ingreso_bruto=80000.0,
        ingreso_neto=50000.0,
        asignacion_familiar=0.0,
        horas_extras=0.0,
        vacaciones=0.0,
        descuentos_voluntarios=0.0,
        otros=0.0,
    ))
    db.commit()

    cap_base = client.get(f"/api/v1/clientes/{cli.cuil}/cuota_afectable?socio_id={amuf.id}", headers=h_ana).json()
    assert cap_base["cupo"] == pytest.approx(15000.0, rel=1e-3)

    # Crédito 1 (pre-aprobación OBSERVADO) + Crédito 2 (pre-aprobación PENDIENTE_ANALISIS) + Crédito 3 (APROBADO)
    c1_id = _create_external_credit(client, h_com_a, cli.cuil, amuf.id, tasa_amuf.id, capital=40000.0).json()["credito_id"]
    cred1 = db.query(Credito).filter_by(id=c1_id).first()
    cred1.estado = EstadoCredito.OBSERVADO
    db.commit()

    cap_only_c1 = client.get(f"/api/v1/clientes/{cli.cuil}/cuota_afectable?socio_id={amuf.id}", headers=h_ana).json()
    assert cap_only_c1["cupo"] < cap_base["cupo"]

    # Al excluir c1_id cuando es el único trámite pre-aprobación, el cupo vuelve al valor base
    cap_excl_c1_solo = client.get(
        f"/api/v1/clientes/{cli.cuil}/cuota_afectable?socio_id={amuf.id}&exclude_credito_id={c1_id}",
        headers=h_ana,
    ).json()
    assert cap_excl_c1_solo["cupo"] == pytest.approx(cap_base["cupo"], rel=1e-5)

    c2_id = _create_external_credit(client, h_com_a, cli.cuil, amuf.id, tasa_amuf.id, capital=30000.0).json()["credito_id"]
    cred2 = db.query(Credito).filter_by(id=c2_id).first()
    cred2.estado = EstadoCredito.PENDIENTE_ANALISIS
    db.commit()

    c3_id = _create_external_credit(client, h_ofi, cli.cuil, amuf.id, tasa_amuf.id, capital=20000.0).json()["credito_id"]

    # 1. Historial sin filtro devuelve los 3 créditos
    hist_all = client.get(f"/api/v1/clientes/{cli.cuil}/historial-creditos", headers=h_ana)
    assert hist_all.status_code == 200
    assert hist_all.json()["total"] == 3
    assert {item["id"] for item in hist_all.json()["items"]} == {c1_id, c2_id, c3_id}

    # 2. Historial con exclude_credito_id=c1_id omite c1_id en items y total, conservando c2_id y c3_id
    hist_excl = client.get(
        f"/api/v1/clientes/{cli.cuil}/historial-creditos?exclude_credito_id={c1_id}",
        headers=h_ana,
    )
    assert hist_excl.status_code == 200
    assert hist_excl.json()["total"] == 2
    assert {item["id"] for item in hist_excl.json()["items"]} == {c2_id, c3_id}

    # 3. cuota_afectable sin exclude_credito_id descuenta c1 y c2; con exclude_credito_id=c1_id solo descuenta c2
    cap_both = client.get(f"/api/v1/clientes/{cli.cuil}/cuota_afectable?socio_id={amuf.id}", headers=h_ana).json()
    cap_excl_c1 = client.get(
        f"/api/v1/clientes/{cli.cuil}/cuota_afectable?socio_id={amuf.id}&exclude_credito_id={c1_id}",
        headers=h_ana,
    ).json()
    cap_excl_c2 = client.get(
        f"/api/v1/clientes/{cli.cuil}/cuota_afectable?socio_id={amuf.id}&exclude_credito_id={c2_id}",
        headers=h_ana,
    ).json()

    assert cap_both["cupo"] < cap_excl_c1["cupo"] < cap_base["cupo"]
    assert cap_excl_c2["cupo"] == pytest.approx(cap_only_c1["cupo"], rel=1e-5)
    assert cap_excl_c1["maximos"][0]["cap_neto_max"] > cap_both["maximos"][0]["cap_neto_max"]
