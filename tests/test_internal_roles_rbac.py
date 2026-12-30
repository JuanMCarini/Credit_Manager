import pytest
from fastapi import HTTPException
from starlette.requests import Request

from src.api.dependencies.auth import create_access_token, enforce_rbac
from src.api.routes.cobranzas import delete_proceso, update_proceso
from src.api.schemas.cobranzas import ProcesoUpdate
from src.database.models.auth import Rol, TipoRolEnum, Usuario
from src.database.models.creditos.cobranzas import (
    EstadoProcesoEnum,
    Proceso,
    TipoProcesoEnum,
)


def _make_request(method: str, path: str, token: str) -> Request:
    headers = [(b"authorization", f"Bearer {token}".encode("utf-8"))]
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


def _create_user(db_session, email: str, rol_enum: TipoRolEnum) -> tuple[Usuario, str]:
    rol = db_session.query(Rol).filter(Rol.nombre == rol_enum).first()
    if not rol:
        rol = Rol(nombre=rol_enum)
        db_session.add(rol)
        db_session.flush()
    user = Usuario(
        email=email,
        hashed_password="hashed_password_placeholder",
        nombre_completo=f"User {rol_enum.name}",
        rol_id=rol.id,
        is_active=True,
    )
    db_session.add(user)
    db_session.commit()
    db_session.refresh(user)
    token = create_access_token({"sub": user.email})
    return user, token


def _assert_allowed(db_session, method: str, path: str, token: str, expected_user: Usuario):
    res = _run_coro_sync(enforce_rbac(_make_request(method, path, token), db=db_session))
    assert res is not None and res.id == expected_user.id, f"Expected allow on {method} {path}"


def _assert_forbidden(db_session, method: str, path: str, token: str):
    with pytest.raises(HTTPException) as exc:
        _run_coro_sync(enforce_rbac(_make_request(method, path, token), db=db_session))
    assert exc.value.status_code == 403, f"Expected 403 on {method} {path}, got {exc.value.status_code}"


def test_oficial_credito_strict_rbac(db_session):
    user, tok = _create_user(db_session, "oficial_strict@test.com", TipoRolEnum.OFICIAL_CREDITO)

    for method, path in [
        ("GET", "/api/v1/clientes"),
        ("GET", "/api/v1/clientes/20123456789/cuenta_corriente"),
        ("GET", "/api/v1/creditos"),
        ("GET", "/api/v1/creditos/simular-cuotas"),
        ("GET", "/api/v1/reports/balances"),
        ("GET", "/api/v1/reports/balances/excel"),
        ("GET", "/api/v1/auxiliares/socios"),
        ("POST", "/api/v1/auxiliares/socios/data"),
        ("GET", "/api/v1/uploads/legajos/legajo_1.pdf"),
        ("GET", "/api/v1/system/modules"),
        ("GET", "/api/v1/system/instructivo"),
        ("POST", "/api/v1/clientes"),
        ("PUT", "/api/v1/clientes/20123456789"),
        ("POST", "/api/v1/creditos/originacion"),
        ("POST", "/api/v1/creditos/procesos/upload-batch"),
        ("POST", "/api/v1/creditos/10/penalty"),
        ("POST", "/api/v1/papeleria/generar_por_credito/10"),
    ]:
        _assert_allowed(db_session, method, path, tok, user)

    for method, path in [
        ("GET", "/api/v1/cobranzas"),
        ("GET", "/api/v1/procesos"),
        ("GET", "/api/v1/carteras"),
        ("GET", "/api/v1/liquidaciones"),
        ("GET", "/api/v1/facturacion/pendientes"),
        ("GET", "/api/v1/bcra/export"),
        ("GET", "/api/v1/reports/uif/excel"),
        ("GET", "/api/v1/reports/esp"),
        ("GET", "/api/v1/reports/cobranzas/evolution"),
        ("GET", "/api/v1/papeleria/"),
        ("GET", "/api/cheques"),
        ("GET", "/api/v1/inversores"),
        ("GET", "/api/finanzas/bancos"),
        ("GET", "/api/usuarios"),
        ("GET", "/api/v1/system/arca/status"),
        ("POST", "/api/v1/cobranzas/individual"),
        ("DELETE", "/api/v1/cobranzas/5"),
        ("POST", "/api/v1/papeleria/upload"),
        ("DELETE", "/api/v1/papeleria/1"),
        ("POST", "/api/v1/papeleria/generar_por_cartera/1"),
        ("POST", "/api/v1/auxiliares/socios"),
    ]:
        _assert_forbidden(db_session, method, path, tok)


