from datetime import date
from decimal import Decimal
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from src.database import get_db
from src.api.routes.cobranzas import router as cobranzas_router, EMPTY_FILTER_VALUE
from src.database.models.creditos.creditos import (
    Credito,
    Cuota,
    EstadoCredito,
    EstadoCuota,
    TipoCredito,
)
from src.database.models.creditos.clientes import Cliente
from src.database.models.creditos.cobranzas import (
    Cobranza,
    EstadoProcesoEnum,
    Proceso,
    TipoCobranzaEnum,
    TipoProcesoEnum,
)


@pytest.fixture
def client(db_session):
    app = FastAPI()
    app.include_router(cobranzas_router)
    app.dependency_overrides[get_db] = lambda: db_session
    with TestClient(app) as tc:
        yield tc


@pytest.fixture
def seeded_cobranzas(db_session):
    c1 = Cliente(
        cuil="20111111111",
        documento="11111111",
        apellido="Alpha",
        nombre="Ana",
        fecha_nacimiento=date(1990, 1, 1),
    )
    c2 = Cliente(
        cuil="27222222222",
        documento="22222222",
        apellido="Beta",
        nombre="Beto",
        fecha_nacimiento=date(1991, 2, 2),
    )
    db_session.add_all([c1, c2])
    db_session.flush()

    cred1 = Credito(
        cliente_cuil=c1.cuil,
        capital=Decimal("1000.00"),
        tna_c_iva=Decimal("0.50"),
        plazo=3,
        fecha_emision=date(2026, 1, 1),
        estado=EstadoCredito.ACTIVO,
        tipo_credito=TipoCredito.FRANCES,
    )
    cred2 = Credito(
        cliente_cuil=c2.cuil,
        capital=Decimal("2000.00"),
        tna_c_iva=Decimal("0.50"),
        plazo=3,
        fecha_emision=date(2026, 1, 2),
        estado=EstadoCredito.ACTIVO,
        tipo_credito=TipoCredito.FRANCES,
    )
    db_session.add_all([cred1, cred2])
    db_session.flush()

    cuota1 = Cuota(
        credito_id=cred1.id,
        nro_cuota=1,
        fecha_vencimiento=date(2026, 2, 10),
        capital=Decimal("300.00"),
        interes=Decimal("50.00"),
        iva=Decimal("10.50"),
        estado=EstadoCuota.PENDIENTE,
    )
    cuota2 = Cuota(
        credito_id=cred1.id,
        nro_cuota=2,
        fecha_vencimiento=date(2026, 3, 10),
        capital=Decimal("320.00"),
        interes=Decimal("30.00"),
        iva=Decimal("6.30"),
        estado=EstadoCuota.PENDIENTE,
    )
    cuota3 = Cuota(
        credito_id=cred2.id,
        nro_cuota=1,
        fecha_vencimiento=date(2026, 4, 15),
        capital=Decimal("600.00"),
        interes=Decimal("100.00"),
        iva=Decimal("21.00"),
        estado=EstadoCuota.PENDIENTE,
    )
    db_session.add_all([cuota1, cuota2, cuota3])
    db_session.flush()

    proc1 = Proceso(
        tipo=TipoProcesoEnum.MASIVO_CSV,
        estado=EstadoProcesoEnum.COMPLETADO,
        descripcion="Lote Febrero",
    )
    proc2 = Proceso(
        tipo=TipoProcesoEnum.INDIVIDUAL,
        estado=EstadoProcesoEnum.COMPLETADO,
        descripcion="Lote Marzo",
    )
    db_session.add_all([proc1, proc2])
    db_session.flush()

    # 5 cobranzas with varied tipos, procesos (including None), fechas, amounts
    cob1 = Cobranza(
        cuota_id=cuota1.id,
        proceso_id=proc1.id,
        tipo_cobranza=TipoCobranzaEnum.COMUN,
        capital=Decimal("100.00"),
        interes=Decimal("20.00"),
        iva=Decimal("4.20"),
        fecha=date(2026, 2, 11),
        facturada=False,
    )
    cob2 = Cobranza(
        cuota_id=cuota2.id,
        proceso_id=proc1.id,
        tipo_cobranza=TipoCobranzaEnum.PENALTY,
        capital=Decimal("50.00"),
        interes=Decimal("15.00"),
        iva=Decimal("3.15"),
        fecha=date(2026, 3, 12),
        facturada=False,
    )
    cob3 = Cobranza(
        cuota_id=cuota3.id,
        proceso_id=proc2.id,
        tipo_cobranza=TipoCobranzaEnum.ANTICIPO,
        capital=Decimal("400.00"),
        interes=Decimal("80.00"),
        iva=Decimal("16.80"),
        fecha=date(2026, 4, 16),
        facturada=False,
    )
    cob4 = Cobranza(
        cuota_id=cuota3.id,
        proceso_id=None,  # Null proceso_id for __EMPTY__ testing
        tipo_cobranza=TipoCobranzaEnum.AJUSTE,
        capital=Decimal("10.00"),
        interes=Decimal("0.00"),
        iva=Decimal("0.00"),
        fecha=date(2026, 4, 20),
        facturada=True,
    )
    cob5 = Cobranza(
        cuota_id=cuota1.id,
        proceso_id=proc2.id,
        tipo_cobranza=TipoCobranzaEnum.CA,
        capital=Decimal("200.00"),
        interes=Decimal("40.00"),
        iva=Decimal("8.40"),
        fecha=date(2026, 2, 15),
        facturada=False,
    )
    db_session.add_all([cob1, cob2, cob3, cob4, cob5])
    db_session.commit()

    return {
        "c1": c1,
        "c2": c2,
        "cred1": cred1,
        "cred2": cred2,
        "cuota1": cuota1,
        "cuota2": cuota2,
        "cuota3": cuota3,
        "proc1": proc1,
        "proc2": proc2,
        "cob1": cob1,
        "cob2": cob2,
        "cob3": cob3,
        "cob4": cob4,
        "cob5": cob5,
    }


