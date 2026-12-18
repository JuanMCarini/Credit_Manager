import csv
import io
from datetime import date
from pathlib import Path

import pandas as pd
import pytest

import src.services.arca_service as arca_service
from src.api.routes.facturacion import (
    CONTABILIUM_CSV_HEADERS,
    generar_contabilium_csv_bytes,
)
from src.database.models import (
    Cliente,
    Cobranza,
    Credito,
    Cuota,
    EstadoCuota,
    Provincia,
    SocioComercial,
    TipoCobranzaEnum,
    TipoCredito,
)
from src.database.models.auth import TipoRolEnum
from src.database.models.creditos.facturacion import Factura
from tests.test_facturacion_arca_finanzas import _make_facturacion_test_client_and_tokens


@pytest.fixture(autouse=True)
def isolated_arca_dir(tmp_path, monkeypatch):
    certs_dir = tmp_path / "certs" / "arca"
    monkeypatch.setattr(arca_service, "ARCA_CERTS_DIR", certs_dir)
    monkeypatch.setattr(arca_service, "ARCA_CONFIG_PATH", certs_dir / "arca_config.json")
    monkeypatch.setattr(arca_service, "ARCA_KEY_PATH", certs_dir / "arca.key")
    monkeypatch.setattr(arca_service, "ARCA_CSR_PATH", certs_dir / "arca.csr")
    monkeypatch.setattr(arca_service, "ARCA_CRT_PATH", certs_dir / "arca.crt")
    monkeypatch.setattr(arca_service, "ARCA_TA_CACHE_PATH", certs_dir / "arca_ta_cache.json")
    return certs_dir


def test_differential_real_csv_row2_exact_match(db_session):
    """
    Differential check against Row 2 of real Contabilium CSV in REFERENCE_DUMP.md:
    LATORRE VIVIANA ANGELICA;;;DNI;17129477;CF;Chubut;;;;Capital + Intereses;12/12/2026;T;FCB;3;6446;;84568,11;35755,73;;17759,3;;;;;;;138083,14;Default: Banco a conciliar;;;12/12/2026;138083,14;1.1.1.24;Cobranza AMUF - 2026-12-11 - Credito: 12998 - Cuota: 7;
    """
    prov = Provincia(nombre="CHUBUT")
    db_session.add(prov)
    db_session.flush()

    socio = SocioComercial(
        razon_social="AMUF",
        cuit="30700000001",
        domicilio_legal="Av. Roca 100",
    )
    db_session.add(socio)
    db_session.flush()

    cli = Cliente(
        cuil="27171294775",
        documento="17129477",
        apellido="LATORRE",
        nombre="VIVIANA ANGELICA",
        id_provincia=prov.id,
        localidad="",
        mail="",
    )
    db_session.add(cli)
    db_session.flush()

    credito = Credito(
        id=12998,
        cliente_cuil=cli.cuil,
        socio_originador_id=socio.id,
        capital=100000.0,
        tna_c_iva=0.5,
        plazo=12,
        fecha_emision=date(2026, 5, 1),
        tipo_credito=TipoCredito.FRANCES,
        dia_vencimiento=10,
    )
    db_session.add(credito)
    db_session.flush()

    cuota = Cuota(
        credito_id=credito.id,
        nro_cuota=7,
        fecha_vencimiento=date(2026, 12, 10),
        capital=35755.73,
        interes=84568.11,
        iva=17759.30,
        estado=EstadoCuota.CANCELADA,
    )
    db_session.add(cuota)
    db_session.flush()

    cob = Cobranza(
        cuota_id=cuota.id,
        tipo_cobranza=TipoCobranzaEnum.COMUN,
        capital=35755.73,
        interes=84568.11,
        iva=17759.30,
        fecha=date(2026, 12, 11),
        facturada=True,
    )
    db_session.add(cob)
    db_session.flush()

    fac = Factura(
        cobranza_id=cob.id,
        origen="COBRANZA",
        punto_venta=3,
        tipo_comprobante=6,
        nro_comprobante=6446,
        fecha_emision=date(2026, 12, 12),
        tipo_doc_receptor="CUIL",
        cuit_cliente=cli.cuil,
        razon_social_receptor="LATORRE, VIVIANA ANGELICA",
        domicilio_receptor=None,
        condicion_iva_receptor="Consumidor Final",
        condicion_iva_receptor_id=5,
        provincia_id=prov.id,
        importe_no_gravado=35755.73,
        neto_gravado_21=84568.11,
        iva_21=17759.30,
        importe_total=138083.14,
        cae="",
        estado_arca="AUTORIZADA_PRODUCCION",
    )
    db_session.add(fac)
    db_session.commit()

    raw = generar_contabilium_csv_bytes([fac])
    assert not raw.startswith(b"\xef\xbb\xbf")
    text = raw.decode("cp1252")
    lines = text.split("\r\n")
    assert lines[-1] == ""  # trailing CRLF
    assert len(lines) == 3

    expected_header = (
        "RazonSocial;Nombre de fantasia;Email;Tipo de Documento;Nro de documento;"
        "Condicion del IVA;Provincia;Ciudad;Domicilio;Web;Concepto;Fecha;Modo;"
        "Tipo Comprobante;Punto de venta;Nro;CAE;Importe Neto;Total No Gravado;"
        "IVA 27%;IVA 21%;IVA 10,5%;IVA 5%;IVA 2,5%;IVA 0,0%;Percepción IVA %;"
        "Percepcion IIBB %; Total ;Forma de Pago (Transferencia, Efectivo, Deposito);"
        "Banco (Nro de Cuenta);Caja (Nombre);FechaPago;Monto pagado;"
        "CodigoCuentaContable;Observaciones;División de negocio"
    )
    expected_row2 = (
        "LATORRE VIVIANA ANGELICA;;;DNI;17129477;CF;Chubut;;;;"
        "Capital + Intereses;12/12/2026;T;FCB;3;6446;;84568,11;35755,73;;17759,3;;;;;;;"
        "138083,14;Default: Banco a conciliar;;;12/12/2026;138083,14;1.1.1.24;"
        "Cobranza AMUF - 2026-12-11 - Credito: 12998 - Cuota: 7;"
    )
    assert lines[0] == expected_header
    assert lines[1] == expected_row2