def test_operador_cobranzas_strict_rbac(db_session):
    user, tok = _create_user(db_session, "cobranzas_strict@test.com", TipoRolEnum.OPERADOR_COBRANZAS)

    for method, path in [
        ("GET", "/api/v1/cobranzas"),
        ("GET", "/api/v1/procesos"),
        ("GET", "/api/v1/liquidaciones"),
        ("GET", "/api/v1/liquidaciones/compradores"),
        ("GET", "/api/v1/clientes"),
        ("GET", "/api/v1/clientes/20123456789/cuenta_corriente"),
        ("GET", "/api/v1/creditos"),
        ("GET", "/api/v1/carteras"),
        ("GET", "/api/v1/reports/balances"),
        ("GET", "/api/v1/auxiliares/socios"),
        ("GET", "/api/v1/system/modules"),
        ("POST", "/api/v1/cobranzas/individual"),
        ("POST", "/api/v1/cobranzas/masiva"),
        ("POST", "/api/v1/procesos/5/revertir"),
        ("POST", "/api/v1/liquidaciones/preview"),
        ("POST", "/api/v1/liquidaciones/procesar"),
        ("POST", "/api/v1/procesos/5/liquidaciones/pagar"),
    ]:
        _assert_allowed(db_session, method, path, tok, user)

    for method, path in [
        ("GET", "/api/v1/facturacion/pendientes"),
        ("GET", "/api/v1/bcra/export"),
        ("GET", "/api/v1/reports/uif/excel"),
        ("GET", "/api/v1/reports/esp"),
        ("GET", "/api/v1/reports/cobranzas/evolution"),
        ("GET", "/api/v1/papeleria/"),
        ("GET", "/api/cheques"),
        ("GET", "/api/v1/inversores"),
        ("GET", "/api/finanzas/bancos"),
        ("GET", "/api/usuarios"),
        ("GET", "/api/v1/system/arca/status"),
        ("POST", "/api/v1/clientes"),
        ("PUT", "/api/v1/clientes/20123456789"),
        ("POST", "/api/v1/creditos/originacion"),
        ("POST", "/api/v1/creditos/procesos/upload-batch"),
        ("POST", "/api/v1/creditos/10/penalty"),
        ("POST", "/api/v1/carteras/venta"),
        ("POST", "/api/v1/auxiliares/socios"),
    ]:
        _assert_forbidden(db_session, method, path, tok)


def test_operador_inversiones_strict_rbac(db_session):
    user, tok = _create_user(db_session, "inversiones_strict@test.com", TipoRolEnum.OPERADOR_INVERSIONES)

    for method, path in [
        ("GET", "/api/v1/inversores"),
        ("GET", "/api/v1/inversores/cuentas"),
        ("GET", "/api/v1/inversores/series"),
        ("GET", "/api/v1/inversores/movimientos"),
        ("GET", "/api/v1/auxiliares/comisiones_deuda"),
        ("GET", "/api/v1/system/modules"),
        ("POST", "/api/v1/inversores"),
        ("POST", "/api/v1/inversores/movimientos"),
    ]:
        _assert_allowed(db_session, method, path, tok, user)

    for method, path in [
        ("GET", "/api/v1/clientes"),
        ("GET", "/api/v1/creditos"),
        ("GET", "/api/v1/cobranzas"),
        ("GET", "/api/v1/carteras"),
        ("GET", "/api/v1/reports/balances"),
        ("GET", "/api/v1/reports/uif/excel"),
        ("GET", "/api/v1/reports/esp"),
        ("GET", "/api/finanzas/bancos"),
        ("GET", "/api/finanzas/cuentas"),
        ("GET", "/api/cheques"),
        ("GET", "/api/v1/system/arca/status"),
        ("POST", "/api/v1/auxiliares/comisiones_deuda"),
        ("POST", "/api/finanzas/bancos"),
        ("POST", "/api/v1/clientes"),
    ]:
        _assert_forbidden(db_session, method, path, tok)


