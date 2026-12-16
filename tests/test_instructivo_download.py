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


@pytest.mark.parametrize(
    "rol_enum",
    [
        TipoRolEnum.ADMINISTRADOR,
        TipoRolEnum.OPERADOR_INVERSIONES,
        TipoRolEnum.AUDITOR,
        TipoRolEnum.COMERCIALIZADOR,
        TipoRolEnum.ANALISTA_EXTERNO,
        TipoRolEnum.GERENTE_EXTERNO,
    ],
)
def test_instructivo_download_allowed_for_all_authenticated_roles(
    api_client, db_session, tmp_path, monkeypatch, rol_enum
):
    dummy_pdf = tmp_path / "Instructivo.pdf"
    dummy_pdf.write_bytes(b"%PDF-1.4\n%test-instructivo\n%%EOF")
    monkeypatch.setattr(system_routes, "INSTRUCTIVO_PDF_PATH", dummy_pdf)

    token = _create_user_with_token(
        db_session, f"{rol_enum.name.lower()}@test.com", rol_enum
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
    assert res.content.startswith(b"%PDF-")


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
