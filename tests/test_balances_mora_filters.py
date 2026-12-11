import io
from datetime import date, datetime
from decimal import Decimal

import openpyxl
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from src.api.routes.reportes import router as reportes_router
from src.database.models.creditos.carteras import Cartera, OperacionCartera, TipoOperacionCartera
from src.database.models.creditos.cobranzas import Cobranza, TipoCobranzaEnum
from src.database.models.creditos.creditos import Credito, Cuota, EstadoCredito, EstadoCuota, TipoCredito
from src.reports.balances import saldos


@pytest.fixture
def client(db_session, monkeypatch):
    monkeypatch.setattr("src.reports.balances.engine", db_session.get_bind())
    app = FastAPI()
    app.include_router(reportes_router)
    with TestClient(app) as tc:
        yield tc


@pytest.fixture
def seeded_mora_credits(db_session, dummy_cliente, dummy_socio, dummy_cartera):
    # Credit A: Al día (cuota 1 due on cutoff date 2026-09-30 -> 0 days overdue)
    cred_a = Credito(
        cliente_cuil=dummy_cliente.cuil,
        socio_originador_id=dummy_socio.id,
        cartera_id=dummy_cartera.id,
        capital=Decimal("10000.00"),
        tna_c_iva=Decimal("0.500000"),
        plazo=2,
        fecha_emision=date(2026, 8, 30),
        estado=EstadoCredito.ACTIVO,
        tipo_credito=TipoCredito.FRANCES,
    )
    # Credit B: Al día via full payment of overdue cuota 1
    cred_b = Credito(
        cliente_cuil=dummy_cliente.cuil,
        socio_originador_id=dummy_socio.id,
        cartera_id=dummy_cartera.id,
        capital=Decimal("12000.00"),
        tna_c_iva=Decimal("0.500000"),
        plazo=2,
        fecha_emision=date(2026, 7, 15),
        estado=EstadoCredito.ACTIVO,
        tipo_credito=TipoCredito.FRANCES,
    )
    # Credit C: Moroso 1-30 días (cuota 1 due 2026-09-10 -> 20 days overdue)
    cred_c = Credito(
        cliente_cuil=dummy_cliente.cuil,
        socio_originador_id=dummy_socio.id,
        cartera_id=dummy_cartera.id,
        capital=Decimal("14000.00"),
        tna_c_iva=Decimal("0.500000"),
        plazo=2,
        fecha_emision=date(2026, 8, 10),
        estado=EstadoCredito.MOROSO,
        tipo_credito=TipoCredito.FRANCES,
    )
    # Credit D: Moroso 31-60 días (cuota 1 due 2026-08-15 -> 46 days overdue, partially paid)
    cred_d = Credito(
        cliente_cuil=dummy_cliente.cuil,
        socio_originador_id=dummy_socio.id,
        cartera_id=dummy_cartera.id,
        capital=Decimal("16000.00"),
        tna_c_iva=Decimal("0.500000"),
        plazo=2,
        fecha_emision=date(2026, 7, 15),
        estado=EstadoCredito.MOROSO,
        tipo_credito=TipoCredito.FRANCES,
    )
    # Credit E: Moroso > 365 días, INCOBRABLE (cuota 1 due 2025-09-01 -> 394 days overdue)
    cred_e = Credito(
        cliente_cuil=dummy_cliente.cuil,
        socio_originador_id=dummy_socio.id,
        cartera_id=dummy_cartera.id,
        capital=Decimal("20000.00"),
        tna_c_iva=Decimal("0.500000"),
        plazo=1,
        fecha_emision=date(2025, 8, 1),
        estado=EstadoCredito.INCOBRABLE,
        tipo_credito=TipoCredito.FRANCES,
    )
    db_session.add_all([cred_a, cred_b, cred_c, cred_d, cred_e])
    db_session.flush()

    a_q1 = Cuota(
        credito_id=cred_a.id,
        nro_cuota=1,
        fecha_vencimiento=date(2026, 9, 30),
        capital=Decimal("5000.00"),
        interes=Decimal("500.00"),
        iva=Decimal("105.00"),
        estado=EstadoCuota.PENDIENTE,
    )
    a_q2 = Cuota(
        credito_id=cred_a.id,
        nro_cuota=2,
        fecha_vencimiento=date(2026, 10, 30),
        capital=Decimal("5000.00"),
        interes=Decimal("500.00"),
        iva=Decimal("105.00"),
        estado=EstadoCuota.PENDIENTE,
    )

    b_q1 = Cuota(
        credito_id=cred_b.id,
        nro_cuota=1,
        fecha_vencimiento=date(2026, 8, 15),
        capital=Decimal("6000.00"),
        interes=Decimal("600.00"),
        iva=Decimal("126.00"),
        estado=EstadoCuota.CANCELADA,
    )
    b_q2 = Cuota(
        credito_id=cred_b.id,
        nro_cuota=2,
        fecha_vencimiento=date(2026, 10, 15),
        capital=Decimal("6000.00"),
        interes=Decimal("600.00"),
        iva=Decimal("126.00"),
        estado=EstadoCuota.PENDIENTE,
    )

    c_q1 = Cuota(
        credito_id=cred_c.id,
        nro_cuota=1,
        fecha_vencimiento=date(2026, 9, 10),
        capital=Decimal("7000.00"),
        interes=Decimal("700.00"),
        iva=Decimal("147.00"),
        estado=EstadoCuota.MOROSA,
    )
    c_q2 = Cuota(
        credito_id=cred_c.id,
        nro_cuota=2,
        fecha_vencimiento=date(2026, 10, 10),
        capital=Decimal("7000.00"),
        interes=Decimal("700.00"),
        iva=Decimal("147.00"),
        estado=EstadoCuota.PENDIENTE,
    )

    d_q1 = Cuota(
        credito_id=cred_d.id,
        nro_cuota=1,
        fecha_vencimiento=date(2026, 8, 15),
        capital=Decimal("8000.00"),
        interes=Decimal("800.00"),
        iva=Decimal("168.00"),
        estado=EstadoCuota.MOROSA,
    )
    d_q2 = Cuota(
        credito_id=cred_d.id,
        nro_cuota=2,
        fecha_vencimiento=date(2026, 10, 15),
        capital=Decimal("8000.00"),
        interes=Decimal("800.00"),
        iva=Decimal("168.00"),
        estado=EstadoCuota.PENDIENTE,
    )

    e_q1 = Cuota(
        credito_id=cred_e.id,
        nro_cuota=1,
        fecha_vencimiento=date(2025, 9, 1),
        capital=Decimal("20000.00"),
        interes=Decimal("2000.00"),
        iva=Decimal("420.00"),
        estado=EstadoCuota.INCOBRABLE,
    )

    db_session.add_all([a_q1, a_q2, b_q1, b_q2, c_q1, c_q2, d_q1, d_q2, e_q1])
    db_session.flush()

    # Full payment on b_q1 before cutoff
    db_session.add(
        Cobranza(
            cuota_id=b_q1.id,
            fecha=date(2026, 8, 20),
            capital=Decimal("6000.00"),
            interes=Decimal("600.00"),
            iva=Decimal("126.00"),
            tipo_cobranza=TipoCobranzaEnum.COMUN,
        )
    )
    # Partial payment on d_q1 before cutoff
    db_session.add(
        Cobranza(
            cuota_id=d_q1.id,
            fecha=date(2026, 9, 1),
            capital=Decimal("2000.00"),
            interes=Decimal("200.00"),
            iva=Decimal("42.00"),
            tipo_cobranza=TipoCobranzaEnum.COMUN,
        )
    )
    db_session.commit()

    return {
        "cred_a": cred_a,
        "cred_b": cred_b,
        "cred_c": cred_c,
        "cred_d": cred_d,
        "cred_e": cred_e,
        "c_q1": c_q1,
        "c_q2": c_q2,
    }