def test_cobranzas_tipo_multiselect_and_invalid_returns_empty(client, seeded_cobranzas):
    # Multi-select CSV
    resp = client.get("/api/v1/cobranzas", params={"tipo": "COMUN,PENALTY"})
    assert resp.status_code == 200
    data = resp.json()
    assert data["total"] == 2
    assert {item["ID"] for item in data["items"]} == {
        seeded_cobranzas["cob1"].id,
        seeded_cobranzas["cob2"].id,
    }

    # Enum with spaces
    resp2 = client.get("/api/v1/cobranzas", params={"tipo": "CANCELACION ANTICIPADA"})
    assert resp2.status_code == 200
    assert resp2.json()["total"] == 1
    assert resp2.json()["items"][0]["ID"] == seeded_cobranzas["cob5"].id

    # Invalid tipo must NOT crash (500) or bypass filter; must return 0 rows
    resp_invalid = client.get("/api/v1/cobranzas", params={"tipo": "NON_EXISTENT_TIPO"})
    assert resp_invalid.status_code == 200
    assert resp_invalid.json()["total"] == 0
    assert resp_invalid.json()["items"] == []

    # __EMPTY__ alone returns 0 rows (since tipo_cobranza is non-null), no crash
    resp_empty = client.get("/api/v1/cobranzas", params={"tipo": EMPTY_FILTER_VALUE})
    assert resp_empty.status_code == 200
    assert resp_empty.json()["total"] == 0


