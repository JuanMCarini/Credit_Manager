import io
import os
import tempfile
from datetime import date

import pandas as pd
import pytest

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
from src.database.models.auth import RegistroAuditoria
from src.logic.creditos.collections import CollectionManager


def _snapshot_db(db_session):
    """Captura conteos de las 8 tablas y estados para certificar cero mutaciones tras un preview."""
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


def _create_credito_3_cuotas(
    db_session,
    cliente: Cliente,
    cartera: Cartera | None,
    id_externo: str | None = None,
    with_iva: bool = True,
) -> Credito:
    credito = Credito(
        cliente_cuil=cliente.cuil,
        cartera_id=cartera.id if cartera else None,
        id_externo=id_externo,
        capital=1000.00,
        tna_c_iva=0.60,
        plazo=3,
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
        iva=4.20 if with_iva else 0.00,
        estado=EstadoCuota.PENDIENTE,
    )
    c2 = Cuota(
        credito_id=credito.id,
        nro_cuota=2,
        fecha_vencimiento=date(2026, 7, 28),
        capital=105.00,
        interes=15.00,
        iva=3.15 if with_iva else 0.00,
        estado=EstadoCuota.PENDIENTE,
    )
    c3 = Cuota(
        credito_id=credito.id,
        nro_cuota=3,
        fecha_vencimiento=date(2026, 8, 28),
        capital=110.00,
        interes=10.00,
        iva=2.10 if with_iva else 0.00,
        estado=EstadoCuota.PENDIENTE,
    )
    db_session.add_all([c1, c2, c3])
    db_session.commit()
    return credito