def test_responsable_finanzas_strict_rbac_and_proceso_isolation(db_session):
    fin_user, fin_tok = _create_user(db_session, "finanzas_strict@test.com", TipoRolEnum.RESPONSABLE_FINANZAS)
    cobr_user, _ = _create_user(db_session, "cobr_proc@test.com", TipoRolEnum.OPERADOR_COBRANZAS)

    for method, path in [
        ("GET", "/api/finanzas/bancos"),
        ("GET", "/api/finanzas/comprobantes"),
        ("GET", "/api/finanzas/posicion-iva"),
        ("GET", "/api/finanzas/posicion-iibb"),
        ("GET", "/api/cheques"),
        ("GET", "/api/v1/facturacion/pendientes"),
        ("GET", "/api/v1/carteras"),
        ("GET", "/api/v1/liquidaciones"),
        ("GET", "/api/v1/procesos"),
        ("GET", "/api/v1/inversores"),
        ("GET", "/api/v1/reports/balances"),
        ("GET", "/api/v1/reports/esp"),
        ("GET", "/api/v1/reports/uif/excel"),
        ("GET", "/api/v1/auxiliares/socios"),
        ("GET", "/api/v1/system/arca/status"),
        ("GET", "/api/v1/system/modules"),
        ("POST", "/api/finanzas/bancos"),
        ("POST", "/api/finanzas/comprobantes"),
        ("POST", "/api/cheques/operadores"),
        ("POST", "/api/v1/facturacion/procesar"),
        ("POST", "/api/v1/carteras/venta"),
        ("POST", "/api/v1/liquidaciones/procesar"),
        ("POST", "/api/v1/procesos/1/liquidaciones/pagar"),
        ("POST", "/api/v1/papeleria/generar_por_cartera/1"),
    ]:
        _assert_allowed(db_session, method, path, fin_tok, fin_user)

    for method, path in [
        ("GET", "/api/v1/clientes"),
        ("GET", "/api/v1/creditos"),
        ("GET", "/api/v1/cobranzas"),
        ("GET", "/api/v1/bcra/export"),
        ("GET", "/api/v1/papeleria/"),
        ("GET", "/api/usuarios"),
        ("POST", "/api/v1/inversores"),
        ("POST", "/api/v1/auxiliares/socios"),
        ("POST", "/api/v1/papeleria/upload"),
        ("POST", "/api/v1/papeleria/generar_por_credito/1"),
        ("PUT", "/api/v1/system/arca/config"),
    ]:
        _assert_forbidden(db_session, method, path, fin_tok)

    # Aislamiento en /api/v1/procesos: Finanzas puede eliminar procesos de liquidación,
    # pero NO editar ni eliminar procesos de cobranza.
    proc_cobr = Proceso(
        tipo=TipoProcesoEnum.MASIVO_CSV,
        estado=EstadoProcesoEnum.FALLIDO,
        descripcion="Lote cobranza fallido",
    )
    proc_liq = Proceso(
        tipo=TipoProcesoEnum.LIQUIDACIONES_MASIVAS,
        estado=EstadoProcesoEnum.PENDIENTE,
        descripcion="Liquidación pendiente",
    )
    db_session.add_all([proc_cobr, proc_liq])
    db_session.commit()

    with pytest.raises(HTTPException) as exc_upd:
        update_proceso(
            proceso_id=proc_cobr.id,
            data=ProcesoUpdate(descripcion="Intento Finanzas"),
            db=db_session,
            current_user=fin_user,
        )
    assert exc_upd.value.status_code == 403

    with pytest.raises(HTTPException) as exc_del:
        delete_proceso(proceso_id=proc_cobr.id, db=db_session, current_user=fin_user)
    assert exc_del.value.status_code == 403

    # Finanzas SÍ puede eliminar proceso de liquidación pendiente
    res_liq = delete_proceso(proceso_id=proc_liq.id, db=db_session, current_user=fin_user)
    assert res_liq["status"] == "success"

    # Operador de Cobranzas SÍ puede editar y eliminar proceso de cobranza fallido vacío
    res_cobr_upd = update_proceso(
        proceso_id=proc_cobr.id,
        data=ProcesoUpdate(descripcion="Editado por Cobranzas"),
        db=db_session,
        current_user=cobr_user,
    )
    assert res_cobr_upd["status"] == "success"
    res_cobr_del = delete_proceso(proceso_id=proc_cobr.id, db=db_session, current_user=cobr_user)
    assert res_cobr_del["status"] == "success"