def test_adversarial_cp1252_delimiters_newlines_and_quotes(db_session):
    """
    Characters outside cp1252 (emojis), cp1252 extended chars (€, smart quotes, ñ, á, ü),
    and CSV-breaking characters (;, CR, LF, ") in text fields and variable params.
    """
    fac = Factura(
        origen="FINANZAS",
        punto_venta=1,
        tipo_comprobante=1,
        nro_comprobante=1,
        fecha_emision=date(2026, 12, 1),
        tipo_doc_receptor="CUIT",
        cuit_cliente="30-71112223-3",
        razon_social_receptor='Empresa "Ñandú" € \u201cSmart\u201d 🚀; SRL\r\nSucursal 2',
        domicilio_receptor="Av. Güemes 123;\nPiso 2",
        condicion_iva_receptor="Responsable Inscripto",
        condicion_iva_receptor_id=1,
        neto_gravado_21=100.00,
        iva_21=21.00,
        importe_total=121.00,
        items_detalle=[
            {"descripcion": "Comisión áéíóú ü 🚀; parte 1\nparte 2", "cantidad": 1, "precio_unitario": 100.0}
        ],
        observaciones='Obs con ; punto y coma\r\ny "comillas" 🚀 €',
    )
    db_session.add(fac)
    db_session.commit()

    raw = generar_contabilium_csv_bytes(
        [fac],
        codigo_cuenta_contable='1.1.1;24\n"extra" 🚀',
        forma_pago='Transf; €\r\n"Banco"',
    )
    # Must encode cleanly to cp1252 without BOM
    decoded = raw.decode("cp1252")
    assert decoded.replace("\r\n", "").count("\n") == 0
    assert decoded.replace("\r\n", "").count("\r") == 0

    rows = list(csv.reader(io.StringIO(decoded), delimiter=";"))
    assert len(rows) == 2
    assert len(rows[0]) == 36
    assert len(rows[1]) == 36

    idx = {h: i for i, h in enumerate(CONTABILIUM_CSV_HEADERS)}
    r = rows[1]
    # Embedded ; replaced with ,; CR/LF replaced with space; emoji replaced with ?; € and ñ preserved
    assert ";" not in r[idx["RazonSocial"]]
    assert "Ñandú" in r[idx["RazonSocial"]]
    assert "€" in r[idx["RazonSocial"]]
    assert "\u201cSmart\u201d" in r[idx["RazonSocial"]]
    assert "?" in r[idx["RazonSocial"]]
    assert ";" not in r[idx["Domicilio"]]
    assert "Güemes" in r[idx["Domicilio"]]
    assert ";" not in r[idx["Concepto"]]
    assert ";" not in r[idx["Observaciones"]]
    assert ";" not in r[idx["CodigoCuentaContable"]]
    assert ";" not in r[idx["Forma de Pago (Transferencia, Efectivo, Deposito)"]]


