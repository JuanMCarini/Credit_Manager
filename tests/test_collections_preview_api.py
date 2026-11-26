import io
from datetime import date
from types import SimpleNamespace

import pandas as pd
import pytest
from fastapi import HTTPException, UploadFile

from src.api.dependencies.auth import create_access_token, enforce_rbac
from src.api.main import app
from src.api.routes.cobranzas import (
    get_procesos,
    previsualizar_cobranza_individual,
    previsualizar_cobranza_masiva,
    previsualizar_cobranza_recurso,
    procesar_cobranza_individual,
    procesar_cobranza_recurso,
    update_proceso,
)
from src.api.schemas.cobranzas import (
    CobranzaIndividual,
    CobranzaPreviewResponse,
    CobranzaRecurso,
    ProcesoUpdate,
)
from src.database.models import (
    AnticiposSinAplicar,
    Cartera,
    Cliente,
    Cobranza,
    Credito,
    Cuota,
    EstadoCartera,
    EstadoCuota,
    HistorialEstadoCliente,
    HistorialEstadoCredito,
    Proceso,
    TipoCobranzaEnum,
    TipoCredito,
    TipoOperacionCartera,
)
from src.database.models.auth import RegistroAuditoria, Rol, TipoRolEnum, Usuario


def _run_coro_sync(coro):
    """Ejecuta una corrutina sin depender de socketpair de asyncio en Windows."""
    try:
        while True:
            coro.send(None)
    except StopIteration as stop:
        return stop.value


def _make_fake_request(
    method: str,
    path: str,
    token: str | None = None,
    json_body: dict | None = None,
):
    raw_headers = {}
    if token:
        raw_headers["authorization"] = f"Bearer {token}"
    if json_body is not None:
        raw_headers["content-type"] = "application/json"

    class _Headers:
        def get(self, key: str, default=None):
            return raw_headers.get(key.lower(), default)

    async def _json():
        if json_body is None:
            raise ValueError("No JSON body")
        return json_body

    return SimpleNamespace(
        method=method,
        url=SimpleNamespace(path=path),
        headers=_Headers(),
        cookies={},
        query_params={},
        client=SimpleNamespace(host="127.0.0.1"),
        json=_json,
    )


def _create_user_with_role(db_session, email: str, rol_enum: TipoRolEnum) -> Usuario:
    rol = db_session.query(Rol).filter(Rol.nombre == rol_enum).first()
    if not rol:
        rol = Rol(nombre=rol_enum, descripcion=rol_enum.value)
        db_session.add(rol)
        db_session.flush()
    user = db_session.query(Usuario).filter(Usuario.email == email).first()
    if not user:
        user = Usuario(
            email=email,
            hashed_password="hashed_password_placeholder",
            nombre_completo=f"Usuario {rol_enum.value}",
            rol_id=rol.id,
            is_active=True,
        )
        db_session.add(user)
        db_session.commit()
        db_session.refresh(user)
    return user


def _snapshot_full_db(db_session):
    cuotas = db_session.query(Cuota).order_by(Cuota.id).all()
    creditos = db_session.query(Credito).order_by(Credito.id).all()
    return {
        "procesos": db_session.query(Proceso).count(),
        "cobranzas": db_session.query(Cobranza).count(),
        "creditos": len(creditos),
        "cuotas": len(cuotas),
        "anticipos": db_session.query(AnticiposSinAplicar).count(),
        "auditoria": db_session.query(RegistroAuditoria).count(),
        "hist_credito": db_session.query(HistorialEstadoCredito).count(),
        "hist_cliente": db_session.query(HistorialEstadoCliente).count(),
        "cuotas_estados": [
            (
                c.id,
                c.estado.value if hasattr(c.estado, "value") else str(c.estado),
            )
            for c in cuotas
        ],
        "creditos_estados": [
            (
                cr.id,
                cr.estado.value if hasattr(cr.estado, "value") else str(cr.estado),
            )
            for cr in creditos
        ],
    }