def test_auditor_gerente_admin_internal_hierarchy(db_session):
    auditor, aud_tok = _create_user(db_session, "auditor_int@test.com", TipoRolEnum.AUDITOR)
    gerente, ger_tok = _create_user(db_session, "gerente_int@test.com", TipoRolEnum.GERENTE)
    admin, adm_tok = _create_user(db_session, "admin_int@test.com", TipoRolEnum.ADMINISTRADOR)

    # Auditor: lectura global permitida, usuarios y toda escritura bloqueados
    _assert_allowed(db_session, "GET", "/api/v1/clientes", aud_tok, auditor)
    _assert_allowed(db_session, "GET", "/api/finanzas/bancos", aud_tok, auditor)
    _assert_allowed(db_session, "GET", "/api/v1/bcra/export", aud_tok, auditor)
    _assert_allowed(db_session, "GET", "/api/v1/system/arca/status", aud_tok, auditor)
    _assert_forbidden(db_session, "GET", "/api/usuarios", aud_tok)
    _assert_forbidden(db_session, "GET", "/api/usuarios/roles", aud_tok)
    _assert_forbidden(db_session, "GET", "/api/usuarios/organigrama", aud_tok)
    _assert_forbidden(db_session, "GET", "/api/usuarios/1/auditoria", aud_tok)
    _assert_forbidden(db_session, "GET", "/api/v1/system/arca/descargar-key", aud_tok)
    _assert_forbidden(db_session, "GET", "/api/v1/system/arca/descargar-csr", aud_tok)
    _assert_forbidden(db_session, "POST", "/api/v1/clientes", aud_tok)
    _assert_forbidden(db_session, "POST", "/api/finanzas/bancos", aud_tok)

    # Gerente: lectura/escritura operativa y gestión de usuarios, bloqueado en escritura de /api/v1/system
    _assert_allowed(db_session, "GET", "/api/usuarios", ger_tok, gerente)
    _assert_allowed(db_session, "POST", "/api/v1/clientes", ger_tok, gerente)
    _assert_allowed(db_session, "POST", "/api/finanzas/bancos", ger_tok, gerente)
    _assert_forbidden(db_session, "PUT", "/api/v1/system/modules", ger_tok)
    _assert_forbidden(db_session, "PUT", "/api/v1/system/arca/config", ger_tok)

    # Administrador: acceso total incluyendo /api/v1/system
    _assert_allowed(db_session, "PUT", "/api/v1/system/modules", adm_tok, admin)
    _assert_allowed(db_session, "PUT", "/api/v1/system/arca/config", adm_tok, admin)