def test_rounding_zero_empty_historical_cobranza_and_tributes(db_session):
    """
    - 0.004 -> ""
    - 0.005 -> "0,01" (or non-empty rounded to 2 decimals)
    - 17759.30 -> "17759,3"
    - 100.00 -> "100"
    - Negative values -> abs() magnitude
    - Historical COBRANZA invoice with own_sum == 0 -> falls back to f.cobranza
    - percepcion_iva / percepcion_iibb when neto_gravado_total == 0
    - otros_impuestos > 0 folded into Total No Gravado
    """
    cli = Cliente(
        cuil="20123456789",
        documento="12345678",
        apellido="PEREZ",
        nombre="JUAN",
    )
    db_session.add(cli)
    db_session.flush()
    cred = Credito(
        cliente_cuil=cli.cuil,
        capital=5000.0,
        tna_c_iva=0.4,
        plazo=6,
        fecha_emision=date(2026, 1, 1),
        tipo_credito=TipoCredito.FRANCES,
    )
    db_session.add(cred)
    db_session.flush()
    cuota = Cuota(
        credito_id=cred.id,
        nro_cuota=1,
        fecha_vencimiento=date(2026, 2, 1),
        capital=1000.0,
        interes=100.0,
        iva=21.0,
        estado=EstadoCuota.CANCELADA,
    )
    db_session.add(cuota)
    db_session.flush()
    cob = Cobranza(
        cuota_id=cuota.id,
        tipo_cobranza=TipoCobranzaEnum.COMUN,
        capital=1000.0,
        interes=100.0,
        iva=21.0,
        fecha=date(2026, 2, 2),
        facturada=True,
    )
    db_session.add(cob)
    db_session.flush()

    f_hist = Factura(
        cobranza_id=cob.id,
        origen="COBRANZA",
        punto_venta=1,
        tipo_comprobante=6,
        nro_comprobante=1,
        fecha_emision=date(2026, 2, 2),
        cuit_cliente=cli.cuil,
        condicion_iva_receptor="Consumidor Final",
        importe_total=1121.0,
    )
    f_edge = Factura(
        origen="FINANZAS",
        punto_venta=1,
        tipo_comprobante=1,
        nro_comprobante=2,
        fecha_emision=date(2026, 2, 3),
        cuit_cliente="30711122233",
        condicion_iva_receptor="RI",
        importe_no_gravado=0.004,
        neto_gravado_21=0.0,
        neto_gravado_105=0.005,
        iva_21=17759.30,
        iva_105=-100.00,
        percepcion_iva=50.50,
        percepcion_iibb=25.00,
        otros_impuestos=10.25,
        importe_total=17945.05,
    )
    db_session.add_all([f_hist, f_edge])
    db_session.commit()

    raw = generar_contabilium_csv_bytes([f_hist, f_edge])
    rows = list(csv.reader(io.StringIO(raw.decode("cp1252")), delimiter=";"))
    idx = {h: i for i, h in enumerate(CONTABILIUM_CSV_HEADERS)}

    # Historical cobranza fallback
    r_hist = rows[1]
    assert r_hist[idx["Total No Gravado"]] == "1000"
    assert r_hist[idx["Importe Neto"]] == "100"
    assert r_hist[idx["IVA 21%"]] == "21"
    assert r_hist[idx[" Total "]] == "1121"

    # Edge rounding & tributes with zero neto_21
    r_edge = rows[2]
    assert r_edge[idx["Importe Neto"]] == "0,01"  # 0.005 rounded to 0.01
    assert r_edge[idx["Total No Gravado"]] == "10,25"  # 0.004 rounds to 0.00 + otros_impuestos=10.25
    assert r_edge[idx["IVA 21%"]] == "17759,3"
    assert r_edge[idx["IVA 10,5%"]] == "100"
    assert r_edge[idx["Percepción IVA %"]] == "50,5"
    assert r_edge[idx["Percepcion IIBB %"]] == "25"
    assert r_edge[idx[" Total "]] == "17945,05"