def _create_credito(
    db_session,
    cliente: Cliente,
    cartera: Cartera | None,
    id_externo: str = "EXT-API-1",
) -> Credito:
    credito = Credito(
        cliente_cuil=cliente.cuil,
        cartera_id=cartera.id if cartera else None,
        id_externo=id_externo,
        capital=1000.00,
        tna_c_iva=0.60,
        plazo=2,
        fecha_emision=date(2026, 5, 10),
        tipo_credito=TipoCredito.FRANCES,
        dia_vencimiento=28,
    )
    db_session.add(credito)
    db_session.flush()

    c1 = Cuota(
        credito_id=credito.id,
        nro_cuota=1,
        fecha_vencimiento=date(2026, 6, 28),
        capital=100.00,
        interes=20.00,
        iva=4.20,
        estado=EstadoCuota.PENDIENTE,
    )
    c2 = Cuota(
        credito_id=credito.id,
        nro_cuota=2,
        fecha_vencimiento=date(2026, 7, 28),
        capital=105.00,
        interes=15.00,
        iva=3.15,
        estado=EstadoCuota.PENDIENTE,
    )
    db_session.add_all([c1, c2])
    db_session.commit()
    return credito


def _make_excel_bytes(rows: list[list]) -> bytes:
    buf = io.BytesIO()
    df = pd.DataFrame(rows, columns=["ID", "Monto"])
    df.to_excel(buf, index=False)
    return buf.getvalue()


def test_preview_endpoints_registered_in_openapi():
    spec = app.openapi()
    paths = spec["paths"]
    for endpoint in (
        "/api/v1/cobranzas/individual/preview",
        "/api/v1/cobranzas/masiva/preview",
        "/api/v1/cobranzas/recurso/preview",
    ):
        assert endpoint in paths
        assert "post" in paths[endpoint]
        schema_ref = paths[endpoint]["post"]["responses"]["200"]["content"]["application/json"]["schema"]["$ref"]
        assert schema_ref.endswith("/CobranzaPreviewResponse")


def test_preview_endpoints_require_auth_and_enforce_rbac_without_audit_logs(db_session):
    preview_paths = [
        "/api/v1/cobranzas/individual/preview",
        "/api/v1/cobranzas/masiva/preview",
        "/api/v1/cobranzas/recurso/preview",
    ]

    # 1. Sin token -> 401
    for p in preview_paths:
        with pytest.raises(HTTPException) as exc_401:
            _run_coro_sync(enforce_rbac(_make_fake_request("POST", p), db=db_session))
        assert exc_401.value.status_code == 401

    # 2. Roles permitidos -> autorizados y cero filas en RegistroAuditoria
    allowed_roles = [
        TipoRolEnum.ADMINISTRADOR,
        TipoRolEnum.GERENTE,
        TipoRolEnum.OPERADOR_COBRANZAS,
    ]
    for rol_enum in allowed_roles:
        user = _create_user_with_role(
            db_session, f"{rol_enum.name.lower()}@test.com", rol_enum
        )
        token = create_access_token({"sub": user.email})
        audit_before = db_session.query(RegistroAuditoria).count()
        for p in preview_paths:
            res_user = _run_coro_sync(
                enforce_rbac(
                    _make_fake_request("POST", p, token=token, json_body={}),
                    db=db_session,
                )
            )
            assert res_user.id == user.id
        assert db_session.query(RegistroAuditoria).count() == audit_before

    # 3. Roles restringidos -> 403
    denied_roles = [
        TipoRolEnum.AUDITOR,
        TipoRolEnum.OFICIAL_CREDITO,
        TipoRolEnum.RESPONSABLE_FINANZAS,
        TipoRolEnum.OPERADOR_INVERSIONES,
    ]
    for rol_enum in denied_roles:
        user = _create_user_with_role(
            db_session, f"denied_{rol_enum.name.lower()}@test.com", rol_enum
        )
        token = create_access_token({"sub": user.email})
        for p in preview_paths:
            with pytest.raises(HTTPException) as exc_403:
                _run_coro_sync(
                    enforce_rbac(
                        _make_fake_request("POST", p, token=token, json_body={}),
                        db=db_session,
                    )
                )
            assert exc_403.value.status_code == 403


