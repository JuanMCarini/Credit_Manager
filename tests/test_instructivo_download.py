import pytest
from fastapi.testclient import TestClient

from src.api.dependencies.auth import create_access_token, get_password_hash
from src.api.main import app
from src.api.routes import system as system_routes
from src.database.connection import get_db
from src.database.models.auth import (
    ModoAlcanceExternoEnum,
    Rol,
    TipoRolEnum,
    Usuario,
)


@pytest.fixture
def api_client(db_session):
    def override_get_db():
        try:
            yield db_session
        finally:
            pass

    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app) as client:
        yield client
    app.dependency_overrides.clear()


def _create_user_with_token(db_session, email: str, rol_enum: TipoRolEnum) -> str:
    rol = db_session.query(Rol).filter(Rol.nombre == rol_enum).first()
    if not rol:
        rol = Rol(nombre=rol_enum)
        db_session.add(rol)
        db_session.flush()

    modo = (
        ModoAlcanceExternoEnum.PROPIO
        if rol_enum == TipoRolEnum.COMERCIALIZADOR
        else None
    )
    user = Usuario(
        email=email,
        hashed_password=get_password_hash("TestPass123!"),
        nombre_completo=f"Usuario {rol_enum.value}",
        is_active=True,
        rol_id=rol.id,
        modo_alcance=modo,
    )
    db_session.add(user)
    db_session.commit()
    return create_access_token({"sub": user.email})


def test_instructivo_requires_authentication(api_client):
    res = api_client.get("/api/v1/system/instructivo")
    assert res.status_code == 401


def test_instructivo_externo_requires_authentication(api_client):
    res = api_client.get("/api/v1/system/instructivo-externo")
    assert res.status_code == 401