def test_document_normalization_variants(db_session):
    """
    Tests DNI 7 digits, DNI 8 digits, CUIT with dashes, "0", None, Cliente cuil vs documento.
    """
    cli = Cliente(cuil="27171294775", documento="17129477", apellido="GOMEZ", nombre="ANA")
    db_session.add(cli)
    db_session.flush()
    cred = Credito(
        cliente_cuil=cli.cuil,
        capital=1000.0,
        tna_c_iva=0.4,
        plazo=1,
        fecha_emision=date(2026, 1, 1),
    )
    db_session.add(cred)
    db_session.flush()
    cuota = Cuota(
        credito_id=cred.id,
        nro_cuota=1,
        fecha_vencimiento=date(2026, 2, 1),
        capital=1000.0,
        interes=0.0,
        iva=0.0,
        estado=EstadoCuota.CANCELADA,
    )
    db_session.add(cuota)
    db_session.flush()
    cob = Cobranza(
        cuota_id=cuota.id,
        tipo_cobranza=TipoCobranzaEnum.COMUN,
        capital=1000.0,
        interes=0.0,
        iva=0.0,
        fecha=date(2026, 2, 1),
        facturada=True,
    )
    db_session.add(cob)
    db_session.flush()

    f_cob_cf = Factura(
        cobranza_id=cob.id,
        origen="COBRANZA",
        punto_venta=1,
        tipo_comprobante=6,
        nro_comprobante=1,
        fecha_emision=date(2026, 2, 1),
        tipo_doc_receptor="CUIL",
        cuit_cliente=cli.cuil,
        condicion_iva_receptor="Consumidor Final",
        importe_total=1000.0,
    )
    f_dni7 = Factura(
        origen="FINANZAS",
        punto_venta=1,
        tipo_comprobante=6,
        nro_comprobante=2,
        fecha_emision=date(2026, 2, 1),
        tipo_doc_receptor="CUIT",
        cuit_cliente="6075228",
        condicion_iva_receptor="Consumidor Final",
        importe_total=100.0,
    )
    f_cuit_dash = Factura(
        origen="FINANZAS",
        punto_venta=1,
        tipo_comprobante=1,
        nro_comprobante=3,
        fecha_emision=date(2026, 2, 1),
        tipo_doc_receptor="CUIT",
        cuit_cliente="20-12345678-9",
        condicion_iva_receptor="Responsable Inscripto",
        importe_total=100.0,
    )
    f_zero = Factura(
        origen="FINANZAS",
        punto_venta=1,
        tipo_comprobante=6,
        nro_comprobante=4,
        fecha_emision=date(2026, 2, 1),
        tipo_doc_receptor="CF",
        cuit_cliente="0",
        condicion_iva_receptor="Consumidor Final",
        importe_total=100.0,
    )
    f_none = Factura(
        origen="FINANZAS",
        punto_venta=1,
        tipo_comprobante=6,
        nro_comprobante=5,
        fecha_emision=date(2026, 2, 1),
        tipo_doc_receptor=None,
        cuit_cliente=None,
        condicion_iva_receptor="Consumidor Final",
        importe_total=100.0,
    )
    db_session.add_all([f_cob_cf, f_dni7, f_cuit_dash, f_zero, f_none])
    db_session.commit()

    raw = generar_contabilium_csv_bytes([f_cob_cf, f_dni7, f_cuit_dash, f_zero, f_none])
    rows = list(csv.reader(io.StringIO(raw.decode("cp1252")), delimiter=";"))
    idx = {h: i for i, h in enumerate(CONTABILIUM_CSV_HEADERS)}

    assert (rows[1][idx["Tipo de Documento"]], rows[1][idx["Nro de documento"]]) == ("DNI", "17129477")
    assert (rows[2][idx["Tipo de Documento"]], rows[2][idx["Nro de documento"]]) == ("DNI", "6075228")
    assert (rows[3][idx["Tipo de Documento"]], rows[3][idx["Nro de documento"]]) == ("CUIT", "20123456789")
    assert (rows[4][idx["Tipo de Documento"]], rows[4][idx["Nro de documento"]]) == ("DNI", "")
    assert (rows[5][idx["Tipo de Documento"]], rows[5][idx["Nro de documento"]]) == ("DNI", "")


