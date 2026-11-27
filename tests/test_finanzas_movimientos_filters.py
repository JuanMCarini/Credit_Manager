from datetime import date
from decimal import Decimal
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from src.database import get_db
from src.api.routes.finanzas import router as finanzas_router, EMPTY_FILTER_VALUE
from src.database.models.finance.bancos import (
    Banco,
    CategoriaMovimiento,
    Clasificacion,
    Concepto,
    Cuenta,
    Movimiento,
    TipoMoneda,
)
from src.database.models.cheques import Cheque, EstadoCheque, OperadorCheque


@pytest.fixture
def client(db_session):
    app = FastAPI()
    app.include_router(finanzas_router)
    app.dependency_overrides[get_db] = lambda: db_session
    with TestClient(app) as tc:
        yield tc


@pytest.fixture
def seeded_movimientos(db_session):
    banco = Banco(nombre_banco="Banco Test", parser_type="bica")
    db_session.add(banco)
    db_session.flush()

    cuenta = Cuenta(
        nombre="CC Principal",
        banco_id=banco.id,
        nro="123456",
        cbu="0000000000000000000001",
        alias="TEST.ALIAS.01",
        tipo_cuenta="Cuenta Corriente",
        moneda=TipoMoneda.PESOS,
    )
    db_session.add(cuenta)
    db_session.flush()

    clas_op = Clasificacion(name="Operativo")
    clas_inv = Clasificacion(name="Inversiones")
    db_session.add_all([clas_op, clas_inv])
    db_session.flush()

    # Exact-match edge case: "Venta" vs "Venta Especial"
    con_ing = Concepto(
        name="Venta",
        tipo_movimiento=CategoriaMovimiento.INGRESO,
        clasificacion_id=clas_op.id,
    )
    con_ing_esp = Concepto(
        name="Venta Especial",
        tipo_movimiento=CategoriaMovimiento.INGRESO,
        clasificacion_id=clas_op.id,
    )
    con_rescate = Concepto(
        name="Rescate FCI Concepto",
        tipo_movimiento=CategoriaMovimiento.RESCATE_FCI,
        clasificacion_id=clas_inv.id,
    )
    con_pf_eg = Concepto(
        name="Vencimiento Plazo Fijo",
        tipo_movimiento=CategoriaMovimiento.PLAZO_FIJO_EGRESOS,
        clasificacion_id=clas_inv.id,
    )
    con_eg = Concepto(
        name="Gasto Oficina",
        tipo_movimiento=CategoriaMovimiento.EGRESO,
        clasificacion_id=clas_op.id,
    )
    con_susc = Concepto(
        name="Suscripcion FCI Concepto",
        tipo_movimiento=CategoriaMovimiento.SUSCRIPCION_FCI,
        clasificacion_id=clas_inv.id,
    )
    con_pf_ing = Concepto(
        name="Constitucion Plazo Fijo",
        tipo_movimiento=CategoriaMovimiento.PLAZO_FIJO_INGRESOS,
        clasificacion_id=None,  # Concepto without clasificacion -> __EMPTY__ clasificacion
    )
    db_session.add_all([
        con_ing,
        con_ing_esp,
        con_rescate,
        con_pf_eg,
        con_eg,
        con_susc,
        con_pf_ing,
    ])
    db_session.flush()

    mov1 = Movimiento(
        cuenta_id=cuenta.id,
        fecha=date(2026, 1, 10),
        nro_comprobante="COMP-001",
        monto=Decimal("1000.00"),
        concepto_id=con_ing.id,
        descripcion="Cobro factura A",
        info_adicional="Ref Alpha",
    )
    mov2 = Movimiento(
        cuenta_id=cuenta.id,
        fecha=date(2026, 1, 12),
        nro_comprobante="COMP-002",
        monto=Decimal("2500.00"),
        concepto_id=con_ing_esp.id,
        descripcion="Cobro especial",
        info_adicional=None,
    )
    mov3 = Movimiento(
        cuenta_id=cuenta.id,
        fecha=date(2026, 1, 15),
        nro_comprobante=None,
        monto=Decimal("500.00"),
        concepto_id=con_rescate.id,
        descripcion="Rescate fondo",
        info_adicional="Ref Beta",
    )
    mov4 = Movimiento(
        cuenta_id=cuenta.id,
        fecha=date(2026, 1, 18),
        nro_comprobante="COMP-004",
        monto=Decimal("800.00"),
        concepto_id=con_pf_eg.id,
        descripcion="Acreditacion PF",
        info_adicional="",
    )
    mov5 = Movimiento(
        cuenta_id=cuenta.id,
        fecha=date(2026, 1, 20),
        nro_comprobante="COMP-005",
        monto=Decimal("300.00"),
        concepto_id=con_eg.id,
        descripcion="Pago luz",
        info_adicional="Ref Gamma",
    )
    mov6 = Movimiento(
        cuenta_id=cuenta.id,
        fecha=date(2026, 1, 22),
        nro_comprobante="COMP-006",
        monto=Decimal("1200.00"),
        concepto_id=con_susc.id,
        descripcion="Suscripcion FCI",
        info_adicional="Ref Delta",
    )
    mov7 = Movimiento(
        cuenta_id=cuenta.id,
        fecha=date(2026, 1, 25),
        nro_comprobante="COMP-007",
        monto=Decimal("700.00"),
        concepto_id=con_pf_ing.id,
        descripcion=None,
        info_adicional="PF sin clasif",
    )
    mov8 = Movimiento(
        cuenta_id=cuenta.id,
        fecha=date(2026, 1, 28),
        nro_comprobante="COMP-008",
        monto=Decimal("150.00"),
        concepto_id=None,  # Sin Clasificar -> treated as Egreso in UI + __EMPTY__ concepto & clasificacion
        descripcion="Debito sin concepto",
        info_adicional="Sin info",
    )
    db_session.add_all([mov1, mov2, mov3, mov4, mov5, mov6, mov7, mov8])
    db_session.flush()

    operador = OperadorCheque(
        cuit="20333333333",
        razon_social="Emisor Test SA",
    )
    db_session.add(operador)
    db_session.flush()

    cheque = Cheque(
        numero="CHQ-999",
        monto=Decimal("300.00"),
        fecha_emision=date(2026, 1, 20),
        fecha_pago=date(2026, 1, 20),
        emisor_cuit=operador.cuit,
        banco_id=banco.id,
        estado=EstadoCheque.DEBITADO,
        movimiento_id=mov5.id,
    )
    db_session.add(cheque)
    db_session.commit()

    return {
        "cuenta": cuenta,
        "mov1": mov1,
        "mov2": mov2,
        "mov3": mov3,
        "mov4": mov4,
        "mov5": mov5,
        "mov6": mov6,
        "mov7": mov7,
        "mov8": mov8,
        "cheque": cheque,
    }