@pytest.mark.parametrize(
    "rol_enum",
    [
        TipoRolEnum.COMERCIALIZADOR,
        TipoRolEnum.ANALISTA_EXTERNO,
        TipoRolEnum.GERENTE_EXTERNO,
        TipoRolEnum.ADMINISTRADOR,
        TipoRolEnum.OPERADOR_INVERSIONES,
        TipoRolEnum.AUDITOR,
    ],
)
def test_instructivo_externo_download_allowed_for_external_and_internal_roles(
    api_client, db_session, tmp_path, monkeypatch, rol_enum
):
    dummy_external_pdf = tmp_path / "Instructivo_Externo.pdf"
    external_bytes = b"%PDF-1.4\n%test-instructivo-externo\n%%EOF"
    dummy_external_pdf.write_bytes(external_bytes)
    monkeypatch.setattr(
        system_routes, "INSTRUCTIVO_EXTERNO_PDF_PATH", dummy_external_pdf
    )

    token = _create_user_with_token(
        db_session, f"{rol_enum.name.lower()}_ext@test.com", rol_enum
    )
    res = api_client.get(
        "/api/v1/system/instructivo-externo",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert res.status_code == 200
    assert res.headers["content-type"].startswith("application/pdf")
    assert "Instructivo_Externo_Credit_Manager.pdf" in res.headers.get(
        "content-disposition", ""
    )
    assert res.content.startswith(b"%PDF-")
    assert res.content == external_bytes


def test_instructivo_externo_returns_404_when_missing(
    api_client, db_session, tmp_path, monkeypatch
):
    missing_pdf = tmp_path / "missing_externo.pdf"
    monkeypatch.setattr(system_routes, "INSTRUCTIVO_EXTERNO_PDF_PATH", missing_pdf)
    monkeypatch.setattr(
        system_routes, "INSTRUCTIVO_EXTERNO_FALLBACK_PDF_PATH", missing_pdf
    )

    token = _create_user_with_token(
        db_session, "comercializador_missing@test.com", TipoRolEnum.COMERCIALIZADOR
    )
    res = api_client.get(
        "/api/v1/system/instructivo-externo",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert res.status_code == 404
    assert res.json().get("detail") == "Instructivo externo no encontrado."


@pytest.mark.parametrize(
    "rol_enum",
    [
        TipoRolEnum.COMERCIALIZADOR,
        TipoRolEnum.ANALISTA_EXTERNO,
        TipoRolEnum.GERENTE_EXTERNO,
    ],
)
def test_instructivo_externo_real_file_download_for_external_roles(
    api_client, db_session, rol_enum
):
    real_pdf_path = system_routes.INSTRUCTIVO_EXTERNO_PDF_PATH
    assert real_pdf_path.is_file(), f"No existe el PDF externo real en {real_pdf_path}"

    token = _create_user_with_token(
        db_session, f"{rol_enum.name.lower()}_real@test.com", rol_enum
    )
    res = api_client.get(
        "/api/v1/system/instructivo-externo",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert res.status_code == 200
    assert res.headers["content-type"].startswith("application/pdf")
    assert "Instructivo_Externo_Credit_Manager.pdf" in res.headers.get(
        "content-disposition", ""
    )
    assert res.content.startswith(b"%PDF-")
    assert res.content == real_pdf_path.read_bytes()


@pytest.mark.parametrize(
    "rol_enum",
    [
        TipoRolEnum.ADMINISTRADOR,
        TipoRolEnum.OPERADOR_INVERSIONES,
        TipoRolEnum.AUDITOR,
    ],
)
def test_instructivo_dispatches_internal_manual_for_internal_roles(
    api_client, db_session, tmp_path, monkeypatch, rol_enum
):
    internal_pdf = tmp_path / "Instructivo.pdf"
    external_pdf = tmp_path / "Instructivo_Externo.pdf"
    internal_bytes = b"%PDF-1.4\n%INTERNAL_MANUAL_CONTENT\n%%EOF"
    external_bytes = b"%PDF-1.4\n%EXTERNAL_MANUAL_CONTENT\n%%EOF"
    internal_pdf.write_bytes(internal_bytes)
    external_pdf.write_bytes(external_bytes)

    monkeypatch.setattr(system_routes, "INSTRUCTIVO_PDF_PATH", internal_pdf)
    monkeypatch.setattr(system_routes, "INSTRUCTIVO_EXTERNO_PDF_PATH", external_pdf)

    token = _create_user_with_token(
        db_session, f"{rol_enum.name.lower()}_int@test.com", rol_enum
    )
    res = api_client.get(
        "/api/v1/system/instructivo",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert res.status_code == 200
    assert res.headers["content-type"].startswith("application/pdf")
    assert "Instructivo_Credit_Manager.pdf" in res.headers.get(
        "content-disposition", ""
    )
    assert res.content == internal_bytes
    assert b"EXTERNAL_MANUAL_CONTENT" not in res.content


@pytest.mark.parametrize(
    "rol_enum",
    [
        TipoRolEnum.COMERCIALIZADOR,
        TipoRolEnum.ANALISTA_EXTERNO,
        TipoRolEnum.GERENTE_EXTERNO,
    ],
)
def test_instructivo_dispatches_external_manual_never_internal_for_external_roles(
    api_client, db_session, tmp_path, monkeypatch, rol_enum
):
    internal_pdf = tmp_path / "Instructivo.pdf"
    external_pdf = tmp_path / "Instructivo_Externo.pdf"
    internal_bytes = b"%PDF-1.4\n%INTERNAL_MANUAL_SECRET\n%%EOF"
    external_bytes = b"%PDF-1.4\n%EXTERNAL_MANUAL_SAFE\n%%EOF"
    internal_pdf.write_bytes(internal_bytes)
    external_pdf.write_bytes(external_bytes)

    monkeypatch.setattr(system_routes, "INSTRUCTIVO_PDF_PATH", internal_pdf)
    monkeypatch.setattr(system_routes, "INSTRUCTIVO_EXTERNO_PDF_PATH", external_pdf)

    token = _create_user_with_token(
        db_session, f"{rol_enum.name.lower()}_dispatch@test.com", rol_enum
    )
    res = api_client.get(
        "/api/v1/system/instructivo",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert res.status_code == 200
    assert res.headers["content-type"].startswith("application/pdf")
    assert "Instructivo_Externo_Credit_Manager.pdf" in res.headers.get(
        "content-disposition", ""
    )
    assert res.content == external_bytes
    assert b"INTERNAL_MANUAL_SECRET" not in res.content


def test_instructivo_returns_404_when_missing(
    api_client, db_session, tmp_path, monkeypatch
):
    missing_pdf = tmp_path / "missing.pdf"
    monkeypatch.setattr(system_routes, "INSTRUCTIVO_PDF_PATH", missing_pdf)
    monkeypatch.setattr(system_routes, "INSTRUCTIVO_FALLBACK_PDF_PATH", missing_pdf)

    token = _create_user_with_token(
        db_session, "admin_missing@test.com", TipoRolEnum.ADMINISTRADOR
    )
    res = api_client.get(
        "/api/v1/system/instructivo",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert res.status_code == 404