def test_saldos_moroso_and_no_moroso_partition(db_session, seeded_mora_credits, monkeypatch):
    monkeypatch.setattr("src.reports.balances.engine", db_session.get_bind())
    cutoff = datetime(2026, 9, 30)

    df_all = saldos(fecha=cutoff, con_saldo=True).reset_index()
    df_morosos = saldos(fecha=cutoff, con_saldo=True, moroso=True).reset_index()
    df_no_morosos = saldos(fecha=cutoff, con_saldo=True, moroso=False).reset_index()

    ids_all = set(df_all["ID Credito"].tolist())
    ids_morosos = set(df_morosos["ID Credito"].tolist())
    ids_no_morosos = set(df_no_morosos["ID Credito"].tolist())

    assert ids_all == {
        seeded_mora_credits["cred_a"].id,
        seeded_mora_credits["cred_b"].id,
        seeded_mora_credits["cred_c"].id,
        seeded_mora_credits["cred_d"].id,
        seeded_mora_credits["cred_e"].id,
    }
    assert ids_morosos == {
        seeded_mora_credits["cred_c"].id,
        seeded_mora_credits["cred_d"].id,
        seeded_mora_credits["cred_e"].id,
    }
    assert ids_no_morosos == {
        seeded_mora_credits["cred_a"].id,
        seeded_mora_credits["cred_b"].id,
    }
    assert ids_morosos.isdisjoint(ids_no_morosos)
    assert pytest.approx(df_all["Total"].sum()) == df_morosos["Total"].sum() + df_no_morosos["Total"].sum()

    # Both cuotas of Credit C carry credit-level 20 days overdue and 1 - 30 días bucket
    c_rows = df_morosos[df_morosos["ID Credito"] == seeded_mora_credits["cred_c"].id]
    assert len(c_rows) == 2
    assert (c_rows["Días de Mora"] == 20).all()
    assert (c_rows["Tramo de Mora"] == "1 - 30 días").all()
    assert (c_rows["Estado Credito"] == "MOROSO").all()

    # Credit E keeps INCOBRABLE special state while appearing in moroso=True with 394 days
    e_rows = df_morosos[df_morosos["ID Credito"] == seeded_mora_credits["cred_e"].id]
    assert len(e_rows) == 1
    assert e_rows.iloc[0]["Días de Mora"] == 394
    assert e_rows.iloc[0]["Tramo de Mora"] == "> 365 días"
    assert e_rows.iloc[0]["Estado Credito"] == "INCOBRABLE"