def test_preview_individual_api_contract_zero_db_mutation_and_confirm_parity(
    db_session, dummy_cliente, dummy_socio
):
    cartera = Cartera(
        nombre="Cartera API Test",
        fecha_compra=date(2026, 5, 1),
        socio_id=dummy_socio.id,
        iva=True,
        recurso=False,
        tna_descuento=0.45,
        tipo_operacion=TipoOperacionCartera.COMPRA,
        estado=EstadoCartera.COMPRADA,
    )
    db_session.add(cartera)
    db_session.commit()

    credito = _create_credito(db_session, dummy_cliente, cartera)
    operador = _create_user_with_role(
        db_session, "op_ind_preview@test.com", TipoRolEnum.OPERADOR_COBRANZAS
    )
    token = create_access_token({"sub": operador.email})

    payload_dict = {
        "identificador": "CREDITO_ID",
        "id_val": str(credito.id),
        "monto": 124.20,
        "fecha_pago": "2026-06-28",
        "fecha_corte": None,
        "anticipada": False,
        "tipo_cobranza": "AJUSTE",
    }

    snap_before = _snapshot_full_db(db_session)

    # RBAC + controlador preview (cero auditoría y cero BD)
    auth_user = _run_coro_sync(
        enforce_rbac(
            _make_fake_request(
                "POST",
                "/api/v1/cobranzas/individual/preview",
                token=token,
                json_body=payload_dict,
            ),
            db=db_session,
        )
    )
    assert auth_user.id == operador.id

    datos = CobranzaIndividual(**payload_dict)
    raw_prev = previsualizar_cobranza_individual(
        datos=datos, db=db_session, current_user=operador
    )
    assert _snapshot_full_db(db_session) == snap_before

    validated = CobranzaPreviewResponse.model_validate(raw_prev)
    assert validated.modalidad == "INDIVIDUAL"
    assert validated.puede_confirmar is True
    assert validated.filas[0].tipo_cobranza == TipoCobranzaEnum.AJUSTE.value

    # Confirmación real
    req = _make_fake_request("POST", "/api/v1/cobranzas/individual", token=token)
    res_conf = procesar_cobranza_individual(
        request=req, datos=datos, db=db_session, current_user=operador
    )
    assert res_conf["status"] == "success"

    cobr = db_session.query(Cobranza).one()
    assert cobr.tipo_cobranza == TipoCobranzaEnum.AJUSTE
    assert float(cobr.capital) == validated.filas[0].capital
    assert float(cobr.interes) == validated.filas[0].interes
    assert float(cobr.iva) == validated.filas[0].iva


def test_preview_masiva_api_valid_errors_and_bad_magic_bytes(
    db_session, dummy_cliente, dummy_socio
):
    cartera = Cartera(
        nombre="Cartera Masiva API",
        fecha_compra=date(2026, 5, 1),
        socio_id=dummy_socio.id,
        iva=True,
        recurso=False,
        tna_descuento=0.45,
        tipo_operacion=TipoOperacionCartera.COMPRA,
        estado=EstadoCartera.COMPRADA,
    )
    db_session.add(cartera)
    db_session.commit()

    credito = _create_credito(db_session, dummy_cliente, cartera, id_externo="EXT-M-API")
    operador = _create_user_with_role(
        db_session, "op_mas_preview@test.com", TipoRolEnum.OPERADOR_COBRANZAS
    )
    token = create_access_token({"sub": operador.email})

    valid_bytes = _make_excel_bytes([[credito.id, 124.20]])
    mixed_bytes = _make_excel_bytes([[credito.id, 124.20], [99999, 50.00]])
    fake_bytes = b"not an excel file at all"

    snap_before = _snapshot_full_db(db_session)

    # RBAC check sin auditoría
    _run_coro_sync(
        enforce_rbac(
            _make_fake_request("POST", "/api/v1/cobranzas/masiva/preview", token=token),
            db=db_session,
        )
    )

    # 1. Excel válido -> puede_confirmar=True
    up_ok = UploadFile(filename="ok.xlsx", file=io.BytesIO(valid_bytes))
    raw_ok = previsualizar_cobranza_masiva(
        identificador="CREDITO_ID",
        id_column="A",
        amount_column="B",
        fecha_pago=date(2026, 6, 28),
        fecha_corte=date(2026, 6, 28),
        anticipada=False,
        file=up_ok,
        db=db_session,
        current_user=operador,
    )
    prev_ok = CobranzaPreviewResponse.model_validate(raw_ok)
    assert prev_ok.puede_confirmar is True
    assert _snapshot_full_db(db_session) == snap_before

    # 2. Excel con errores -> puede_confirmar=False y errores detallados
    up_err = UploadFile(filename="mixed.xlsx", file=io.BytesIO(mixed_bytes))
    raw_err = previsualizar_cobranza_masiva(
        identificador="CREDITO_ID",
        id_column="A",
        amount_column="B",
        fecha_pago=date(2026, 6, 28),
        fecha_corte=date(2026, 6, 28),
        anticipada=False,
        file=up_err,
        db=db_session,
        current_user=operador,
    )
    prev_err = CobranzaPreviewResponse.model_validate(raw_err)
    assert prev_err.puede_confirmar is False
    assert len(prev_err.errores) == 1
    assert _snapshot_full_db(db_session) == snap_before

    # 3. Magic bytes inválidos -> HTTP 400
    up_bad = UploadFile(filename="fake.xlsx", file=io.BytesIO(fake_bytes))
    with pytest.raises(HTTPException) as exc_bad:
        previsualizar_cobranza_masiva(
            identificador="CREDITO_ID",
            id_column="A",
            amount_column="B",
            fecha_pago=date(2026, 6, 28),
            fecha_corte=date(2026, 6, 28),
            anticipada=False,
            file=up_bad,
            db=db_session,
            current_user=operador,
        )
    assert exc_bad.value.status_code == 400
    assert _snapshot_full_db(db_session) == snap_before