def test_cobranzas_proceso_id_multiselect_empty_and_invalid(client, seeded_cobranzas):
    proc1_id = seeded_cobranzas["proc1"].id
    proc2_id = seeded_cobranzas["proc2"].id

    # __EMPTY__ only -> cob4
    resp_empty = client.get("/api/v1/cobranzas", params={"proceso_id": EMPTY_FILTER_VALUE})
    assert resp_empty.status_code == 200
    assert resp_empty.json()["total"] == 1
    assert resp_empty.json()["items"][0]["ID"] == seeded_cobranzas["cob4"].id
    assert resp_empty.json()["items"][0]["Proceso ID"] == "-"

    # CSV combining proc2 and __EMPTY__
    resp_mix = client.get(
        "/api/v1/cobranzas",
        params={"proceso_id": f"{proc2_id},{EMPTY_FILTER_VALUE}"},
    )
    assert resp_mix.status_code == 200
    assert resp_mix.json()["total"] == 3
    assert {i["ID"] for i in resp_mix.json()["items"]} == {
        seeded_cobranzas["cob3"].id,
        seeded_cobranzas["cob4"].id,
        seeded_cobranzas["cob5"].id,
    }

    # Single proc1
    resp_single = client.get("/api/v1/cobranzas", params={"proceso_id": str(proc1_id)})
    assert resp_single.status_code == 200
    assert resp_single.json()["total"] == 2
    assert resp_single.json()["scope_total"] == 2

    # proc1 + column sub-filter (cuota_nro=2 -> 1 row) keeps scope_total == 2 (total of proc1)
    resp_proc_sub = client.get(
        "/api/v1/cobranzas",
        params={"proceso_id": str(proc1_id), "cuota_nro": "2"},
    )
    assert resp_proc_sub.status_code == 200
    assert resp_proc_sub.json()["total"] == 1
    assert resp_proc_sub.json()["scope_total"] == 2

    # No proceso_id + column sub-filter keeps scope_total == 5 (all seeded cobranzas)
    resp_global_sub = client.get("/api/v1/cobranzas", params={"cuota_nro": "2"})
    assert resp_global_sub.status_code == 200
    assert resp_global_sub.json()["total"] == 1
    assert resp_global_sub.json()["scope_total"] == 5

    # Invalid non-numeric string must return 0 rows without raising ValueError/500
    resp_bad = client.get("/api/v1/cobranzas", params={"proceso_id": "invalid_id"})
    assert resp_bad.status_code == 200
    assert resp_bad.json()["total"] == 0


def test_cobranzas_dates_cuota_nro_cuil_and_numeric_ranges(client, seeded_cobranzas):
    # vto_dates CSV
    resp_vto = client.get("/api/v1/cobranzas", params={"vto_dates": "2026-02-10,2026-03-10"})
    assert resp_vto.status_code == 200
    assert resp_vto.json()["total"] == 3

    # pago_dates CSV
    resp_pago = client.get("/api/v1/cobranzas", params={"pago_dates": "2026-04-16,2026-04-20"})
    assert resp_pago.status_code == 200
    assert resp_pago.json()["total"] == 2

    # Invalid date must not bypass filter
    resp_bad_date = client.get("/api/v1/cobranzas", params={"pago_dates": "not-a-date"})
    assert resp_bad_date.status_code == 200
    assert resp_bad_date.json()["total"] == 0

    # cuota_nro filter
    resp_cuota = client.get("/api/v1/cobranzas", params={"cuota_nro": "2"})
    assert resp_cuota.status_code == 200
    assert resp_cuota.json()["total"] == 1
    assert resp_cuota.json()["items"][0]["ID"] == seeded_cobranzas["cob2"].id

    # cuil substring filter
    resp_cuil = client.get("/api/v1/cobranzas", params={"cuil": "2222"})
    assert resp_cuil.status_code == 200
    assert resp_cuil.json()["total"] == 2

    # Numeric ranges + global_totals + pagination
    # cob1 total=124.20, cob2=68.15, cob3=496.80, cob4=10.00, cob5=248.40
    resp_num = client.get(
        "/api/v1/cobranzas",
        params={"total_min": 100, "total_max": 300, "skip": 1, "limit": 1},
    )
    assert resp_num.status_code == 200
    data_num = resp_num.json()
    assert data_num["total"] == 2  # cob1 & cob5
    assert len(data_num["items"]) == 1  # paginated to 1
    assert pytest.approx(data_num["global_totals"]["capital"], 0.01) == 300.0
    assert pytest.approx(data_num["global_totals"]["total"], 0.01) == 372.60