def test_movimientos_fechas_and_text_filters_and_serialization(client, seeded_movimientos):
    cuenta_id = seeded_movimientos["cuenta"].id

    # Exact fechas CSV
    resp = client.get(
        "/api/finanzas/movimientos",
        params={"cuenta_id": cuenta_id, "fechas": "2026-01-10,2026-01-20"},
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["total"] == 2
    assert {m["id"] for m in data["items"]} == {
        seeded_movimientos["mov1"].id,
        seeded_movimientos["mov5"].id,
    }

    # Verify cheque_id and cuenta.banco are serialized cleanly
    mov5_item = next(m for m in data["items"] if m["id"] == seeded_movimientos["mov5"].id)
    assert mov5_item["cheque_id"] == seeded_movimientos["cheque"].id
    assert mov5_item["cuenta"]["banco"]["nombre_banco"] == "Banco Test"

    # Invalid fechas token returns 0 rows safely
    resp_bad = client.get("/api/finanzas/movimientos", params={"fechas": "not-a-date"})
    assert resp_bad.status_code == 200
    assert resp_bad.json()["total"] == 0

    # Text filter substring + __EMPTY__
    resp_empty_comp = client.get(
        "/api/finanzas/movimientos",
        params={"nro_comprobante": EMPTY_FILTER_VALUE},
    )
    assert resp_empty_comp.status_code == 200
    assert resp_empty_comp.json()["total"] == 1
    assert resp_empty_comp.json()["items"][0]["id"] == seeded_movimientos["mov3"].id

    resp_desc = client.get("/api/finanzas/movimientos", params={"descripcion": "factura"})
    assert resp_desc.status_code == 200
    assert resp_desc.json()["total"] == 1
    assert resp_desc.json()["items"][0]["id"] == seeded_movimientos["mov1"].id


def test_movimientos_concepto_clasificacion_exact_match_and_empty(client, seeded_movimientos):
    # Exact match: "Venta" must NOT match "Venta Especial"
    resp = client.get("/api/finanzas/movimientos", params={"concepto_nombre": "Venta"})
    assert resp.status_code == 200
    data = resp.json()
    assert data["total"] == 1
    assert data["items"][0]["id"] == seeded_movimientos["mov1"].id

    # Multi-select + __EMPTY__
    resp_mix = client.get(
        "/api/finanzas/movimientos",
        params={"concepto_nombre": f"Venta,{EMPTY_FILTER_VALUE}"},
    )
    assert resp_mix.status_code == 200
    assert resp_mix.json()["total"] == 2
    assert {m["id"] for m in resp_mix.json()["items"]} == {
        seeded_movimientos["mov1"].id,
        seeded_movimientos["mov8"].id,
    }

    # Clasificacion __EMPTY__ matches both mov7 (concepto without clasificacion) and mov8 (no concepto)
    resp_cl_empty = client.get(
        "/api/finanzas/movimientos",
        params={"clasificacion_nombre": EMPTY_FILTER_VALUE},
    )
    assert resp_cl_empty.status_code == 200
    assert resp_cl_empty.json()["total"] == 2
    assert {m["id"] for m in resp_cl_empty.json()["items"]} == {
        seeded_movimientos["mov7"].id,
        seeded_movimientos["mov8"].id,
    }


def test_movimientos_numeric_ranges_across_all_6_categories_and_null_concepto(client, seeded_movimientos):
    # Ingreso range: includes INGRESO (mov1=1000, mov2=2500), RESCATE_FCI (mov3=500), PLAZO_FIJO_EGRESOS (mov4=800)
    resp_ing_all = client.get("/api/finanzas/movimientos", params={"ingreso_min": 0})
    assert resp_ing_all.status_code == 200
    assert resp_ing_all.json()["total"] == 4
    assert {m["id"] for m in resp_ing_all.json()["items"]} == {
        seeded_movimientos["mov1"].id,
        seeded_movimientos["mov2"].id,
        seeded_movimientos["mov3"].id,
        seeded_movimientos["mov4"].id,
    }

    # Bounded Ingreso range [600, 1500] -> mov1 (1000), mov4 (800)
    resp_ing_bounded = client.get(
        "/api/finanzas/movimientos",
        params={"ingreso_min": 600, "ingreso_max": 1500},
    )
    assert resp_ing_bounded.status_code == 200
    assert resp_ing_bounded.json()["total"] == 2
    assert {m["id"] for m in resp_ing_bounded.json()["items"]} == {
        seeded_movimientos["mov1"].id,
        seeded_movimientos["mov4"].id,
    }

    # Egreso range: includes EGRESO (mov5=300), SUSCRIPCION_FCI (mov6=1200), PLAZO_FIJO_INGRESOS (mov7=700), AND null concepto (mov8=150)
    resp_eg_all = client.get("/api/finanzas/movimientos", params={"egreso_min": 0})
    assert resp_eg_all.status_code == 200
    assert resp_eg_all.json()["total"] == 4
    assert {m["id"] for m in resp_eg_all.json()["items"]} == {
        seeded_movimientos["mov5"].id,
        seeded_movimientos["mov6"].id,
        seeded_movimientos["mov7"].id,
        seeded_movimientos["mov8"].id,
    }

    # Bounded Egreso range [100, 500] -> mov5 (300) and mov8 (150, null concepto)
    resp_eg_bounded = client.get(
        "/api/finanzas/movimientos",
        params={"egreso_min": 100, "egreso_max": 500},
    )
    assert resp_eg_bounded.status_code == 200
    assert resp_eg_bounded.json()["total"] == 2
    assert {m["id"] for m in resp_eg_bounded.json()["items"]} == {
        seeded_movimientos["mov5"].id,
        seeded_movimientos["mov8"].id,
    }

    # Pagination & limit=-1 compatibility after SQL filtering
    resp_pag = client.get(
        "/api/finanzas/movimientos",
        params={"egreso_min": 0, "skip": 1, "limit": 2},
    )
    assert resp_pag.status_code == 200
    assert resp_pag.json()["total"] == 4
    assert len(resp_pag.json()["items"]) == 2

    resp_unlim = client.get("/api/finanzas/movimientos", params={"limit": -1})
    assert resp_unlim.status_code == 200
    assert resp_unlim.json()["total"] == 8
    assert len(resp_unlim.json()["items"]) == 8


def test_movimientos_cascading_available_options_and_empty_flags(client, seeded_movimientos):
    # Filter by clasificacion=Inversiones -> mov3 (2026-01-15, nro_comp=None), mov4 (2026-01-18, info=""), mov6 (2026-01-22)
    resp = client.get(
        "/api/finanzas/movimientos",
        params={"clasificacion_nombre": "Inversiones"},
    )
    assert resp.status_code == 200
    d = resp.json()

    assert d["available_dates"] == ["2026-01-15", "2026-01-18", "2026-01-22"]
    assert d["available_conceptos"] == [
        "Rescate FCI Concepto",
        "Suscripcion FCI Concepto",
        "Vencimiento Plazo Fijo",
    ]
    assert d["has_empty_nro_comprobante"] is True
    assert d["has_empty_descripcion"] is False
    assert d["has_empty_info_adicional"] is True

    # Self-exclusion: available_clasificaciones still contains Operativo, Inversiones, and __EMPTY__
    assert d["available_clasificaciones"] == [EMPTY_FILTER_VALUE, "Inversiones", "Operativo"]

    # Cross-filtering: ingreso_min=0 narrows available_clasificaciones to Inversiones & Operativo (no __EMPTY__)
    resp_ing = client.get("/api/finanzas/movimientos", params={"ingreso_min": 0})
    assert resp_ing.status_code == 200
    assert resp_ing.json()["available_clasificaciones"] == ["Inversiones", "Operativo"]


def test_movimientos_sorting_with_nulls_last(client, seeded_movimientos):
    # Sort ingreso DESC: 4 Ingresos descending (2500, 1000, 800, 500), then 4 Egresos (NULLS LAST)
    resp_ing_desc = client.get(
        "/api/finanzas/movimientos",
        params={"sort_by": "ingreso", "sort_dir": "desc"},
    )
    assert resp_ing_desc.status_code == 200
    items_desc = resp_ing_desc.json()["items"]
    assert [m["id"] for m in items_desc[:4]] == [
        seeded_movimientos["mov2"].id,
        seeded_movimientos["mov1"].id,
        seeded_movimientos["mov4"].id,
        seeded_movimientos["mov3"].id,
    ]

    # Sort ingreso ASC: 4 Ingresos ascending (500, 800, 1000, 2500), then 4 Egresos (NULLS LAST)
    resp_ing_asc = client.get(
        "/api/finanzas/movimientos",
        params={"sort_by": "ingreso", "sort_dir": "asc"},
    )
    assert resp_ing_asc.status_code == 200
    items_asc = resp_ing_asc.json()["items"]
    assert [m["id"] for m in items_asc[:4]] == [
        seeded_movimientos["mov3"].id,
        seeded_movimientos["mov4"].id,
        seeded_movimientos["mov1"].id,
        seeded_movimientos["mov2"].id,
    ]

    # Sort egreso DESC: 4 Egresos descending (1200, 700, 300, 150), then 4 Ingresos (NULLS LAST)
    resp_eg_desc = client.get(
        "/api/finanzas/movimientos",
        params={"sort_by": "egreso", "sort_dir": "desc"},
    )
    assert resp_eg_desc.status_code == 200
    items_eg_desc = resp_eg_desc.json()["items"]
    assert [m["id"] for m in items_eg_desc[:4]] == [
        seeded_movimientos["mov6"].id,
        seeded_movimientos["mov7"].id,
        seeded_movimientos["mov5"].id,
        seeded_movimientos["mov8"].id,
    ]

    # Sort concepto ASC: non-null conceptos alphabetically, mov8 (None) LAST
    resp_con = client.get(
        "/api/finanzas/movimientos",
        params={"sort_by": "concepto", "sort_dir": "asc"},
    )
    assert resp_con.status_code == 200
    items_con = resp_con.json()["items"]
    assert items_con[-1]["id"] == seeded_movimientos["mov8"].id