def test_preview_recurso_api_contract_and_zero_db_mutation(
    db_session, dummy_cliente, dummy_socio, dummy_cartera
):
    dummy_cartera.estado = EstadoCartera.COMPRADA
    db_session.commit()
    _create_credito(db_session, dummy_cliente, dummy_cartera, id_externo="EXT-REC-API")
    operador = _create_user_with_role(
        db_session, "op_rec_preview@test.com", TipoRolEnum.OPERADOR_COBRANZAS
    )
    token = create_access_token({"sub": operador.email})

    payload_dict = {
        "identificador": "PROVEEDOR_CUIT",
        "id_val": dummy_socio.cuit,
        "monto": 150.00,
        "fecha_pago": "2026-06-28",
    }

    snap_before = _snapshot_full_db(db_session)

    _run_coro_sync(
        enforce_rbac(
            _make_fake_request(
                "POST",
                "/api/v1/cobranzas/recurso/preview",
                token=token,
                json_body=payload_dict,
            ),
            db=db_session,
        )
    )

    raw_rec = previsualizar_cobranza_recurso(
        datos=CobranzaRecurso(**payload_dict), db=db_session, current_user=operador
    )
    validated = CobranzaPreviewResponse.model_validate(raw_rec)

    assert _snapshot_full_db(db_session) == snap_before
    assert validated.modalidad == "RECURSO"
    assert validated.puede_confirmar is True
    assert validated.recurso_info is not None
    assert validated.recurso_info.total_aplicado_cuotas == 124.20
    assert validated.recurso_info.sobrante == 25.80
    assert validated.recurso_info.anticipos_actualizado == 25.80


def test_preview_individual_api_cartera_recurso_confirm_parity(
    db_session, dummy_cliente, dummy_cartera
):
    dummy_cartera.estado = EstadoCartera.COMPRADA
    db_session.commit()
    credito = _create_credito(db_session, dummy_cliente, dummy_cartera, id_externo="EXT-IND-REC")
    operador = _create_user_with_role(
        db_session, "op_ind_rec@test.com", TipoRolEnum.OPERADOR_COBRANZAS
    )
    token = create_access_token({"sub": operador.email})

    datos = CobranzaIndividual(
        identificador="CREDITO_ID",
        id_val=str(credito.id),
        monto=124.20,
        fecha_pago=date(2026, 6, 28),
        anticipada=False,
        tipo_cobranza="COMUN",
    )

    snap_before = _snapshot_full_db(db_session)
    raw_prev = previsualizar_cobranza_individual(
        datos=datos, db=db_session, current_user=operador
    )
    assert _snapshot_full_db(db_session) == snap_before
    validated = CobranzaPreviewResponse.model_validate(raw_prev)
    assert validated.filas[0].tipo_cobranza == TipoCobranzaEnum.RECURSO.value

    req = _make_fake_request("POST", "/api/v1/cobranzas/individual", token=token)
    res_conf = procesar_cobranza_individual(
        request=req, datos=datos, db=db_session, current_user=operador
    )
    assert res_conf["status"] == "success"
    cobr = db_session.query(Cobranza).one()
    assert cobr.tipo_cobranza == TipoCobranzaEnum.RECURSO
    assert float(cobr.capital + cobr.interes + cobr.iva) == validated.filas[0].total