def test_cobranzas_cascading_available_options_exclude_self(client, seeded_cobranzas):
    # Filter by tipo=AJUSTE -> only cob4 matches (cred2, proc=None, vto=2026-04-15, pago=2026-04-20)
    resp = client.get("/api/v1/cobranzas", params={"tipo": "AJUSTE"})
    assert resp.status_code == 200
    d = resp.json()

    # Other columns narrow to cob4's values
    assert d["available_credito_ids"] == [str(seeded_cobranzas["cred2"].id)]
    assert d["available_proceso_ids"] == [EMPTY_FILTER_VALUE]
    assert d["available_vto_dates"] == ["2026-04-15"]
    assert d["available_pago_dates"] == ["2026-04-20"]

    # Self-exclusion: available_tipos still lists ALL 5 types since no other filter is active
    assert set(d["available_tipos"]) == {
        "AJUSTE",
        "ANTICIPO",
        "CANCELACION ANTICIPADA",
        "COMUN",
        "PENALTY",
    }

    # Now filter by credito_id=cred1 AND tipo=COMUN
    cred1_id = seeded_cobranzas["cred1"].id
    resp2 = client.get(
        "/api/v1/cobranzas",
        params={"credito_id": str(cred1_id), "tipo": "COMUN"},
    )
    assert resp2.status_code == 200
    d2 = resp2.json()
    # available_tipos excludes 'tipo', so it reflects credito_id=cred1 -> COMUN, PENALTY, CANCELACION ANTICIPADA
    assert set(d2["available_tipos"]) == {"COMUN", "PENALTY", "CANCELACION ANTICIPADA"}
    # available_credito_ids excludes 'credito_id', so it reflects tipo=COMUN -> cred1 only
    assert d2["available_credito_ids"] == [str(cred1_id)]

    # Numeric range narrows available_tipos as well
    resp3 = client.get("/api/v1/cobranzas", params={"capital_min": 350})
    assert resp3.status_code == 200
    assert resp3.json()["available_tipos"] == ["ANTICIPO"]


def test_cobranzas_sorting_and_nulls_last(client, seeded_cobranzas):
    # Sort by proceso_id ASC -> non-null procesos first, None (cob4) LAST
    resp_asc = client.get(
        "/api/v1/cobranzas",
        params={"sort_by": "proceso_id", "sort_dir": "asc"},
    )
    assert resp_asc.status_code == 200
    items_asc = resp_asc.json()["items"]
    assert items_asc[-1]["ID"] == seeded_cobranzas["cob4"].id

    # Sort by proceso_id DESC -> non-null procesos first, None (cob4) STILL LAST
    resp_desc = client.get(
        "/api/v1/cobranzas",
        params={"sort_by": "proceso_id", "sort_dir": "desc"},
    )
    assert resp_desc.status_code == 200
    items_desc = resp_desc.json()["items"]
    assert items_desc[-1]["ID"] == seeded_cobranzas["cob4"].id

    # Sort by total DESC
    resp_total = client.get(
        "/api/v1/cobranzas",
        params={"sort_by": "total", "sort_dir": "desc"},
    )
    assert resp_total.status_code == 200
    totals_desc = [i["Total"] for i in resp_total.json()["items"]]
    assert totals_desc == sorted(totals_desc, reverse=True)

    # Sort by cuota_nro ASC
    resp_cuota = client.get(
        "/api/v1/cobranzas",
        params={"sort_by": "cuota_nro", "sort_dir": "asc"},
    )
    assert resp_cuota.status_code == 200
    cuotas = [int(i["Cuota Nro"]) for i in resp_cuota.json()["items"]]
    assert cuotas == sorted(cuotas)