def test_saldos_dias_mora_ranges(db_session, seeded_mora_credits, monkeypatch):
    monkeypatch.setattr("src.reports.balances.engine", db_session.get_bind())
    cutoff = datetime(2026, 9, 30)

    df_1_30 = saldos(fecha=cutoff, dias_mora_min=1, dias_mora_max=30).reset_index()
    assert set(df_1_30["ID Credito"].tolist()) == {seeded_mora_credits["cred_c"].id}

    df_1_60 = saldos(fecha=cutoff, dias_mora_min=1, dias_mora_max=60).reset_index()
    assert set(df_1_60["ID Credito"].tolist()) == {
        seeded_mora_credits["cred_c"].id,
        seeded_mora_credits["cred_d"].id,
    }

    df_31_60 = saldos(fecha=cutoff, dias_mora_min=31, dias_mora_max=60).reset_index()
    assert set(df_31_60["ID Credito"].tolist()) == {seeded_mora_credits["cred_d"].id}
    assert (df_31_60["Días de Mora"] == 46).all()
    assert (df_31_60["Tramo de Mora"] == "31 - 60 días").all()

    df_366_plus = saldos(fecha=cutoff, dias_mora_min=366).reset_index()
    assert set(df_366_plus["ID Credito"].tolist()) == {seeded_mora_credits["cred_e"].id}


def test_saldos_credit_level_mora_preserved_with_propias_filter(
    db_session, seeded_mora_credits, dummy_socio, monkeypatch
):
    monkeypatch.setattr("src.reports.balances.engine", db_session.get_bind())

    # Sell ONLY the overdue installment (c_q1) to a third party; keep c_q2 own
    cartera_venta = Cartera(
        nombre="Cartera Venta Mora Test",
        fecha_compra=date(2026, 9, 5),
        socio_id=dummy_socio.id,
        iva=True,
        recurso=True,
        tna_descuento=0.45,
        tipo_operacion=TipoOperacionCartera.VENTA,
    )
    db_session.add(cartera_venta)
    db_session.flush()
    db_session.add(
        OperacionCartera(
            cuota_id=seeded_mora_credits["c_q1"].id,
            cartera_id=cartera_venta.id,
            cuota_comercializada=True,
            fecha_registro=date(2026, 9, 5),
        )
    )
    db_session.commit()

    df_propias = saldos(
        fecha=datetime(2026, 9, 30),
        propias=True,
        moroso=True,
        dias_mora_min=1,
        dias_mora_max=30,
    ).reset_index()

    assert len(df_propias) == 1
    assert df_propias.iloc[0]["ID Credito"] == seeded_mora_credits["cred_c"].id
    assert df_propias.iloc[0]["Nro. Cuota"] == 2
    assert df_propias.iloc[0]["Días de Mora"] == 20
    assert df_propias.iloc[0]["Tramo de Mora"] == "1 - 30 días"
    assert df_propias.iloc[0]["Estado Credito"] == "MOROSO"