def test_preview_masiva_api_mixed_signs_returns_400(
    db_session, dummy_cliente, dummy_socio
):
    cartera = Cartera(
        nombre="Cartera Mixed Signs",
        fecha_compra=date(2026, 5, 1),
        socio_id=dummy_socio.id,
        iva=True,
        recurso=False,
        tna_descuento=0.45,
        tipo_operacion=TipoOperacionCartera.COMPRA,
        estado=EstadoCartera.COMPRADA,
    )
    db_session.add(cartera)
    db_session.commit()
    credito = _create_credito(db_session, dummy_cliente, cartera, id_externo="EXT-MS")
    operador = _create_user_with_role(
        db_session, "op_mas_mixed@test.com", TipoRolEnum.OPERADOR_COBRANZAS
    )

    mixed_sign_bytes = _make_excel_bytes([[credito.id, 100.00], [99999, -50.00]])
    snap_before = _snapshot_full_db(db_session)
    up = UploadFile(filename="mixed_signs.xlsx", file=io.BytesIO(mixed_sign_bytes))

    with pytest.raises(HTTPException) as exc_400:
        previsualizar_cobranza_masiva(
            identificador="CREDITO_ID",
            id_column="A",
            amount_column="B",
            fecha_pago=date(2026, 6, 28),
            fecha_corte=date(2026, 6, 28),
            anticipada=False,
            file=up,
            db=db_session,
            current_user=operador,
        )
    assert exc_400.value.status_code == 400
    assert _snapshot_full_db(db_session) == snap_before


def test_preview_recurso_api_cartera_id_and_pending_returns_400(
    db_session, dummy_cliente, dummy_socio, dummy_cartera
):
    dummy_cartera.estado = EstadoCartera.COMPRADA
    db_session.commit()
    _create_credito(db_session, dummy_cliente, dummy_cartera, id_externo="EXT-REC-CID")
    operador = _create_user_with_role(
        db_session, "op_rec_cid@test.com", TipoRolEnum.OPERADOR_COBRANZAS
    )

    snap_before = _snapshot_full_db(db_session)
    raw_ok = previsualizar_cobranza_recurso(
        datos=CobranzaRecurso(
            identificador="CARTERA_ID",
            id_val=str(dummy_cartera.id),
            monto=124.20,
            fecha_pago=date(2026, 6, 28),
        ),
        db=db_session,
        current_user=operador,
    )
    validated = CobranzaPreviewResponse.model_validate(raw_ok)
    assert _snapshot_full_db(db_session) == snap_before
    assert validated.recurso_info.cartera_nombre == dummy_cartera.nombre
    assert validated.recurso_info.total_aplicado_cuotas == 124.20

    # Cartera PENDIENTE -> HTTP 400
    cartera_pend = Cartera(
        nombre="Cartera Pendiente API",
        fecha_compra=date(2026, 5, 1),
        socio_id=dummy_socio.id,
        iva=True,
        recurso=True,
        tna_descuento=0.45,
        tipo_operacion=TipoOperacionCartera.COMPRA,
        estado=EstadoCartera.PENDIENTE,
    )
    db_session.add(cartera_pend)
    db_session.commit()

    with pytest.raises(HTTPException) as exc_400:
        previsualizar_cobranza_recurso(
            datos=CobranzaRecurso(
                identificador="CARTERA_ID",
                id_val=str(cartera_pend.id),
                monto=100.00,
                fecha_pago=date(2026, 6, 28),
            ),
            db=db_session,
            current_user=operador,
        )
    assert exc_400.value.status_code == 400