def test_socio_directorio_strict_rbac(db_session):
    from src.database.models.system import ModuloSistema

    socio, tok = _create_user(db_session, "socio_dir@test.com", TipoRolEnum.SOCIO)

    # 1. Lectura total en módulos operativos, financieros, reportes, auxiliares, gobierno y sistema
    for method, path in [
        ("GET", "/api/v1/reports/balances"),
        ("GET", "/api/v1/reports/balances/excel"),
        ("GET", "/api/v1/reports/esp"),
        ("GET", "/api/v1/reports/cobranzas/evolution"),
        ("GET", "/api/v1/reports/uif/excel"),
        ("GET", "/api/v1/bcra/export"),
        ("GET", "/api/v1/bcra/excel"),
        ("GET", "/api/v1/creditos/simular-cuotas"),
        ("GET", "/api/v1/clientes"),
        ("GET", "/api/v1/clientes/20123456789/cuenta_corriente"),
        ("GET", "/api/v1/creditos"),
        ("GET", "/api/v1/creditos/10/documentos/1/download"),
        ("GET", "/api/v1/cobranzas"),
        ("GET", "/api/v1/procesos"),
        ("GET", "/api/v1/facturacion/pendientes"),
        ("GET", "/api/v1/facturacion/lotes"),
        ("GET", "/api/v1/facturacion/lotes/activo"),
        ("GET", "/api/v1/facturacion/lotes/1"),
        ("GET", "/api/v1/carteras"),
        ("GET", "/api/v1/carteras/1/export"),
        ("GET", "/api/v1/carteras/1/legajos/export"),
        ("GET", "/api/v1/carteras/compra/1/preview"),
        ("GET", "/api/v1/carteras/1/documentos/2/download"),
        ("GET", "/api/v1/liquidaciones"),
        ("GET", "/api/cheques"),
        ("GET", "/api/v1/inversores"),
        ("GET", "/api/v1/inversores/cuentas"),
        ("GET", "/api/v1/inversores/series"),
        ("GET", "/api/v1/inversores/movimientos"),
        ("GET", "/api/finanzas/bancos"),
        ("GET", "/api/finanzas/comprobantes"),
        ("GET", "/api/finanzas/posicion-iva"),
        ("GET", "/api/finanzas/posicion-iibb"),
        ("GET", "/api/v1/papeleria/"),
        ("GET", "/api/v1/papeleria/download/plantilla.docx"),
        ("GET", "/api/v1/auxiliares/socios"),
        ("GET", "/api/v1/uploads/legajos/legajo_1.pdf"),
        ("GET", "/api/usuarios"),
        ("GET", "/api/usuarios/roles"),
        ("GET", "/api/usuarios/organigrama"),
        ("GET", "/api/usuarios/1/auditoria"),
        ("GET", "/api/v1/system/company"),
        ("GET", "/api/v1/system/modules"),
        ("GET", "/api/v1/system/arca/status"),
        ("GET", "/api/v1/system/instructivo"),
        # Excepciones exactas de no-GET
        ("POST", "/api/auth/refresh"),
        ("POST", "/api/auth/logout"),
        ("PUT", "/api/usuarios/me/password"),
        ("POST", "/api/v1/auxiliares/socios/data"),
        ("POST", "/api/v1/auxiliares/bancos/data"),
    ]:
        _assert_allowed(db_session, method, path, tok, socio)

    # 2. Cero escritura y bloqueo estricto de claves/CSR ARCA y métodos no exentos
    for method, path in [
        ("GET", "/api/v1/system/arca/descargar-key"),
        ("GET", "/api/v1/system/arca/descargar-csr"),
        ("POST", "/api/v1/system/arca/generar-csr"),
        ("POST", "/api/v1/system/arca/subir-certificado"),
        ("PUT", "/api/v1/system/arca/config"),
        ("POST", "/api/v1/system/arca/probar-conexion"),
        ("POST", "/api/v1/system/arca/reconciliar-contingencia"),
        ("PUT", "/api/v1/system/modules"),
        ("PUT", "/api/v1/system/company"),
        ("POST", "/api/v1/system/logo"),
        ("POST", "/api/v1/system/favicon"),
        ("POST", "/api/v1/system/sync-states"),
        ("POST", "/api/v1/system/actualizar_estados"),
        ("POST", "/api/v1/system/repet/sync"),
        ("POST", "/api/v1/system/arca/status"),
        ("POST", "/api/usuarios"),
        ("PUT", "/api/usuarios/1"),
        ("PUT", "/api/usuarios/1/password"),
        ("DELETE", "/api/usuarios/1"),
        ("POST", "/api/usuarios/me/password"),
        ("DELETE", "/api/usuarios/me/password"),
        ("GET", "/api/auth/refresh"),
        ("GET", "/api/auth/logout"),
        ("POST", "/api/v1/clientes"),
        ("PUT", "/api/v1/clientes/20123456789"),
        ("DELETE", "/api/v1/clientes/20123456789"),
        ("POST", "/api/v1/creditos/originacion"),
        ("PATCH", "/api/v1/creditos/10/estado"),
        ("POST", "/api/v1/creditos/10/penalty"),
        ("POST", "/api/v1/cobranzas/individual"),
        ("DELETE", "/api/v1/cobranzas/5"),
        ("POST", "/api/v1/facturacion/procesar"),
        ("POST", "/api/v1/facturacion/emitir-individual"),
        ("POST", "/api/v1/facturacion/lotes/1/cancelar"),
        ("POST", "/api/v1/facturacion/anular-masivo/preview"),
        ("POST", "/api/v1/facturacion/anular-masivo"),
        ("POST", "/api/v1/carteras/venta/preview"),
        ("POST", "/api/v1/carteras/venta"),
        ("POST", "/api/v1/liquidaciones/procesar"),
        ("POST", "/api/cheques/operadores"),
        ("POST", "/api/v1/inversores"),
        ("POST", "/api/finanzas/bancos"),
        ("POST", "/api/v1/papeleria/upload"),
        ("DELETE", "/api/v1/papeleria/1"),
        ("POST", "/api/v1/auxiliares/socios"),
        ("PUT", "/api/v1/auxiliares/socios/1"),
        ("DELETE", "/api/v1/auxiliares/socios/1"),
        ("POST", "/api/v1/auxiliares/socios/data/extra"),
    ]:
        _assert_forbidden(db_session, method, path, tok)

    # 3. Respeto por desactivación de módulos
    db_session.add(ModuloSistema(codigo="cheques", nombre="Cheques", activo=False))
    db_session.commit()
    _assert_forbidden(db_session, "GET", "/api/cheques", tok)