@pytest.fixture
def cartera_sin_recurso(db_session, dummy_socio):
    cartera = Cartera(
        nombre="Cartera Sin Recurso IVA",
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
    return cartera


@pytest.fixture
def cartera_sin_iva(db_session, dummy_socio):
    cartera = Cartera(
        nombre="Cartera Sin IVA",
        fecha_compra=date(2026, 5, 1),
        socio_id=dummy_socio.id,
        iva=False,
        recurso=False,
        tna_descuento=0.45,
        tipo_operacion=TipoOperacionCartera.COMPRA,
        estado=EstadoCartera.COMPRADA,
    )
    db_session.add(cartera)
    db_session.commit()
    return cartera


@pytest.fixture
def credito_std(db_session, dummy_cliente, cartera_sin_recurso):
    return _create_credito_3_cuotas(
        db_session, dummy_cliente, cartera_sin_recurso, id_externo="EXT-STD-1", with_iva=True
    )


def test_preview_individual_standard_exact_and_no_db_mutation(db_session, credito_std):
    manager = CollectionManager(db_session)
    snap_before = _snapshot_db(db_session)

    preview = manager.preview_individual_payment(
        identificador="CREDITO_ID",
        id_val=credito_std.id,
        amount=124.20,
        payment_date=date(2026, 6, 28),
    )

    assert _snapshot_db(db_session) == snap_before
    assert preview["modalidad"] == "INDIVIDUAL"
    assert preview["puede_confirmar"] is True
    assert preview["errores"] == []
    assert len(preview["filas"]) == 1

    fila = preview["filas"][0]
    assert fila["nro_cuota"] == 1
    assert fila["tipo_cobranza"] == TipoCobranzaEnum.COMUN.value
    assert fila["capital"] == 100.00
    assert fila["interes"] == 20.00
    assert fila["iva"] == 4.20
    assert fila["total"] == 124.20
    assert fila["saldo_anterior_cuota"] == 124.20
    assert fila["saldo_restante_cuota"] == 0.00
    assert fila["estado_resultante_cuota"] == EstadoCuota.CANCELADA.value

    resumen = preview["resumen"]
    assert resumen["total_cobranzas"] == 124.20
    assert resumen["cuotas_a_cancelar"] == 1
    assert resumen["cuotas_pago_parcial"] == 0

    # Paridad contra persistencia real
    df_real = manager.process_standard_payment(
        identificador="CREDITO_ID",
        id_val=credito_std.id,
        amount=124.20,
        payment_date=date(2026, 6, 28),
    )
    assert round(float(df_real["Total"].sum()), 2) == resumen["total_cobranzas"]
    cobr_db = db_session.query(Cobranza).one()
    assert float(cobr_db.capital) == fila["capital"]
    assert float(cobr_db.interes) == fila["interes"]
    assert float(cobr_db.iva) == fila["iva"]


def test_preview_individual_partial_waterfall(db_session, dummy_cliente, cartera_sin_recurso, cartera_sin_iva):
    cred_iva = _create_credito_3_cuotas(db_session, dummy_cliente, cartera_sin_recurso, id_externo="EXT-P1", with_iva=True)
    manager = CollectionManager(db_session)
    snap_before = _snapshot_db(db_session)

    prev_iva = manager.preview_individual_payment(
        identificador="CREDITO_ID",
        id_val=cred_iva.id,
        amount=50.00,
        payment_date=date(2026, 6, 28),
    )
    assert _snapshot_db(db_session) == snap_before
    f1 = prev_iva["filas"][0]
    assert f1["iva"] == 4.20
    assert f1["interes"] == 20.00
    assert f1["capital"] == 25.80
    assert f1["saldo_restante_cuota"] == 74.20
    assert f1["estado_resultante_cuota"] == EstadoCuota.PENDIENTE.value

    # Sin IVA
    cliente2 = Cliente(
        cuil="20888888888",
        documento="88888888",
        apellido="Gomez",
        nombre="Ana",
        fecha_nacimiento=date(1992, 2, 2),
    )
    db_session.add(cliente2)
    db_session.commit()
    cred_no_iva = _create_credito_3_cuotas(db_session, cliente2, cartera_sin_iva, id_externo="EXT-P2", with_iva=False)
    snap_before_2 = _snapshot_db(db_session)

    prev_no_iva = manager.preview_individual_payment(
        identificador="CREDITO_ID",
        id_val=cred_no_iva.id,
        amount=50.00,
        payment_date=date(2026, 7, 5),  # posterior al 28/06 -> queda MOROSA
    )
    assert _snapshot_db(db_session) == snap_before_2
    f2 = prev_no_iva["filas"][0]
    assert f2["iva"] == 0.00
    assert f2["interes"] == 20.00
    assert f2["capital"] == 30.00
    assert f2["saldo_restante_cuota"] == 70.00
    assert f2["estado_resultante_cuota"] == EstadoCuota.MOROSA.value

    # Paridad real sin IVA
    manager.process_standard_payment(
        identificador="CREDITO_ID",
        id_val=cred_no_iva.id,
        amount=50.00,
        payment_date=date(2026, 7, 5),
    )
    cobr_no_iva = (
        db_session.query(Cobranza)
        .join(Cuota)
        .filter(Cuota.credito_id == cred_no_iva.id)
        .one()
    )
    assert float(cobr_no_iva.iva) == f2["iva"]
    assert float(cobr_no_iva.interes) == f2["interes"]
    assert float(cobr_no_iva.capital) == f2["capital"]


def test_preview_individual_overpayment_penalty_with_and_without_iva(
    db_session, dummy_cliente, cartera_sin_recurso, cartera_sin_iva
):
    cred_iva = _create_credito_3_cuotas(db_session, dummy_cliente, cartera_sin_recurso, id_externo="EXT-OV1", with_iva=True)
    manager = CollectionManager(db_session)
    snap_before = _snapshot_db(db_session)

    # Deuda total = 124.20 + 123.15 + 122.10 = 369.45. Sobrante = 30.55
    prev = manager.preview_individual_payment(
        identificador="CREDITO_ID",
        id_val=cred_iva.id,
        amount=400.00,
        payment_date=date(2026, 6, 28),
    )
    assert _snapshot_db(db_session) == snap_before
    assert prev["resumen"]["cantidad_penalties_nuevos"] == 1
    assert prev["resumen"]["monto_penalties_nuevos"] == 30.55
    assert prev["resumen"]["total_cobranzas"] == 400.00
    pen_row = [f for f in prev["filas"] if f["es_penalty_nuevo"]][0]
    assert pen_row["credito_origen_id"] == cred_iva.id
    assert pen_row["interes"] == 25.25
    assert pen_row["iva"] == 5.30

    # Paridad real con IVA=True
    manager.process_standard_payment(
        identificador="CREDITO_ID",
        id_val=cred_iva.id,
        amount=400.00,
        payment_date=date(2026, 6, 28),
    )
    pen_cred = db_session.query(Credito).filter_by(tipo_credito=TipoCredito.PENALTY.value).one()
    pen_cuota = db_session.query(Cuota).filter_by(credito_id=pen_cred.id).one()
    assert float(pen_cuota.interes) == pen_row["interes"]
    assert float(pen_cuota.iva) == pen_row["iva"]

    # Cartera con IVA=False -> penalty sin IVA
    cliente2 = Cliente(
        cuil="20777777777",
        documento="77777777",
        apellido="Lopez",
        nombre="Luis",
        fecha_nacimiento=date(1988, 3, 3),
    )
    db_session.add(cliente2)
    db_session.commit()
    cred_no_iva = _create_credito_3_cuotas(db_session, cliente2, cartera_sin_iva, id_externo="EXT-OV2", with_iva=False)
    # Deuda = 120 + 120 + 120 = 360. Sobrante = 40.00
    prev_no_iva = manager.preview_individual_payment(
        identificador="CREDITO_ID",
        id_val=cred_no_iva.id,
        amount=400.00,
        payment_date=date(2026, 6, 28),
    )
    pen_row_no_iva = [f for f in prev_no_iva["filas"] if f["es_penalty_nuevo"]][0]
    assert pen_row_no_iva["iva"] == 0.00
    assert pen_row_no_iva["interes"] == 40.00
    assert pen_row_no_iva["total"] == 40.00

    # Paridad real con IVA=False
    snap_before_no_iva = _snapshot_db(db_session)
    assert snap_before_no_iva["creditos"] == 3  # 2 originales + 1 penalty anterior
    manager.process_standard_payment(
        identificador="CREDITO_ID",
        id_val=cred_no_iva.id,
        amount=400.00,
        payment_date=date(2026, 6, 28),
    )
    pen_cred_no_iva = (
        db_session.query(Credito)
        .filter_by(cliente_cuil=cliente2.cuil, tipo_credito=TipoCredito.PENALTY.value)
        .one()
    )
    pen_cuota_no_iva = db_session.query(Cuota).filter_by(credito_id=pen_cred_no_iva.id).one()
    assert float(pen_cuota_no_iva.iva) == pen_row_no_iva["iva"]
    assert float(pen_cuota_no_iva.interes) == pen_row_no_iva["interes"]


def test_preview_individual_early_cancellation_ca_bca(db_session, credito_std):
    manager = CollectionManager(db_session)
    snap_before = _snapshot_db(db_session)

    # Cuota 1 (124.20) + Cap Cuota 2 (105) + Cap Cuota 3 (110) = 339.20
    prev = manager.preview_individual_payment(
        identificador="CREDITO_ID",
        id_val=credito_std.id,
        amount=339.20,
        payment_date=date(2026, 6, 28),
        anticipada=True,
    )
    assert _snapshot_db(db_session) == snap_before
    assert prev["resumen"]["cantidad_bonificaciones_ca"] == 2
    assert prev["resumen"]["monto_bonificaciones_ca"] == round(15.00 + 3.15 + 10.00 + 2.10, 2)
    assert prev["resumen"]["cuotas_a_cancelar"] == 3
    assert all(f["saldo_restante_cuota"] == 0.0 for f in prev["filas"])
    assert all(f["estado_resultante_cuota"] == EstadoCuota.CANCELADA.value for f in prev["filas"])

    # Paridad real
    manager.process_early_cancellation(
        identificador="CREDITO_ID",
        id_val=credito_std.id,
        amount=339.20,
        payment_date=date(2026, 6, 28),
    )
    cobr_reales = db_session.query(Cobranza).all()
    total_real_por_tipo = {}
    for c in cobr_reales:
        t = c.tipo_cobranza.value if hasattr(c.tipo_cobranza, "value") else str(c.tipo_cobranza)
        total_real_por_tipo[t] = round(total_real_por_tipo.get(t, 0.0) + float(c.capital + c.interes + c.iva), 2)

    for tipo_key, resumen_tipo in prev["resumen"]["por_tipo"].items():
        assert total_real_por_tipo[tipo_key] == resumen_tipo["total"]


def test_preview_individual_rounding_adjustment_parity(db_session, credito_std):
    manager = CollectionManager(db_session)
    snap_before = _snapshot_db(db_session)

    # Cuota 1 vale 124.20; pagamos 124.17 -> diferencia 0.03 <= 0.05 -> AJUSTE automático
    prev = manager.preview_individual_payment(
        identificador="CREDITO_ID",
        id_val=credito_std.id,
        amount=124.17,
        payment_date=date(2026, 6, 28),
    )
    assert _snapshot_db(db_session) == snap_before
    assert prev["resumen"]["cantidad_ajustes_redondeo"] == 1
    assert prev["resumen"]["monto_ajustes_redondeo"] == 0.03
    assert prev["resumen"]["cuotas_a_cancelar"] == 1

    adj_rows = [f for f in prev["filas"] if f["es_ajuste_redondeo"]]
    assert len(adj_rows) == 1
    assert adj_rows[0]["tipo_cobranza"] == TipoCobranzaEnum.AJUSTE.value
    assert adj_rows[0]["saldo_restante_cuota"] == 0.00
    assert adj_rows[0]["estado_resultante_cuota"] == EstadoCuota.CANCELADA.value

    # Paridad real
    manager.process_standard_payment(
        identificador="CREDITO_ID",
        id_val=credito_std.id,
        amount=124.17,
        payment_date=date(2026, 6, 28),
    )
    cobs = db_session.query(Cobranza).all()
    assert len(cobs) == len(prev["filas"])
    assert round(sum(float(c.capital + c.interes + c.iva) for c in cobs), 2) == prev["resumen"]["total_cobranzas"]


def test_preview_individual_tipo_override_ajuste_and_recurso(
    db_session, dummy_cliente, dummy_cartera, cartera_sin_recurso
):
    # dummy_cartera tiene recurso=True
    cred_rec = _create_credito_3_cuotas(db_session, dummy_cliente, dummy_cartera, id_externo="EXT-REC")
    manager = CollectionManager(db_session)
    snap_before = _snapshot_db(db_session)

    # 1. Con cartera recurso=True y tipo COMUN -> preview resuelve RECURSO
    prev_rec = manager.preview_individual_payment(
        identificador="CREDITO_ID",
        id_val=cred_rec.id,
        amount=124.20,
        payment_date=date(2026, 6, 28),
        tipo_cobranza="COMUN",
    )
    assert _snapshot_db(db_session) == snap_before
    assert prev_rec["filas"][0]["tipo_cobranza"] == TipoCobranzaEnum.RECURSO.value

    # 2. Con tipo_cobranza="AJUSTE" explícito
    cliente2 = Cliente(
        cuil="20666666666",
        documento="66666666",
        apellido="Diaz",
        nombre="Sol",
        fecha_nacimiento=date(1995, 4, 4),
    )
    db_session.add(cliente2)
    db_session.commit()
    cred_normal = _create_credito_3_cuotas(db_session, cliente2, cartera_sin_recurso, id_externo="EXT-AJ")
    prev_aj = manager.preview_individual_payment(
        identificador="CREDITO_ID",
        id_val=cred_normal.id,
        amount=124.20,
        payment_date=date(2026, 6, 28),
        tipo_cobranza="AJUSTE",
    )
    assert prev_aj["filas"][0]["tipo_cobranza"] == TipoCobranzaEnum.AJUSTE.value
    assert prev_aj["filas"][0]["es_ajuste_redondeo"] is False


def test_preview_massive_valid_and_canceled_credit_penalty(
    db_session, dummy_cliente, cartera_sin_recurso
):
    cred_activo = _create_credito_3_cuotas(db_session, dummy_cliente, cartera_sin_recurso, id_externo="EXT-M1")

    # Crédito ya cancelado
    cliente2 = Cliente(
        cuil="20555555555",
        documento="55555555",
        apellido="Ruiz",
        nombre="Mario",
        fecha_nacimiento=date(1985, 5, 5),
    )
    db_session.add(cliente2)
    db_session.commit()
    cred_canc = _create_credito_3_cuotas(db_session, cliente2, cartera_sin_recurso, id_externo="EXT-M2")
    manager = CollectionManager(db_session)
    manager.process_standard_payment(
        identificador="CREDITO_ID",
        id_val=cred_canc.id,
        amount=369.45,
        payment_date=date(2026, 6, 28),
    )

    buf = io.BytesIO()
    df_excel = pd.DataFrame(
        [
            [cred_activo.id, 124.20],
            [cred_canc.id, 50.00],
        ],
        columns=["ID Crédito", "Monto"],
    )
    df_excel.to_excel(buf, index=False)
    excel_bytes = buf.getvalue()

    snap_before = _snapshot_db(db_session)
    prev = manager.preview_massive_collection(
        identificador="CREDITO_ID",
        id_column="A",
        amount_column="B",
        payment_date=date(2026, 6, 28),
        vto_date=date(2026, 6, 28),
        file_bytes=excel_bytes,
        filename="lote_test.xlsx",
    )

    assert _snapshot_db(db_session) == snap_before
    assert prev["modalidad"] == "MASIVA"
    assert prev["puede_confirmar"] is True
    assert prev["errores"] == []
    assert prev["resumen"]["cantidad_filas"] == 2
    assert prev["resumen"]["cantidad_penalties_nuevos"] == 1
    assert prev["resumen"]["total_cobranzas"] == 174.20

    # Paridad real con process_massive_collection
    df_real = manager.process_massive_collection(
        identificador="CREDITO_ID",
        id_column="A",
        amount_column="B",
        payment_date=date(2026, 6, 28),
        vto_date=date(2026, 6, 28),
        file_bytes=excel_bytes,
        filename="lote_test.xlsx",
    )
    assert round(float(df_real["Total"].sum()), 2) == prev["resumen"]["total_cobranzas"]


def test_preview_massive_collects_all_errors_without_stopping(db_session, credito_std):
    fd, path = tempfile.mkstemp(suffix=".xlsx")
    os.close(fd)
    try:
        df_excel = pd.DataFrame(
            [
                [credito_std.id, 124.20],
                [99998, 40.00],
                [99999, 50.00],
            ],
            columns=["ID Crédito", "Monto"],
        )
        df_excel.to_excel(path, index=False)

        manager = CollectionManager(db_session)
        snap_before = _snapshot_db(db_session)

        prev = manager.preview_massive_collection(
            identificador="CREDITO_ID",
            id_column="A",
            amount_column="B",
            payment_date=date(2026, 6, 28),
            vto_date=date(2026, 6, 28),
            path=path,
        )

        assert _snapshot_db(db_session) == snap_before
        assert prev["puede_confirmar"] is False
        assert len(prev["errores"]) == 2
        assert {e["identificador_val"] for e in prev["errores"]} == {"99998", "99999"}
        assert len(prev["filas"]) == 1
    finally:
        if os.path.exists(path):
            os.remove(path)


def test_preview_resource_with_advances_and_zero_covered(
    db_session, dummy_cliente, dummy_socio, dummy_cartera
):
    dummy_cartera.estado = EstadoCartera.COMPRADA
    db_session.commit()

    # Credito con cuotas 124.20 (28/06), 123.15 (28/07), 122.10 (28/08)
    _create_credito_3_cuotas(db_session, dummy_cliente, dummy_cartera, id_externo="EXT-RES1")

    # Anticipo previo de 30.00
    db_session.add(AnticiposSinAplicar(fecha=date(2026, 6, 1), socio_id=dummy_socio.id, monto=30.00))
    db_session.commit()

    manager = CollectionManager(db_session)
    snap_before = _snapshot_db(db_session)

    # 1. Monto insuficiente para cubrir ni el primer vencimiento (10 + 30 = 40 < 124.20) -> 0 cuotas, puede_confirmar=True
    prev_zero = manager.preview_resource(
        identificador="PROVEEDOR_CUIT",
        id_val=dummy_socio.cuit,
        amount=10.00,
        payment_date=date(2026, 6, 28),
    )
    assert _snapshot_db(db_session) == snap_before
    assert prev_zero["modalidad"] == "RECURSO"
    assert prev_zero["puede_confirmar"] is True
    assert prev_zero["filas"] == []
    rec0 = prev_zero["recurso_info"]
    assert rec0["anticipos_previos"] == 30.00
    assert rec0["monto_disponible"] == 40.00
    assert rec0["sobrante"] == 10.00
    assert rec0["anticipos_actualizado"] == 40.00
    assert rec0["proximo_vencimiento_no_cubierto"]["fecha_vencimiento"] == "2026-06-28"
    assert rec0["proximo_vencimiento_no_cubierto"]["total_requerido"] == 124.20
    assert rec0["proximo_vencimiento_no_cubierto"]["faltante"] == 84.20

    # 2. Monto que consume parte del anticipo previo (100 + 30 = 130 >= 124.20)
    prev_use = manager.preview_resource(
        identificador="PROVEEDOR_CUIT",
        id_val=dummy_socio.cuit,
        amount=100.00,
        payment_date=date(2026, 6, 28),
    )
    assert _snapshot_db(db_session) == snap_before
    rec_use = prev_use["recurso_info"]
    assert rec_use["total_aplicado_cuotas"] == 124.20
    assert rec_use["sobrante"] == -24.20
    assert rec_use["anticipos_actualizado"] == 5.80
    assert len(rec_use["vencimientos_cubiertos"]) == 1
    assert rec_use["proximo_vencimiento_no_cubierto"]["fecha_vencimiento"] == "2026-07-28"
    assert rec_use["proximo_vencimiento_no_cubierto"]["faltante"] == 117.35

    # 3. Paridad contra process_resource
    df_real = manager.process_resource(
        identificador="PROVEEDOR_CUIT",
        id_val=dummy_socio.cuit,
        amount=100.00,
        payment_date=date(2026, 6, 28),
    )
    assert df_real.attrs["sobrante"] == rec_use["sobrante"]
    assert df_real.attrs["anticipos_actualizado"] == rec_use["anticipos_actualizado"]
    assert round(float(df_real["Total"].sum()), 2) == prev_use["resumen"]["total_cobranzas"]

    # 4. Cartera PENDIENTE debe lanzar ValueError
    cartera_pend = Cartera(
        nombre="Cartera Pendiente Recurso",
        fecha_compra=date(2026, 6, 1),
        socio_id=dummy_socio.id,
        iva=True,
        recurso=True,
        tna_descuento=0.45,
        tipo_operacion=TipoOperacionCartera.COMPRA,
        estado=EstadoCartera.PENDIENTE,
    )
    db_session.add(cartera_pend)
    db_session.commit()

    with pytest.raises(ValueError, match="PENDIENTES"):
        manager.preview_resource(
            identificador="PROVEEDOR_CUIT",
            id_val=dummy_socio.cuit,
            amount=100.00,
            payment_date=date(2026, 6, 28),
        )


def test_preview_individual_multiple_cuotas_comun_and_anticipo_parity(db_session, credito_std):
    manager = CollectionManager(db_session)
    snap_before = _snapshot_db(db_session)

    # Cuota 1 (2026-06-28) = 124.20 + parcial Cuota 2 (2026-07-28) = 50.00 -> Total 174.20
    # payment_date = 2026-07-01 -> Cuota 1 es COMUN, Cuota 2 es ANTICIPO
    prev = manager.preview_individual_payment(
        identificador="CREDITO_ID",
        id_val=credito_std.id,
        amount=174.20,
        payment_date=date(2026, 7, 1),
    )
    assert _snapshot_db(db_session) == snap_before
    assert len(prev["filas"]) == 2
    assert prev["filas"][0]["tipo_cobranza"] == TipoCobranzaEnum.COMUN.value
    assert prev["filas"][1]["tipo_cobranza"] == TipoCobranzaEnum.ANTICIPO.value
    assert prev["resumen"]["por_tipo"]["COMUN"]["total"] == 124.20
    assert prev["resumen"]["por_tipo"]["ANTICIPO"]["total"] == 50.00
    assert prev["resumen"]["cuotas_a_cancelar"] == 1
    assert prev["resumen"]["cuotas_pago_parcial"] == 1

    manager.process_standard_payment(
        identificador="CREDITO_ID",
        id_val=credito_std.id,
        amount=174.20,
        payment_date=date(2026, 7, 1),
    )
    cobs = db_session.query(Cobranza).order_by(Cobranza.id).all()
    assert len(cobs) == 2
    assert cobs[0].tipo_cobranza == TipoCobranzaEnum.COMUN
    assert cobs[1].tipo_cobranza == TipoCobranzaEnum.ANTICIPO
    assert float(cobs[0].capital + cobs[0].interes + cobs[0].iva) == prev["filas"][0]["total"]
    assert float(cobs[1].capital + cobs[1].interes + cobs[1].iva) == prev["filas"][1]["total"]


def test_preview_individual_early_cancellation_distinct_fecha_corte_and_pago(db_session, credito_std):
    manager = CollectionManager(db_session)
    snap_before = _snapshot_db(db_session)

    prev = manager.preview_individual_payment(
        identificador="CREDITO_ID",
        id_val=credito_std.id,
        amount=339.20,
        payment_date=date(2026, 7, 10),
        vto_date=date(2026, 6, 30),
        anticipada=True,
    )
    assert _snapshot_db(db_session) == snap_before
    assert prev["parametros"]["fecha_pago"] == "2026-07-10"
    assert prev["parametros"]["fecha_corte"] == "2026-06-30"
    assert prev["resumen"]["por_tipo"]["COMUN"]["total"] == 124.20
    assert prev["resumen"]["por_tipo"]["CANCELACION ANTICIPADA"]["total"] == 215.00
    assert prev["resumen"]["cantidad_bonificaciones_ca"] == 2

    df_real = manager.process_early_cancellation(
        identificador="CREDITO_ID",
        id_val=credito_std.id,
        amount=339.20,
        payment_date=date(2026, 7, 10),
        vto_date=date(2026, 6, 30),
    )
    assert round(float(df_real["Total"].sum()), 2) == prev["resumen"]["total_cobranzas"]
    cobs = db_session.query(Cobranza).all()
    assert all(c.fecha == date(2026, 7, 10) for c in cobs)


def test_preview_massive_grouped_ids_negative_amounts_and_total_row_ignored(
    db_session, dummy_cliente, cartera_sin_recurso
):
    cred1 = _create_credito_3_cuotas(db_session, dummy_cliente, cartera_sin_recurso, id_externo="EXT-MG1")

    cliente2 = Cliente(
        cuil="20444444444",
        documento="44444444",
        apellido="Vera",
        nombre="Lucia",
        fecha_nacimiento=date(1991, 6, 6),
    )
    db_session.add(cliente2)
    db_session.commit()
    cred2 = _create_credito_3_cuotas(db_session, cliente2, cartera_sin_recurso, id_externo="EXT-MG2")
    manager = CollectionManager(db_session)
    manager.process_standard_payment(
        identificador="CREDITO_ID",
        id_val=cred2.id,
        amount=369.45,
        payment_date=date(2026, 6, 28),
    )

    # IDs repetidos (-60 + -64.20 = -124.20 -> abs 124.20), fila "Total" ignorada, crédito cancelado (-50)
    buf = io.BytesIO()
    df_excel = pd.DataFrame(
        [
            [cred1.id, -60.00],
            [cred1.id, -64.20],
            [cred2.id, -50.00],
            ["Total", -174.20],
        ],
        columns=["ID", "Monto"],
    )
    df_excel.to_excel(buf, index=False)
    excel_bytes = buf.getvalue()

    snap_before = _snapshot_db(db_session)
    prev = manager.preview_massive_collection(
        identificador="CREDITO_ID",
        id_column="A",
        amount_column="B",
        payment_date=date(2026, 6, 28),
        vto_date=date(2026, 6, 28),
        file_bytes=excel_bytes,
        filename="agrupado.xlsx",
    )
    assert _snapshot_db(db_session) == snap_before
    assert prev["puede_confirmar"] is True
    assert prev["resumen"]["total_cobranzas"] == 174.20
    assert prev["resumen"]["cantidad_filas"] == 2
    assert prev["resumen"]["cantidad_penalties_nuevos"] == 1

    df_real = manager.process_massive_collection(
        identificador="CREDITO_ID",
        id_column="A",
        amount_column="B",
        payment_date=date(2026, 6, 28),
        vto_date=date(2026, 6, 28),
        file_bytes=excel_bytes,
        filename="agrupado.xlsx",
    )
    assert round(float(df_real["Total"].sum()), 2) == prev["resumen"]["total_cobranzas"]


def test_preview_massive_mixed_signs_raises_value_error(db_session, credito_std):
    buf = io.BytesIO()
    df_excel = pd.DataFrame(
        [
            [credito_std.id, 100.00],
            [99999, -50.00],
        ],
        columns=["ID", "Monto"],
    )
    df_excel.to_excel(buf, index=False)
    manager = CollectionManager(db_session)
    snap_before = _snapshot_db(db_session)

    with pytest.raises(ValueError, match="Amounts with different signs"):
        manager.preview_massive_collection(
            identificador="CREDITO_ID",
            file_bytes=buf.getvalue(),
            filename="mixto.xlsx",
        )
    assert _snapshot_db(db_session) == snap_before


def test_preview_resource_by_cartera_id_and_non_resource_rejected(
    db_session, dummy_cliente, dummy_socio, dummy_cartera, cartera_sin_recurso
):
    dummy_cartera.estado = EstadoCartera.COMPRADA
    db_session.commit()
    _create_credito_3_cuotas(db_session, dummy_cliente, dummy_cartera, id_externo="EXT-CID")
    db_session.add(AnticiposSinAplicar(fecha=date(2026, 6, 1), socio_id=dummy_socio.id, monto=20.00))
    db_session.commit()

    manager = CollectionManager(db_session)
    snap_before = _snapshot_db(db_session)

    # 1. CARTERA_ID con recurso válida
    prev = manager.preview_resource(
        identificador="CARTERA_ID",
        id_val=dummy_cartera.id,
        amount=120.00,
        payment_date=date(2026, 6, 28),
    )
    assert _snapshot_db(db_session) == snap_before
    assert prev["recurso_info"]["cartera_nombre"] == dummy_cartera.nombre
    assert prev["recurso_info"]["total_aplicado_cuotas"] == 124.20
    assert prev["recurso_info"]["sobrante"] == -4.20
    assert prev["recurso_info"]["anticipos_actualizado"] == 15.80

    # Paridad real por CARTERA_ID
    df_real = manager.process_resource(
        identificador="CARTERA_ID",
        id_val=dummy_cartera.id,
        amount=120.00,
        payment_date=date(2026, 6, 28),
    )
    assert df_real.attrs["sobrante"] == prev["recurso_info"]["sobrante"]
    assert df_real.attrs["anticipos_actualizado"] == prev["recurso_info"]["anticipos_actualizado"]

    # 2. CARTERA_ID sin recurso -> ValueError
    with pytest.raises(ValueError, match="no es una cartera con recurso"):
        manager.preview_resource(
            identificador="CARTERA_ID",
            id_val=cartera_sin_recurso.id,
            amount=100.00,
            payment_date=date(2026, 6, 28),
        )

    # 3. CARTERA_ID PENDIENTE -> ValueError
    cartera_pend = Cartera(
        nombre="Cartera Pend CID",
        fecha_compra=date(2026, 6, 1),
        socio_id=dummy_socio.id,
        iva=True,
        recurso=True,
        tna_descuento=0.45,
        tipo_operacion=TipoOperacionCartera.COMPRA,
        estado=EstadoCartera.PENDIENTE,
    )
    db_session.add(cartera_pend)
    db_session.commit()

    with pytest.raises(ValueError, match="PENDIENTE"):
        manager.preview_resource(
            identificador="CARTERA_ID",
            id_val=cartera_pend.id,
            amount=100.00,
            payment_date=date(2026, 6, 28),
        )