def test_recurso_proceso_descripcion_shows_socio_razon_social(
    db_session, dummy_cliente, dummy_socio, dummy_cartera
):
    from src.database.models.creditos.cobranzas import EstadoProcesoEnum, TipoProcesoEnum

    dummy_cartera.estado = EstadoCartera.COMPRADA
    db_session.commit()
    _create_credito(db_session, dummy_cliente, dummy_cartera, id_externo="EXT-REC-DESC-1")
    _create_credito(db_session, dummy_cliente, dummy_cartera, id_externo="EXT-REC-DESC-2")
    operador = _create_user_with_role(
        db_session, "op_rec_desc@test.com", TipoRolEnum.OPERADOR_COBRANZAS
    )
    token = create_access_token({"sub": operador.email})
    req = _make_fake_request("POST", "/api/v1/cobranzas/recurso", token=token)

    # 1. Nuevo proceso RECURSO por PROVEEDOR_CUIT guarda y expone razon_social
    res_cuit = procesar_cobranza_recurso(
        request=req,
        datos=CobranzaRecurso(
            identificador="PROVEEDOR_CUIT",
            id_val=dummy_socio.cuit,
            monto=248.40,
            fecha_pago=date(2026, 6, 28),
        ),
        db=db_session,
        current_user=operador,
    )
    proc_cuit = db_session.get(Proceso, res_cuit["proceso_id"])
    assert proc_cuit.tipo == TipoProcesoEnum.RECURSO
    assert proc_cuit.descripcion == dummy_socio.razon_social

    # 2. Nuevo proceso RECURSO por CARTERA_ID guarda y expone razon_social
    res_cartera = procesar_cobranza_recurso(
        request=req,
        datos=CobranzaRecurso(
            identificador="CARTERA_ID",
            id_val=str(dummy_cartera.id),
            monto=246.30,
            fecha_pago=date(2026, 7, 28),
        ),
        db=db_session,
        current_user=operador,
    )
    proc_cartera = db_session.get(Proceso, res_cartera["proceso_id"])
    assert proc_cartera.tipo == TipoProcesoEnum.RECURSO
    assert proc_cartera.descripcion == dummy_socio.razon_social

    # 3. Procesos históricos RECURSO con formato legacy ("PROVEEDOR_CUIT: ...", "CARTERA_ID: ...")
    proc_legacy_cuit = Proceso(
        tipo=TipoProcesoEnum.RECURSO.value,
        estado=EstadoProcesoEnum.COMPLETADO.value,
        descripcion=f"PROVEEDOR_CUIT: {dummy_socio.cuit}",
    )
    proc_legacy_cartera = Proceso(
        tipo=TipoProcesoEnum.RECURSO.value,
        estado=EstadoProcesoEnum.COMPLETADO.value,
        descripcion=f"CARTERA_ID: {dummy_cartera.id}",
    )
    db_session.add_all([proc_legacy_cuit, proc_legacy_cartera])
    db_session.commit()

    # Simular que proc_cuit también tenía descripción legacy en BD (con cobranzas asociadas)
    proc_cuit.descripcion = f"PROVEEDOR_CUIT: {dummy_socio.cuit}"
    db_session.commit()

    listado = {item["ID"]: item for item in get_procesos(db=db_session)}
    assert listado[proc_cuit.id]["Descripción"] == dummy_socio.razon_social
    assert listado[proc_cartera.id]["Descripción"] == dummy_socio.razon_social
    assert listado[proc_legacy_cuit.id]["Descripción"] == dummy_socio.razon_social
    assert listado[proc_legacy_cartera.id]["Descripción"] == dummy_socio.razon_social

    # 4. Si el usuario edita manualmente la descripción, se respeta su observación
    update_proceso(
        proceso_id=proc_cuit.id,
        data=ProcesoUpdate(estado="COMPLETADO", descripcion="Observación manual del lote"),
        db=db_session,
    )
    listado_editado = {item["ID"]: item for item in get_procesos(db=db_session)}
    assert listado_editado[proc_cuit.id]["Descripción"] == "Observación manual del lote"