def test_all_24_provinces_and_unknown_fallback(db_session):
    expected = {
        "BUENOS AIRES": "Buenos Aires",
        "CATAMARCA": "Catamarca",
        "CORDOBA": "Córdoba",
        "CAPITAL FEDERAL": "Capital Federal",
        "CHACO": "Chaco",
        "CORRIENTES": "Corrientes",
        "CHUBUT": "Chubut",
        "ENTRE RIOS": "Entre Ríos",
        "FORMOSA": "Formosa",
        "JUJUY": "Jujuy",
        "LA PAMPA": "La Pampa",
        "LA RIOJA": "La Rioja",
        "MISIONES": "Misiones",
        "MENDOZA": "Mendoza",
        "NEUQUEN": "Neuquén",
        "RIO NEGRO": "Río Negro",
        "SALTA": "Salta",
        "SANTA CRUZ": "Santa Cruz",
        "SANTIAGO DEL ESTERO": "Santiago del Estero",
        "SANTA FE": "Santa Fe",
        "SAN JUAN": "San Juan",
        "SAN LUIS": "San Luis",
        "TIERRA DEL FUEGO": "Tierra del Fuego",
        "TUCUMAN": "Tucumán",
        "caba": "Capital Federal",
        "isla desconocida": "Isla Desconocida",
    }
    facturas = []
    for idx_n, raw_name in enumerate(expected.keys(), start=1):
        p = Provincia(nombre=raw_name)
        db_session.add(p)
        db_session.flush()
        facturas.append(
            Factura(
                origen="FINANZAS",
                punto_venta=1,
                tipo_comprobante=6,
                nro_comprobante=idx_n,
                fecha_emision=date(2026, 3, 1),
                provincia_id=p.id,
                importe_total=100.0,
            )
        )
    # Also None provincia
    facturas.append(
        Factura(
            origen="FINANZAS",
            punto_venta=1,
            tipo_comprobante=6,
            nro_comprobante=999,
            fecha_emision=date(2026, 3, 1),
            provincia_id=None,
            importe_total=100.0,
        )
    )
    db_session.add_all(facturas)
    db_session.commit()

    raw = generar_contabilium_csv_bytes(facturas)
    rows = list(csv.reader(io.StringIO(raw.decode("cp1252")), delimiter=";"))
    idx = {h: i for i, h in enumerate(CONTABILIUM_CSV_HEADERS)}
    got = [r[idx["Provincia"]] for r in rows[1:]]
    assert got == list(expected.values()) + [""]


