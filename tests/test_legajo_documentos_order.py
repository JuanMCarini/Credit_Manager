from datetime import date, datetime, timedelta
from io import BytesIO
from pypdf import PdfReader, PdfWriter
import pytest
from fastapi.testclient import TestClient

from src.api.dependencies.auth import create_access_token, get_password_hash
from src.api.main import app
from src.api.routes import creditos as creditos_routes
from src.database.connection import get_db
from src.database.models import (
    Cliente,
    Credito,
    DocumentoLegajo,
    EstadoCredito,
    ModoAlcanceExternoEnum,
    Rol,
    SocioComercial,
    TipoCredito,
    TipoRolEnum,
    Transferencia,
    Usuario,
)


def _make_pdf_bytes_with_width(width: int) -> bytes:
    writer = PdfWriter()
    writer.add_blank_page(width=width, height=200)
    buf = BytesIO()
    writer.write(buf)
    buf.seek(0)
    return buf.read()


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
    socios: list[SocioComercial] | None = None,
    modo_alcance: ModoAlcanceExternoEnum | None = None,
) -> Usuario:
    user = Usuario(
        email=email,
        hashed_password=get_password_hash("ValidPass#2026"),
        nombre_completo=email.split("@")[0],
        rol_id=roles[rol_enum].id,
        is_active=True,
        modo_alcance=modo_alcance,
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
def order_env(db_session, tmp_path, monkeypatch):
    legajos_dir = tmp_path / "legajos"
    legajos_dir.mkdir(parents=True, exist_ok=True)
    monkeypatch.setattr(creditos_routes, "UPLOAD_DIR", str(legajos_dir))

    roles = _seed_roles(db_session)

    s1 = SocioComercial(razon_social="Socio Uno", cuit="30500000001", dia_corte=28)
    s2 = SocioComercial(razon_social="Socio Dos", cuit="30500000002", dia_corte=28)
    db_session.add_all([s1, s2])
    db_session.flush()

    admin = _create_user(db_session, roles, "admin@test.com", TipoRolEnum.ADMINISTRADOR)
    cobranzas = _create_user(db_session, roles, "cobranzas@test.com", TipoRolEnum.OPERADOR_COBRANZAS)
    analista = _create_user(
        db_session,
        roles,
        "analista@ext.com",
        TipoRolEnum.ANALISTA_EXTERNO,
        socios=[s1],
        modo_alcance=ModoAlcanceExternoEnum.TODO_SOCIO,
    )
    comerc = _create_user(
        db_session,
        roles,
        "comerc@ext.com",
        TipoRolEnum.COMERCIALIZADOR,
        socios=[s1],
        modo_alcance=ModoAlcanceExternoEnum.PROPIO,
    )
    otro_analista = _create_user(
        db_session,
        roles,
        "analista2@ext.com",
        TipoRolEnum.ANALISTA_EXTERNO,
        socios=[s2],
        modo_alcance=ModoAlcanceExternoEnum.TODO_SOCIO,
    )

    cliente = Cliente(
        cuil="20123456789",
        documento="12345678",
        apellido="Gomez",
        nombre="Ana",
        fecha_nacimiento=date(1992, 5, 10),
    )
    db_session.add(cliente)
    db_session.flush()

    credito = Credito(
        cliente_cuil=cliente.cuil,
        capital=100000.0,
        tna_c_iva=0.5,
        plazo=6,
        fecha_emision=date(2026, 5, 1),
        estado=EstadoCredito.PENDIENTE_ANALISIS,
        tipo_credito=TipoCredito.FRANCES,
        socio_originador_id=s1.id,
        creado_por_usuario_id=comerc.id,
    )
    otro_credito = Credito(
        cliente_cuil=cliente.cuil,
        capital=50000.0,
        tna_c_iva=0.5,
        plazo=6,
        fecha_emision=date(2026, 5, 1),
        estado=EstadoCredito.CARGANDO,
        tipo_credito=TipoCredito.FRANCES,
        socio_originador_id=s1.id,
        creado_por_usuario_id=comerc.id,
    )
    db_session.add_all([credito, otro_credito])
    db_session.flush()

    transf = Transferencia(
        credito_id=credito.id,
        cbu="0000000000000000000001",
        monto=90000.0,
        cuit=cliente.cuil,
        razon_social="Ana Gomez",
    )
    db_session.add(transf)
    db_session.commit()

    def _override_get_db():
        try:
            yield db_session
        finally:
            pass

    app.dependency_overrides[get_db] = _override_get_db
    try:
        with TestClient(app) as client:
            yield {
                "client": client,
                "db": db_session,
                "legajos_dir": legajos_dir,
                "credito": credito,
                "otro_credito": otro_credito,
                "transf": transf,
                "admin": admin,
                "cobranzas": cobranzas,
                "analista": analista,
                "comerc": comerc,
                "otro_analista": otro_analista,
            }
    finally:
        app.dependency_overrides.clear()


def _add_doc(db, legajos_dir, credito_id, filename, width, *, transferencia_id=None, fecha_subida=None, orden=None):
    file_path = legajos_dir / f"{credito_id}_{filename}"
    file_path.write_bytes(_make_pdf_bytes_with_width(width))
    doc = DocumentoLegajo(
        credito_id=credito_id,
        nombre_archivo=filename,
        ruta_archivo=str(file_path),
        tipo_archivo="application/pdf",
        transferencia_id=transferencia_id,
        fecha_subida=fecha_subida or datetime.utcnow(),
        orden=orden,
    )
    db.add(doc)
    db.commit()
    db.refresh(doc)
    return doc


def test_default_order_and_free_reorder_persists_in_merged_pdf(order_env):
    client = order_env["client"]
    db = order_env["db"]
    legajos_dir = order_env["legajos_dir"]
    credito = order_env["credito"]
    transf = order_env["transf"]
    admin = order_env["admin"]

    t0 = datetime(2026, 5, 1, 10, 0, 0)
    doc_transf = _add_doc(
        db, legajos_dir, credito.id, "comprobante.pdf", 300,
        transferencia_id=transf.id, fecha_subida=t0,
    )
    doc_gen_1 = _add_doc(
        db, legajos_dir, credito.id, "general_1.pdf", 100,
        fecha_subida=t0 + timedelta(minutes=1),
    )
    doc_gen_2 = _add_doc(
        db, legajos_dir, credito.id, "general_2.pdf", 200,
        fecha_subida=t0 + timedelta(minutes=2),
    )

    # Orden por defecto: generales por fecha/id primero, transferencia al final
    res_list = client.get(
        f"/api/v1/creditos/{credito.id}/documentos",
        headers=_auth_headers(admin),
    )
    assert res_list.status_code == 200
    assert [d["id"] for d in res_list.json()] == [doc_gen_1.id, doc_gen_2.id, doc_transf.id]

    res_merged_default = client.get(
        f"/api/v1/creditos/{credito.id}/documentos/merged/download",
        headers=_auth_headers(admin),
    )
    assert res_merged_default.status_code == 200
    reader_default = PdfReader(BytesIO(res_merged_default.content))
    assert [int(p.mediabox.width) for p in reader_default.pages] == [100, 200, 300]

    # Reorden libre: transferencia primero, luego general_2, luego general_1
    res_reorder = client.post(
        f"/api/v1/creditos/{credito.id}/documentos/reorder",
        json={
            "documentos": [
                {"id": doc_transf.id, "orden": 0},
                {"id": doc_gen_2.id, "orden": 1},
                {"id": doc_gen_1.id, "orden": 2},
            ]
        },
        headers=_auth_headers(admin),
    )
    assert res_reorder.status_code == 200
    assert [d["id"] for d in res_reorder.json()] == [doc_transf.id, doc_gen_2.id, doc_gen_1.id]
    assert [d["orden"] for d in res_reorder.json()] == [0, 1, 2]

    res_list_after = client.get(
        f"/api/v1/creditos/{credito.id}/documentos",
        headers=_auth_headers(admin),
    )
    assert res_list_after.status_code == 200
    assert [d["id"] for d in res_list_after.json()] == [doc_transf.id, doc_gen_2.id, doc_gen_1.id]

    res_merged_reordered = client.get(
        f"/api/v1/creditos/{credito.id}/documentos/merged/download",
        headers=_auth_headers(admin),
    )
    assert res_merged_reordered.status_code == 200
    reader_reordered = PdfReader(BytesIO(res_merged_reordered.content))
    assert [int(p.mediabox.width) for p in reader_reordered.pages] == [300, 200, 100]


def test_upload_behavior_after_reorder_and_on_replace(order_env):
    client = order_env["client"]
    db = order_env["db"]
    legajos_dir = order_env["legajos_dir"]
    credito = order_env["credito"]
    otro_credito = order_env["otro_credito"]
    admin = order_env["admin"]

    # 1. Crédito sin reordenar: archivo nuevo queda con orden=None
    res_up_unreordered = client.post(
        f"/api/v1/creditos/{otro_credito.id}/documentos",
        files={"file": ("nuevo_sin_orden.pdf", _make_pdf_bytes_with_width(150), "application/pdf")},
        data={"es_legajo_firmado": "false"},
        headers=_auth_headers(admin),
    )
    assert res_up_unreordered.status_code == 200
    assert res_up_unreordered.json()["orden"] is None

    # 2. Crédito reordenado: nuevo archivo va al final (max + 1), reemplazo conserva su posición
    d1 = _add_doc(db, legajos_dir, credito.id, "doc1.pdf", 110, orden=0)
    d2 = _add_doc(db, legajos_dir, credito.id, "doc2.pdf", 220, orden=1)

    res_up_new = client.post(
        f"/api/v1/creditos/{credito.id}/documentos",
        files={"file": ("doc3.pdf", _make_pdf_bytes_with_width(330), "application/pdf")},
        data={"es_legajo_firmado": "true"},
        headers=_auth_headers(admin),
    )
    assert res_up_new.status_code == 200
    assert res_up_new.json()["orden"] == 2

    # Re-subir doc1.pdf conserva orden=0
    res_replace = client.post(
        f"/api/v1/creditos/{credito.id}/documentos",
        files={"file": ("doc1.pdf", _make_pdf_bytes_with_width(115), "application/pdf")},
        data={"es_legajo_firmado": "false"},
        headers=_auth_headers(admin),
    )
    assert res_replace.status_code == 200
    assert res_replace.json()["id"] == d1.id
    assert res_replace.json()["orden"] == 0

    res_list = client.get(
        f"/api/v1/creditos/{credito.id}/documentos",
        headers=_auth_headers(admin),
    )
    assert [d["id"] for d in res_list.json()] == [d1.id, d2.id, res_up_new.json()["id"]]


def test_reorder_validation_errors(order_env):
    client = order_env["client"]
    db = order_env["db"]
    legajos_dir = order_env["legajos_dir"]
    credito = order_env["credito"]
    otro_credito = order_env["otro_credito"]
    admin = order_env["admin"]

    d1 = _add_doc(db, legajos_dir, credito.id, "a.pdf", 100)
    d2 = _add_doc(db, legajos_dir, credito.id, "b.pdf", 200)
    d_otro = _add_doc(db, legajos_dir, otro_credito.id, "otro.pdf", 300)

    # Duplicado
    res_dup = client.post(
        f"/api/v1/creditos/{credito.id}/documentos/reorder",
        json={"documentos": [{"id": d1.id, "orden": 0}, {"id": d1.id, "orden": 1}]},
        headers=_auth_headers(admin),
    )
    assert res_dup.status_code == 400

    # Documento de otro crédito
    res_foreign = client.post(
        f"/api/v1/creditos/{credito.id}/documentos/reorder",
        json={"documentos": [{"id": d1.id, "orden": 0}, {"id": d_otro.id, "orden": 1}]},
        headers=_auth_headers(admin),
    )
    assert res_foreign.status_code == 400

    # Orden válido sigue funcionando
    res_ok = client.post(
        f"/api/v1/creditos/{credito.id}/documentos/reorder",
        json={"documentos": [{"id": d2.id, "orden": 0}, {"id": d1.id, "orden": 1}]},
        headers=_auth_headers(admin),
    )
    assert res_ok.status_code == 200


def test_reorder_permissions_by_role_and_estado(order_env):
    client = order_env["client"]
    db = order_env["db"]
    legajos_dir = order_env["legajos_dir"]
    credito = order_env["credito"]  # PENDIENTE_ANALISIS, s1, creado por comerc
    otro_credito = order_env["otro_credito"]  # CARGANDO, s1, creado por comerc
    analista = order_env["analista"]
    comerc = order_env["comerc"]
    otro_analista = order_env["otro_analista"]
    cobranzas = order_env["cobranzas"]

    d1 = _add_doc(db, legajos_dir, credito.id, "p1.pdf", 100)
    d2 = _add_doc(db, legajos_dir, credito.id, "p2.pdf", 200)
    payload_cred = {"documentos": [{"id": d2.id, "orden": 0}, {"id": d1.id, "orden": 1}]}

    # Analista Externo puede reordenar en PENDIENTE_ANALISIS y ANALIZADO
    res_analista = client.post(
        f"/api/v1/creditos/{credito.id}/documentos/reorder",
        json=payload_cred,
        headers=_auth_headers(analista),
    )
    assert res_analista.status_code == 200

    credito.estado = EstadoCredito.ANALIZADO
    db.commit()
    res_analista_analizado = client.post(
        f"/api/v1/creditos/{credito.id}/documentos/reorder",
        json={"documentos": [{"id": d1.id, "orden": 0}, {"id": d2.id, "orden": 1}]},
        headers=_auth_headers(analista),
    )
    assert res_analista_analizado.status_code == 200

    # Comercializador no puede en PENDIENTE_ANALISIS / ANALIZADO
    res_comerc_blocked = client.post(
        f"/api/v1/creditos/{credito.id}/documentos/reorder",
        json=payload_cred,
        headers=_auth_headers(comerc),
    )
    assert res_comerc_blocked.status_code == 403

    # Analista de otro socio -> 403
    res_otro_socio = client.post(
        f"/api/v1/creditos/{credito.id}/documentos/reorder",
        json=payload_cred,
        headers=_auth_headers(otro_analista),
    )
    assert res_otro_socio.status_code == 403

    # Operador de Cobranzas (sin escritura en créditos) -> 403
    res_cobranzas = client.post(
        f"/api/v1/creditos/{credito.id}/documentos/reorder",
        json=payload_cred,
        headers=_auth_headers(cobranzas),
    )
    assert res_cobranzas.status_code == 403

    # En APROBADO o ACTIVO los externos no pueden reordenar -> 403
    credito.estado = EstadoCredito.APROBADO
    db.commit()
    res_aprobado = client.post(
        f"/api/v1/creditos/{credito.id}/documentos/reorder",
        json=payload_cred,
        headers=_auth_headers(analista),
    )
    assert res_aprobado.status_code == 403

    # Comercializador creador sí puede reordenar en CARGANDO
    c1 = _add_doc(db, legajos_dir, otro_credito.id, "c1.pdf", 100)
    c2 = _add_doc(db, legajos_dir, otro_credito.id, "c2.pdf", 200)
    res_comerc_cargando = client.post(
        f"/api/v1/creditos/{otro_credito.id}/documentos/reorder",
        json={"documentos": [{"id": c2.id, "orden": 0}, {"id": c1.id, "orden": 1}]},
        headers=_auth_headers(comerc),
    )
    assert res_comerc_cargando.status_code == 200