def test_saldos_grouping_by_tramo_mora_and_estado_credito(db_session, seeded_mora_credits, monkeypatch):
    monkeypatch.setattr("src.reports.balances.engine", db_session.get_bind())
    cutoff = datetime(2026, 9, 30)

    df_tramo_only = saldos(
        fecha=cutoff,
        agrupar=True,
        agrupadores=["tramo_mora"],
    ).reset_index()
    assert df_tramo_only["Tramo de Mora"].tolist() == [
        "Al día",
        "1 - 30 días",
        "31 - 60 días",
        "> 365 días",
    ]

    df_grouped = saldos(
        fecha=cutoff,
        agrupar=True,
        agrupadores=["tramo_mora", "estado_credito"],
    ).reset_index()

    assert df_grouped["Tramo de Mora"].tolist() == [
        "Al día",
        "1 - 30 días",
        "31 - 60 días",
        "> 365 días",
    ]

    rows = {
        (row["Tramo de Mora"], row["Estado Credito"]): row["Total"]
        for _, row in df_grouped.iterrows()
    }
    assert "Al día" in [k[0] for k in rows]
    assert ("1 - 30 días", "MOROSO") in rows
    assert ("31 - 60 días", "MOROSO") in rows
    assert ("> 365 días", "INCOBRABLE") in rows
    assert pytest.approx(rows[("1 - 30 días", "MOROSO")]) == 15694.0


def test_saldos_empty_and_invalid_range(db_session, seeded_mora_credits, monkeypatch):
    monkeypatch.setattr("src.reports.balances.engine", db_session.get_bind())

    df_empty_date = saldos(fecha=datetime(2020, 1, 1)).reset_index()
    assert df_empty_date.empty

    df_empty_combo = saldos(fecha=datetime(2026, 9, 30), moroso=False, dias_mora_min=1).reset_index()
    assert df_empty_combo.empty

    with pytest.raises(ValueError, match="dias_mora_min no puede ser mayor"):
        saldos(fecha=datetime(2026, 9, 30), dias_mora_min=60, dias_mora_max=30)

    with pytest.raises(ValueError, match="dias_mora_min debe ser mayor o igual a 0"):
        saldos(fecha=datetime(2026, 9, 30), dias_mora_min=-1)


def test_api_balances_and_excel_mora_filters(client, seeded_mora_credits):
    res_1_60 = client.get(
        "/api/v1/reports/balances",
        params={"fecha": "2026-09-30", "moroso": "true", "dias_mora_min": 1, "dias_mora_max": 60},
    )
    assert res_1_60.status_code == 200
    data_1_60 = res_1_60.json()
    assert {row["ID Credito"] for row in data_1_60} == {
        seeded_mora_credits["cred_c"].id,
        seeded_mora_credits["cred_d"].id,
    }
    assert all("Días de Mora" in row and "Tramo de Mora" in row for row in data_1_60)

    res_no_morosos = client.get(
        "/api/v1/reports/balances",
        params={"fecha": "2026-09-30", "moroso": "false"},
    )
    assert res_no_morosos.status_code == 200
    data_no_morosos = res_no_morosos.json()
    assert {row["ID Credito"] for row in data_no_morosos} == {
        seeded_mora_credits["cred_a"].id,
        seeded_mora_credits["cred_b"].id,
    }
    assert all(row["Días de Mora"] == 0 and row["Tramo de Mora"] == "Al día" for row in data_no_morosos)

    res_invalid = client.get(
        "/api/v1/reports/balances",
        params={"fecha": "2026-09-30", "dias_mora_min": 60, "dias_mora_max": 30},
    )
    assert res_invalid.status_code == 400

    res_excel = client.get(
        "/api/v1/reports/balances/excel",
        params={"fecha": "2026-09-30", "moroso": "true", "dias_mora_min": 1, "dias_mora_max": 30},
    )
    assert res_excel.status_code == 200
    assert res_excel.headers["content-type"].startswith(
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    )
    wb = openpyxl.load_workbook(io.BytesIO(res_excel.content))
    ws = wb["Saldos"]
    headers = [cell.value for cell in ws[1]]
    assert "Días de Mora" in headers
    assert "Tramo de Mora" in headers
    id_idx = headers.index("ID Credito")
    rows_ids = {row[id_idx] for row in ws.iter_rows(min_row=2, values_only=True)}
    assert rows_ids == {seeded_mora_credits["cred_c"].id}

    res_excel_invalid = client.get(
        "/api/v1/reports/balances/excel",
        params={"fecha": "2026-09-30", "dias_mora_min": 60, "dias_mora_max": 30},
    )
    assert res_excel_invalid.status_code == 400