def test_condicion_iva_variants_and_comprobante_types(db_session):
    """
    Covers string variants, numeric IDs, fallback from tipo_comprobante,
    and NC/ND/FCE/FCM tipo comprobante codes.
    """
    cases = [
        # (tipo_cbte, cond_str, cond_id, expected_cbte, expected_iva)
        (1, "Responsable Inscripto", None, "FCA", "RI"),
        (1, "IVA Responsable Inscripto", None, "FCA", "RI"),
        (11, "IVA_RESPONSABLE_INSCRIPTO", None, "FCC", "RI"),
        (11, "Monotributo", None, "FCC", "MO"),
        (6, "Exento", None, "FCB", "EX"),
        (6, "Consumidor Final", None, "FCB", "CF"),
        (2, None, 1, "NDA", "RI"),
        (3, None, 6, "NCA", "MO"),
        (7, None, 4, "NDB", "EX"),
        (8, None, 5, "NCB", "CF"),
        (12, None, 13, "NDC", "MO"),
        (13, None, 7, "NCC", "CF"),
        (19, None, None, "FCE", "EX"),  # fallback from letra E
        (51, None, None, "FCM", "RI"),  # fallback from letra M
        (6, None, None, "FCB", "CF"),   # fallback from letra B
        (1, "4", None, "FCA", "EX"),
        (6, "15", None, "FCB", "EX"),
        (6, "16", None, "FCB", "MO"),
    ]
    facturas = []
    for i, (t_cbte, c_str, c_id, _, _) in enumerate(cases, start=1):
        facturas.append(
            Factura(
                origen="FINANZAS",
                punto_venta=1,
                tipo_comprobante=t_cbte,
                nro_comprobante=i,
                fecha_emision=date(2026, 4, 1),
                condicion_iva_receptor=c_str,
                condicion_iva_receptor_id=c_id,
                importe_total=100.0,
            )
        )
    db_session.add_all(facturas)
    db_session.commit()

    raw = generar_contabilium_csv_bytes(facturas)
    rows = list(csv.reader(io.StringIO(raw.decode("cp1252")), delimiter=";"))
    idx = {h: i for i, h in enumerate(CONTABILIUM_CSV_HEADERS)}

    for i, (_, _, _, exp_cbte, exp_iva) in enumerate(cases, start=1):
        assert rows[i][idx["Tipo Comprobante"]] == exp_cbte, f"case {i} tipo"
        assert rows[i][idx["Condicion del IVA"]] == exp_iva, f"case {i} iva"


def test_inverted_date_range_parity_with_libro_iva_and_zip(db_session):
    import zipfile

    f1 = Factura(
        origen="FINANZAS",
        punto_venta=1,
        tipo_comprobante=1,
        nro_comprobante=1,
        fecha_emision=date(2026, 12, 10),
        cuit_cliente="30711122233",
        razon_social_receptor="Test SA",
        condicion_iva_receptor="Responsable Inscripto",
        neto_gravado_21=100.0,
        iva_21=21.0,
        importe_total=121.0,
        estado_arca="AUTORIZADA_PRODUCCION",
    )
    db_session.add(f1)
    db_session.commit()

    app, client, create_token = _make_facturacion_test_client_and_tokens(db_session)
    try:
        token = create_token("fin_inv@test.com", TipoRolEnum.RESPONSABLE_FINANZAS)
        headers = {"Authorization": f"Bearer {token}"}
        params = {"fecha_desde": "2026-12-20", "fecha_hasta": "2026-12-01"}
        with client:
            r_csv = client.get("/api/v1/facturacion/contabilium-csv", params=params, headers=headers)
            r_iva = client.get("/api/v1/facturacion/libro-iva", params=params, headers=headers)
            r_zip = client.get("/api/v1/facturacion/descargar-masivo", params=params, headers=headers)
        assert r_csv.status_code == 200
        assert r_iva.status_code == 200
        assert r_zip.status_code == 200

        csv_rows = list(csv.reader(io.StringIO(r_csv.content.decode("cp1252")), delimiter=";"))
        assert len(csv_rows) == 1  # only headers
        assert len(pd.read_excel(io.BytesIO(r_iva.content))) == 0
        with zipfile.ZipFile(io.BytesIO(r_zip.content)) as zf:
            assert len(zf.namelist()) == 0
    finally:
        app.dependency_overrides.clear()
