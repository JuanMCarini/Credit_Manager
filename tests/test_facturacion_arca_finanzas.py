from datetime import date
import io
import pandas as pd
import pytest
from fastapi import HTTPException

from src.database.models import Provincia, SocioComercial
from src.api.routes.facturacion import (
    EmitirFacturaIndividualRequest,
    ItemFacturaInput,
    emitir_factura_individual,
    get_facturas_emitidas,
    get_receptores_facturacion,
    get_tipos_comprobante,
    descargar_pdf_individual,
    descargar_libro_iva,
)
from src.api.routes.posicion_iva import calcular_posicion as calcular_posicion_iva
from src.api.routes.posicion_iibb import calcular_posicion as calcular_posicion_iibb
import src.services.arca_service as arca_service


@pytest.fixture(autouse=True)
def isolated_arca_dir(tmp_path, monkeypatch):
    """Redirige los archivos de ARCA a un directorio temporal aislado (modo mock por defecto) para no tocar data/certs/arca real."""
    certs_dir = tmp_path / "certs" / "arca"
    monkeypatch.setattr(arca_service, "ARCA_CERTS_DIR", certs_dir)
    monkeypatch.setattr(arca_service, "ARCA_CONFIG_PATH", certs_dir / "arca_config.json")
    monkeypatch.setattr(arca_service, "ARCA_KEY_PATH", certs_dir / "arca.key")
    monkeypatch.setattr(arca_service, "ARCA_CSR_PATH", certs_dir / "arca.csr")
    monkeypatch.setattr(arca_service, "ARCA_CRT_PATH", certs_dir / "arca.crt")
    monkeypatch.setattr(arca_service, "ARCA_TA_CACHE_PATH", certs_dir / "arca_ta_cache.json")
    return certs_dir


def test_catalogo_tipos_y_receptores(db_session):
    prov = Provincia(nombre="Santa Fe")
    socio = SocioComercial(
        razon_social="Inversora Litoral SA",
        cuit="30712345678",
        domicilio_legal="San Martín 1200, Rosario",
    )
    db_session.add_all([prov, socio])
    db_session.commit()

    tipos = get_tipos_comprobante()
    codigos = {t["codigo"] for t in tipos}
    # Verificar presencia de Facturas A, B, C, M, E, Notas de Crédito/Débito, Recibos y FCE MiPyME
    for esperado in (1, 2, 3, 4, 6, 7, 8, 9, 11, 12, 13, 15, 19, 20, 21, 51, 52, 53, 54, 201, 202, 203, 206, 211):
        assert esperado in codigos

    rec_data = get_receptores_facturacion(db=db_session)
    assert any(r["nro_doc"] == "30712345678" for r in rec_data["receptores"])
    assert any(p["nombre"] == "Santa Fe" for p in rec_data["provincias"])


def test_emision_individual_multitipo_correlatividad_y_validaciones(db_session):
    prov = Provincia(nombre="Córdoba")
    db_session.add(prov)
    db_session.commit()

    # 1. Factura A sin CUIT válido de 11 dígitos debe rechazarse
    with pytest.raises(HTTPException) as exc_cuit:
        emitir_factura_individual(
            EmitirFacturaIndividualRequest(
                punto_venta=2,
                tipo_comprobante=1,
                cuit_cliente="12345",
                razon_social_receptor="Empresa Inválida",
                items=[ItemFacturaInput(descripcion="Asesoramiento", cantidad=1, precio_unitario=10000, alicuota_iva="21")],
            ),
            db=db_session,
        )
    assert exc_cuit.value.status_code == 400

    # 2. Nota de Crédito sin comprobante asociado debe rechazarse
    with pytest.raises(HTTPException) as exc_nc:
        emitir_factura_individual(
            EmitirFacturaIndividualRequest(
                punto_venta=2,
                tipo_comprobante=3,
                cuit_cliente="30711122233",
                razon_social_receptor="Cliente RI SA",
                items=[ItemFacturaInput(descripcion="Anulación", cantidad=1, precio_unitario=5000, alicuota_iva="21")],
            ),
            db=db_session,
        )
    assert exc_nc.value.status_code == 400

    # 3. Emitir dos Facturas A seguidas en PV 2 -> correlatividad 1 y 2
    f1 = emitir_factura_individual(
        EmitirFacturaIndividualRequest(
            punto_venta=2,
            tipo_comprobante=1,
            fecha_emision=date(2026, 6, 10),
            cuit_cliente="30711122233",
            razon_social_receptor="Cliente RI SA",
            condicion_iva_receptor="Responsable Inscripto",
            provincia_id=prov.id,
            items=[
                ItemFacturaInput(descripcion="Comisión estructuración", cantidad=1, precio_unitario=100000, alicuota_iva="21"),
                ItemFacturaInput(descripcion="Servicio técnico", cantidad=2, precio_unitario=20000, alicuota_iva="10.5"),
            ],
        ),
        db=db_session,
    )
    assert f1["nro_comprobante"] == 1
    assert f1["letra"] == "A"
    # Neto = 100.000 + 40.000 = 140.000 | IVA = 21.000 + 4.200 = 25.200 | Total = 165.200
    assert f1["importe_total"] == pytest.approx(165200.0)

    f2 = emitir_factura_individual(
        EmitirFacturaIndividualRequest(
            punto_venta=2,
            tipo_comprobante=1,
            fecha_emision=date(2026, 6, 11),
            cuit_cliente="30711122233",
            razon_social_receptor="Cliente RI SA",
            condicion_iva_receptor="Responsable Inscripto",
            provincia_id=prov.id,
            items=[
                ItemFacturaInput(descripcion="Gestión de cartera", cantidad=1, precio_unitario=50000, alicuota_iva="21"),
            ],
        ),
        db=db_session,
    )
    assert f2["nro_comprobante"] == 2
    assert f2["importe_total"] == pytest.approx(60500.0)

    # 4. Emitir Factura B (6), Factura C (11), Factura M (51), Factura E (19) y FCE MiPyME A (201)
    fb = emitir_factura_individual(
        EmitirFacturaIndividualRequest(
            punto_venta=2,
            tipo_comprobante=6,
            fecha_emision=date(2026, 6, 12),
            tipo_doc_receptor="DNI",
            cuit_cliente="30111222",
            razon_social_receptor="Juan Consumidor",
            condicion_iva_receptor="Consumidor Final",
            provincia_id=prov.id,
            items=[ItemFacturaInput(descripcion="Cargo administrativo", cantidad=1, precio_unitario=12100, alicuota_iva="21")],
        ),
        db=db_session,
    )
    assert fb["letra"] == "B"
    assert fb["nro_comprobante"] == 1
    assert fb["importe_total"] == pytest.approx(12100.0)

    fc = emitir_factura_individual(
        EmitirFacturaIndividualRequest(
            punto_venta=2,
            tipo_comprobante=11,
            fecha_emision=date(2026, 6, 12),
            razon_social_receptor="Monotributista Receptor",
            items=[ItemFacturaInput(descripcion="Servicio exento C", cantidad=1, precio_unitario=15000, alicuota_iva="EXENTO")],
        ),
        db=db_session,
    )
    assert fc["letra"] == "C"
    assert fc["importe_total"] == pytest.approx(15000.0)

    fm = emitir_factura_individual(
        EmitirFacturaIndividualRequest(
            punto_venta=2,
            tipo_comprobante=51,
            fecha_emision=date(2026, 6, 12),
            cuit_cliente="30799988877",
            razon_social_receptor="Receptor Clase M SA",
            items=[ItemFacturaInput(descripcion="Honorarios M", cantidad=1, precio_unitario=10000, alicuota_iva="21")],
        ),
        db=db_session,
    )
    assert fm["letra"] == "M"
    assert fm["importe_total"] == pytest.approx(12100.0)

    fe = emitir_factura_individual(
        EmitirFacturaIndividualRequest(
            punto_venta=2,
            tipo_comprobante=19,
            fecha_emision=date(2026, 6, 12),
            cuit_cliente="55000000018",
            razon_social_receptor="Foreign Corp LLC",
            condicion_iva_receptor="Cliente del Exterior",
            items=[ItemFacturaInput(descripcion="Exportación de software", cantidad=1, precio_unitario=25000, alicuota_iva="EXENTO")],
        ),
        db=db_session,
    )
    assert fe["letra"] == "E"
    assert fe["importe_total"] == pytest.approx(25000.0)

    fce = emitir_factura_individual(
        EmitirFacturaIndividualRequest(
            punto_venta=2,
            tipo_comprobante=201,
            fecha_emision=date(2026, 6, 12),
            cuit_cliente="30711122233",
            razon_social_receptor="Gran Empresa SA",
            cbu_emisor="0720000720000000123456",
            items=[ItemFacturaInput(descripcion="Consultoría FCE MiPyME", cantidad=1, precio_unitario=200000, alicuota_iva="21")],
        ),
        db=db_session,
    )
    assert fce["tipo_comprobante"] == 201
    assert fce["importe_total"] == pytest.approx(242000.0)


def test_impacto_iva_iibb_libro_iva_y_pdf_con_nota_de_credito(db_session):
    prov_ba = Provincia(nombre="Buenos Aires")
    db_session.add(prov_ba)
    db_session.commit()

    # 1. Emitir Factura A en Julio 2026: Neto = $100.000, IVA 21% = $21.000, Total = $121.000
    fac_a = emitir_factura_individual(
        EmitirFacturaIndividualRequest(
            punto_venta=5,
            tipo_comprobante=1,
            fecha_emision=date(2026, 7, 15),
            cuit_cliente="30744455566",
            razon_social_receptor="Fiduciaria del Sur SA",
            condicion_iva_receptor="Responsable Inscripto",
            provincia_id=prov_ba.id,
            items=[
                ItemFacturaInput(
                    descripcion="Comisión de administración financiera",
                    cantidad=1,
                    precio_unitario=100000.0,
                    alicuota_iva="21",
                )
            ],
        ),
        db=db_session,
    )

    # 2. Emitir Nota de Crédito A (código 3) vinculada a fac_a por Neto = $30.000, IVA 21% = $6.300, Total = $36.300
    nc_a = emitir_factura_individual(
        EmitirFacturaIndividualRequest(
            punto_venta=5,
            tipo_comprobante=3,
            fecha_emision=date(2026, 7, 20),
            cuit_cliente="30744455566",
            razon_social_receptor="Fiduciaria del Sur SA",
            condicion_iva_receptor="Responsable Inscripto",
            provincia_id=prov_ba.id,
            comprobante_asociado_id=fac_a["id"],
            items=[
                ItemFacturaInput(
                    descripcion="Bonificación sobre comisión de administración",
                    cantidad=1,
                    precio_unitario=30000.0,
                    alicuota_iva="21",
                )
            ],
        ),
        db=db_session,
    )

    # 3. Verificar listado de emitidas y KPIs netos ($121.000 - $36.300 = $84.700; IVA $21.000 - $6.300 = $14.700)
    listado = get_facturas_emitidas(
        skip=0,
        limit=100,
        fecha_desde=date(2026, 7, 1),
        fecha_hasta=date(2026, 7, 31),
        origen="FINANZAS",
        punto_venta=None,
        tipo_comprobante=None,
        search=None,
        db=db_session,
    )
    assert listado["total"] == 2
    assert listado["kpis"]["total_facturado_neto"] == pytest.approx(84700.0)
    assert listado["kpis"]["total_iva_debito"] == pytest.approx(14700.0)
    assert listado["kpis"]["total_notas_credito"] == pytest.approx(36300.0)

    # 4. Verificar impacto en Posición de IVA (Julio 2026): IVA Ventas = $21.000 - $6.300 = $14.700
    pos_iva = calcular_posicion_iva(anio=2026, mes=7, db=db_session)
    assert pos_iva["iva_ventas"] == pytest.approx(14700.0)

    # 5. Verificar impacto en Posición de IIBB (Julio 2026): Base neta Buenos Aires = $100.000 - $30.000 = $70.000
    pos_iibb = calcular_posicion_iibb(anio=2026, mes=7, db=db_session)
    prov_entry = next(
        (v for v in pos_iibb["ventas_por_provincia"] if v["provincia"] == "Buenos Aires"),
        None,
    )
    assert prov_entry is not None
    assert prov_entry["neto"] == pytest.approx(70000.0)

    # 6. Verificar Libro IVA Ventas Excel (Nota de Crédito con signo negativo)
    res_libro = descargar_libro_iva(
        fecha_desde=date(2026, 7, 1),
        fecha_hasta=date(2026, 7, 31),
        db=db_session,
    )
    df_libro = pd.read_excel(io.BytesIO(res_libro.body))
    assert len(df_libro) == 2
    row_nc = df_libro[df_libro["Tipo Comprobante"] == "Nota de Crédito A"].iloc[0]
    assert float(row_nc["GRAVADO"]) == pytest.approx(-30000.0)
    assert float(row_nc["IVA"]) == pytest.approx(-6300.0)
    assert float(row_nc["Importe Total"]) == pytest.approx(-36300.0)

    # 7. Verificar descarga de PDF individual (firma %PDF-)
    res_pdf = descargar_pdf_individual(factura_id=fac_a["id"], db=db_session)
    assert res_pdf.media_type == "application/pdf"
    assert res_pdf.body.startswith(b"%PDF-")

    res_pdf_nc = descargar_pdf_individual(factura_id=nc_a["id"], db=db_session)
    assert res_pdf_nc.body.startswith(b"%PDF-")

    # 8. Verificar estado de NC parcial en el listado y bloqueo cuando se supera el saldo o se anula el 100%
    fac_item_parcial = next(it for it in listado["items"] if it["id"] == fac_a["id"])
    assert fac_item_parcial["tiene_nc_parcial"] is True
    assert fac_item_parcial["anulada_por_nc"] is False
    assert fac_item_parcial["saldo_pendiente_nc"] == pytest.approx(84700.0)

    # Intentar emitir una NC que supere el saldo restante ($84.700) debe fallar con 400
    with pytest.raises(HTTPException) as exc_exceso:
        emitir_factura_individual(
            EmitirFacturaIndividualRequest(
                punto_venta=5,
                tipo_comprobante=3,
                fecha_emision=date(2026, 7, 22),
                cuit_cliente="30744455566",
                razon_social_receptor="Fiduciaria del Sur SA",
                comprobante_asociado_id=fac_a["id"],
                items=[ItemFacturaInput(descripcion="Exceso NC", cantidad=1, precio_unitario=80000.0, alicuota_iva="21")],
            ),
            db=db_session,
        )
    assert exc_exceso.value.status_code == 400

    # Emitir NC por el saldo exacto restante (Neto $70.000 + IVA $14.700 = $84.700)
    emitir_factura_individual(
        EmitirFacturaIndividualRequest(
            punto_venta=5,
            tipo_comprobante=3,
            fecha_emision=date(2026, 7, 25),
            cuit_cliente="30744455566",
            razon_social_receptor="Fiduciaria del Sur SA",
            comprobante_asociado_id=fac_a["id"],
            items=[ItemFacturaInput(descripcion="Anulación saldo restante", cantidad=1, precio_unitario=70000.0, alicuota_iva="21")],
        ),
        db=db_session,
    )

    listado_final = get_facturas_emitidas(
        skip=0,
        limit=100,
        fecha_desde=date(2026, 7, 1),
        fecha_hasta=date(2026, 7, 31),
        origen="FINANZAS",
        punto_venta=None,
        tipo_comprobante=None,
        search=None,
        db=db_session,
    )
    fac_item_final = next(it for it in listado_final["items"] if it["id"] == fac_a["id"])
    assert fac_item_final["anulada_por_nc"] is True
    assert fac_item_final["tiene_nc_parcial"] is False
    assert fac_item_final["saldo_pendiente_nc"] == pytest.approx(0.0)

    # Intentar emitir una nueva NC sobre la factura ya anulada al 100% debe fallar con 400
    with pytest.raises(HTTPException) as exc_anulada:
        emitir_factura_individual(
            EmitirFacturaIndividualRequest(
                punto_venta=5,
                tipo_comprobante=3,
                fecha_emision=date(2026, 7, 26),
                cuit_cliente="30744455566",
                razon_social_receptor="Fiduciaria del Sur SA",
                comprobante_asociado_id=fac_a["id"],
                items=[ItemFacturaInput(descripcion="NC extra", cantidad=1, precio_unitario=100.0, alicuota_iva="21")],
            ),
            db=db_session,
        )
    assert exc_anulada.value.status_code == 400


def test_factura_b_redondeo_exacto_y_consulta_padron(db_session):
    """
    Verifica que en Factura B con precio final $100.00 (IVA 21% incluido):
      - neto_21 = $82.64
      - iva_21 = $17.36 (por diferencia exacta bruto - neto)
      - importe_total = $100.00 (sin desfase de $0.01)
    Y verifica el endpoint de consulta de CUIT en padrón con sugerencia de provincia.
    """
    from src.api.routes.facturacion import consultar_cuit_padron_arca
    import asyncio

    prov_caba = Provincia(nombre="Capital Federal")
    db_session.add(prov_caba)
    db_session.commit()

    fb_100 = emitir_factura_individual(
        EmitirFacturaIndividualRequest(
            punto_venta=1,
            tipo_comprobante=6,
            fecha_emision=date(2026, 8, 10),
            tipo_doc_receptor="DNI",
            cuit_cliente="28999111",
            razon_social_receptor="Consumidor Redondeo",
            condicion_iva_receptor="Consumidor Final",
            items=[
                ItemFacturaInput(
                    descripcion="Servicio redondo $100 final",
                    cantidad=1,
                    precio_unitario=100.0,
                    alicuota_iva="21",
                )
            ],
        ),
        db=db_session,
    )
    assert fb_100["neto_gravado_21"] == pytest.approx(82.64)
    assert fb_100["iva_21"] == pytest.approx(17.36)
    assert fb_100["importe_total"] == pytest.approx(100.00)

    padron_res = consultar_cuit_padron_arca("30-71234567-8", db=db_session)
    assert padron_res["cuit"] == "30712345678"
    assert padron_res["condicion_iva_receptor_id"] == 1
    assert padron_res["provincia_id_sugerida"] == prov_caba.id


def test_facturacion_masiva_cobranzas_repregunta_entorno_real(db_session, tmp_path, monkeypatch):
    """
    Verifica que POST /api/v1/facturacion/procesar exija confirmar_real=True
    cuando ARCA está configurado en homologacion o produccion.
    """
    import src.services.arca_service as arca_service
    from src.api.routes.facturacion import ProcesarRequest, procesar_facturacion

    certs_dir = tmp_path / "certs_batch" / "arca"
    monkeypatch.setattr(arca_service, "ARCA_CERTS_DIR", certs_dir)
    monkeypatch.setattr(arca_service, "ARCA_CONFIG_PATH", certs_dir / "arca_config.json")

    arca_service.save_arca_config(
        {
            "environment": "homologacion",
            "cuit": "30712345678",
            "punto_venta_default": 2,
        }
    )

    with pytest.raises(HTTPException) as exc_conf:
        procesar_facturacion(
            ProcesarRequest(
                fecha_desde=date(2026, 8, 1),
                fecha_hasta=date(2026, 8, 31),
                confirmar_real=False,
            ),
            db=db_session,
        )
    assert exc_conf.value.status_code == 400
    assert "confirmar explícitamente" in exc_conf.value.detail.lower()


def test_separacion_facturas_mock_en_entorno_real(db_session, tmp_path, monkeypatch):
    """
    Verifica que cuando el entorno ARCA es real (homologacion/produccion), las facturas
    con estado_arca='MOCK' no contaminen get_ultima_fecha_factura, Libro IVA, Posición IVA,
    Posición IIBB ni get_facturas_emitidas en producción.
    """
    import src.services.arca_service as arca_service
    from src.database.models.creditos.facturacion import Factura
    from src.api.routes.facturacion import get_ultima_fecha_factura

    certs_dir = tmp_path / "certs_sep" / "arca"
    monkeypatch.setattr(arca_service, "ARCA_CERTS_DIR", certs_dir)
    monkeypatch.setattr(arca_service, "ARCA_CONFIG_PATH", certs_dir / "arca_config.json")

    prov = Provincia(nombre="Mendoza")
    db_session.add(prov)
    db_session.commit()

    f_mock = Factura(
        origen="FINANZAS",
        punto_venta=1,
        tipo_comprobante=1,
        nro_comprobante=99,
        fecha_emision=date(2026, 9, 25),
        cuit_cliente="30711122233",
        razon_social_receptor="Mock SA",
        provincia_id=prov.id,
        neto_gravado_21=10000.0,
        iva_21=2100.0,
        importe_total=12100.0,
        cae="70000000000001",
        estado_arca="MOCK",
    )
    f_real = Factura(
        origen="FINANZAS",
        punto_venta=1,
        tipo_comprobante=1,
        nro_comprobante=1,
        fecha_emision=date(2026, 9, 10),
        cuit_cliente="30744455566",
        razon_social_receptor="Real SA",
        provincia_id=prov.id,
        neto_gravado_21=5000.0,
        iva_21=1050.0,
        importe_total=6050.0,
        cae="75111122223333",
        estado_arca="AUTORIZADA_PRODUCCION",
    )
    db_session.add_all([f_mock, f_real])
    db_session.commit()

    arca_service.save_arca_config(
        {"environment": "produccion", "cuit": "30712345678", "punto_venta_default": 1}
    )

    # Última fecha en producción debe ignorar la factura MOCK del 25/09 y devolver 10/09
    ultima = get_ultima_fecha_factura(db=db_session)
    assert ultima["ultima_fecha"] == "2026-09-10"

    # Listado y KPIs en producción excluyen MOCK por defecto
    listado = get_facturas_emitidas(
        skip=0,
        limit=100,
        fecha_desde=date(2026, 9, 1),
        fecha_hasta=date(2026, 9, 30),
        origen="FINANZAS",
        db=db_session,
    )
    assert listado["total"] == 1
    assert listado["items"][0]["razon_social_receptor"] == "Real SA"
    assert listado["kpis"]["total_iva_debito"] == pytest.approx(1050.0)

    # Posición IVA e IIBB también excluyen MOCK
    pos_iva = calcular_posicion_iva(anio=2026, mes=9, db=db_session)
    assert pos_iva["iva_ventas"] == pytest.approx(1050.0)

    pos_iibb = calcular_posicion_iibb(anio=2026, mes=9, db=db_session)
    prov_mza = next(v for v in pos_iibb["ventas_por_provincia"] if v["provincia"] == "Mendoza")
    assert prov_mza["neto"] == pytest.approx(5000.0)

    # Libro IVA Excel excluye MOCK
    res_libro = descargar_libro_iva(
        fecha_desde=date(2026, 9, 1),
        fecha_hasta=date(2026, 9, 30),
        db=db_session,
    )
    df_libro = pd.read_excel(io.BytesIO(res_libro.body))
    assert len(df_libro) == 1
    assert df_libro.iloc[0]["Razón Social"] == "Real SA"


def test_circuit_breaker_lote_cobranzas_ante_error_estructural_vs_puntual(
    db_session, dummy_cliente, dummy_cartera, tmp_path, monkeypatch
):
    """
    Verifica que procesar_facturacion_pendiente:
      1. Detenga el lote inmediatamente en el primer fallo ante un error estructural (ej. 502 o código 600).
      2. Continúe procesando el resto del lote ante un error puntual de una cobranza (ej. 400 código 10015).
    """
    import src.services.arca_service as arca_service
    from src.services.arca_service import ArcaService, ArcaServiceError
    from src.database.models import Credito, Cuota, EstadoCuota, TipoCredito, Cobranza, TipoCobranzaEnum
    from src.logic.creditos.facturacion import procesar_facturacion_pendiente

    certs_dir = tmp_path / "certs_cb" / "arca"
    monkeypatch.setattr(arca_service, "ARCA_CERTS_DIR", certs_dir)
    monkeypatch.setattr(arca_service, "ARCA_CONFIG_PATH", certs_dir / "arca_config.json")
    arca_service.save_arca_config({"environment": "homologacion", "cuit": "30712345678", "punto_venta_default": 1})

    credito = Credito(
        cliente_cuil=dummy_cliente.cuil,
        cartera_id=dummy_cartera.id,
        capital=3000.0,
        tna_c_iva=0.5,
        plazo=3,
        fecha_emision=date(2026, 10, 1),
        tipo_credito=TipoCredito.FRANCES,
        dia_vencimiento=10,
    )
    db_session.add(credito)
    db_session.flush()

    cuotas = [
        Cuota(
            credito_id=credito.id,
            nro_cuota=i,
            fecha_vencimiento=date(2026, 10, 10),
            capital=100.0,
            interes=20.0,
            iva=4.20,
            estado=EstadoCuota.CANCELADA,
        )
        for i in (1, 2, 3)
    ]
    db_session.add_all(cuotas)
    db_session.flush()

    cobranzas = [
        Cobranza(
            cuota_id=c.id,
            tipo_cobranza=TipoCobranzaEnum.COMUN,
            capital=100.0,
            interes=20.0,
            iva=4.20,
            fecha=date(2026, 10, 10),
            facturada=False,
        )
        for c in cuotas
    ]
    db_session.add_all(cobranzas)
    db_session.commit()
    cob_ids = [c.id for c in cobranzas]

    # Caso 1: Error estructural (HTTP 502) -> debe abortar en la primera llamada sin intentar las otras 2
    llamadas_estructural = {"count": 0}

    def fake_emitir_estructural(self, **kwargs):
        llamadas_estructural["count"] += 1
        raise ArcaServiceError("Error de red al conectar con WSFEv1", status_http=502)

    monkeypatch.setattr(ArcaService, "emitir_factura", fake_emitir_estructural)
    res_abort = procesar_facturacion_pendiente(
        db_session,
        cobranza_ids=cob_ids,
        fecha_emision=date(2026, 11, 17),
        retornar_detalle=True,
    )
    assert llamadas_estructural["count"] == 1
    assert res_abort["procesadas"] == 0
    assert len(res_abort["errores"]) == 1
    assert res_abort["lote_abortado"] is True
    assert "Error de red" in res_abort["motivo_aborto"]

    # Todas las cobranzas siguen con facturada=False
    assert db_session.query(Cobranza).filter(Cobranza.id.in_(cob_ids), Cobranza.facturada == False).count() == 3

    # Caso 2: Error puntual (400 / código 10015) en la 1ra cobranza -> debe continuar y emitir las 2 restantes
    llamadas_puntual = {"count": 0}

    def fake_emitir_puntual(self, **kwargs):
        llamadas_puntual["count"] += 1
        if llamadas_puntual["count"] == 1:
            raise ArcaServiceError("ARCA rechazó el comprobante: [10015] DocNro inválido", code="10015", status_http=400)
        return {
            "nro_comprobante": llamadas_puntual["count"],
            "cae": f"7500000000000{llamadas_puntual['count']}",
            "vencimiento_cae": date(2026, 11, 27),
            "fecha_emision": date(2026, 11, 17),
            "importe_total": kwargs["importe_total"],
            "punto_venta": kwargs["punto_venta"],
            "tipo_comprobante": kwargs["tipo_comprobante"],
            "cuit_cliente": kwargs.get("cuit_cliente"),
        }

    monkeypatch.setattr(ArcaService, "emitir_factura", fake_emitir_puntual)
    res_cont = procesar_facturacion_pendiente(
        db_session,
        cobranza_ids=cob_ids,
        fecha_emision=date(2026, 11, 17),
        retornar_detalle=True,
    )
    assert llamadas_puntual["count"] == 3
    assert res_cont["procesadas"] == 2
    assert len(res_cont["errores"]) == 1
    assert res_cont["lote_abortado"] is False
    assert res_cont["motivo_aborto"] is None
    assert db_session.query(Cobranza).filter(Cobranza.id.in_(cob_ids), Cobranza.facturada == False).count() == 1


def test_pdf_footer_no_overlap_observaciones_qr_and_unescapes_html():
    from types import SimpleNamespace
    from pypdf import PdfReader
    from reportlab.lib.units import cm
    from src.api.routes.facturacion import generar_factura_pdf_bytes
    from src.database.models.creditos.facturacion import Factura

    factura = Factura(
        id=999,
        origen="FINANZAS",
        punto_venta=4,
        tipo_comprobante=1,
        nro_comprobante=1,
        fecha_emision=date(2026, 12, 18),
        concepto_arca=2,
        tipo_doc_receptor="CUIT",
        cuit_cliente="20363297588",
        razon_social_receptor="CARINI JUAN MARTIN",
        domicilio_receptor="D&apos;ORBIGNY 312, BAHIA BLANCA, BUENOS AIRES",
        condicion_iva_receptor="Monotributista",
        neto_gravado_21=1000.0,
        iva_21=210.0,
        importe_total=1210.0,
        cae="86518567356400",
        vencimiento_cae=date(2026, 12, 28),
        observaciones="Test",
        items_detalle=[
            {
                "descripcion": "Servicios Informaticos",
                "cantidad": 1,
                "precio_unitario": 1000.0,
                "subtotal": 1000.0,
            }
        ],
    )
    company = SimpleNamespace(
        razon_social="Neocredit S.A.",
        cuit="30717558142",
        domicilio="19 de Mayo 486, Bahía Blanca, Bs. As.",
    )

    pdf_bytes = generar_factura_pdf_bytes(factura, company)
    reader = PdfReader(io.BytesIO(pdf_bytes))
    assert len(reader.pages) == 1

    extracted = reader.pages[0].extract_text()
    assert "D'ORBIGNY 312" in extracted
    assert "&apos;" not in extracted

    import re
    stream_text = reader.pages[0].get_contents().get_data().decode("latin1")
    y_by_label = {}
    for label in ("Observaciones:", "Comprobante Autorizado por ARCA", "CAE Nro:"):
        m = re.search(rf"1 0 0 1 [\d.]+ ([\d.]+) Tm \({re.escape(label)}\) Tj", stream_text)
        assert m is not None, f"No se encontró coordenada Tm para '{label}'"
        y_by_label[label] = float(m.group(1))

    # Observaciones debe quedar en la franja superior por encima de la línea del QR (3.8 cm)
    assert y_by_label["Observaciones:"] > 3.8 * cm
    assert y_by_label["Comprobante Autorizado por ARCA"] < 3.8 * cm
    assert y_by_label["Observaciones:"] > y_by_label["Comprobante Autorizado por ARCA"]
    assert y_by_label["Comprobante Autorizado por ARCA"] > y_by_label["CAE Nro:"]


EXPECTED_CONTABILIUM_HEADERS = [
    "RazonSocial",
    "Nombre de fantasia",
    "Email",
    "Tipo de Documento",
    "Nro de documento",
    "Condicion del IVA",
    "Provincia",
    "Ciudad",
    "Domicilio",
    "Web",
    "Concepto",
    "Fecha",
    "Modo",
    "Tipo Comprobante",
    "Punto de venta",
    "Nro",
    "CAE",
    "Importe Neto",
    "Total No Gravado",
    "IVA 27%",
    "IVA 21%",
    "IVA 10,5%",
    "IVA 5%",
    "IVA 2,5%",
    "IVA 0,0%",
    "Percepción IVA %",
    "Percepcion IIBB %",
    " Total ",
    "Forma de Pago (Transferencia, Efectivo, Deposito)",
    "Banco (Nro de Cuenta)",
    "Caja (Nombre)",
    "FechaPago",
    "Monto pagado",
    "CodigoCuentaContable",
    "Observaciones",
    "División de negocio",
]


def _make_facturacion_test_client_and_tokens(db_session):
    from fastapi.testclient import TestClient
    from src.api.dependencies.auth import create_access_token, get_password_hash
    from src.api.main import app
    from src.database.connection import get_db
    from src.database.models.auth import ModoAlcanceExternoEnum, Rol, TipoRolEnum, Usuario

    def create_token(email: str, rol_enum: TipoRolEnum) -> str:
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
            nombre_completo=f"User {rol_enum.value}",
            is_active=True,
            rol_id=rol.id,
            modo_alcance=modo,
        )
        db_session.add(user)
        db_session.commit()
        return create_access_token({"sub": user.email})

    def override_get_db():
        try:
            yield db_session
        finally:
            pass

    app.dependency_overrides[get_db] = override_get_db
    return app, TestClient(app), create_token


def test_contabilium_csv_format_encoding_cobranza_finanzas_nc_and_defaults(db_session):
    """
    Valida el contrato completo del CSV Contabilium en GET /api/v1/facturacion/contabilium-csv:
      - Exactamente 36 encabezados en orden y ortografía exacta (' Total ', Percepción IVA %, etc.)
      - Codificación cp1252 sin BOM y fin de línea CRLF (\\r\\n) con delimitador ';'
      - Decimales con coma sin '$' ni separador de miles, y celdas numéricas sin importe vacías (sin '0')
      - Condicion del IVA: CF, RI, MO, EX
      - Facturas reales de COBRANZA (DNI, provincia Title Case con tildes, Capital + Intereses / Penalty,
        Modo=T, FCB, Punto de venta y Nro sin ceros a la izquierda, FechaPago, Observaciones real y fallback Propio)
      - Facturas de FINANZAS (items, percepciones ARS, otros_impuestos en Total No Gravado, NC en positivo)
    """
    import csv
    from src.database.models import (
        Cartera,
        Cliente,
        Cobranza,
        Credito,
        Cuota,
        EstadoCuota,
        TipoCobranzaEnum,
        TipoCredito,
        TipoOperacionCartera,
    )
    from src.database.models.auth import TipoRolEnum
    from src.database.models.creditos.facturacion import Factura

    prov_chubut = Provincia(nombre="CHUBUT")
    prov_cordoba = Provincia(nombre="CORDOBA")
    prov_entre_rios = Provincia(nombre="ENTRE RIOS")
    prov_caba = Provincia(nombre="CAPITAL FEDERAL")
    db_session.add_all([prov_chubut, prov_cordoba, prov_entre_rios, prov_caba])
    db_session.flush()

    socio_amuf = SocioComercial(
        razon_social="AMUF",
        cuit="30700000001",
        domicilio_legal="Av. Roca 100",
    )
    db_session.add(socio_amuf)
    db_session.flush()

    cli_cf = Cliente(
        cuil="27171294771",
        documento="17129477",
        apellido="LATORRE",
        nombre="VIVIANA ANGELICA",
        fecha_nacimiento=date(1970, 5, 1),
        id_provincia=prov_chubut.id,
        localidad="Rawson",
        mail="viviana@test.com",
    )
    cli_propio = Cliente(
        cuil="20101469062",
        documento="10146906",
        apellido="QUINTEROS",
        nombre="MARIA TERESA",
        fecha_nacimiento=date(1965, 3, 10),
        id_provincia=prov_cordoba.id,
        localidad="Córdoba",
    )
    db_session.add_all([cli_cf, cli_propio])
    db_session.flush()

    cred_amuf = Credito(
        cliente_cuil=cli_cf.cuil,
        socio_originador_id=socio_amuf.id,
        capital=100000.0,
        tna_c_iva=0.5,
        plazo=12,
        fecha_emision=date(2026, 5, 1),
        tipo_credito=TipoCredito.FRANCES,
        dia_vencimiento=10,
    )
    cred_propio = Credito(
        cliente_cuil=cli_propio.cuil,
        socio_originador_id=None,
        cartera_id=None,
        capital=50000.0,
        tna_c_iva=0.5,
        plazo=12,
        fecha_emision=date(2026, 5, 1),
        tipo_credito=TipoCredito.PENALTY,
        dia_vencimiento=10,
    )
    db_session.add_all([cred_amuf, cred_propio])
    db_session.flush()

    cuota_amuf = Cuota(
        credito_id=cred_amuf.id,
        nro_cuota=7,
        fecha_vencimiento=date(2026, 12, 10),
        capital=35755.73,
        interes=84568.11,
        iva=17759.30,
        estado=EstadoCuota.CANCELADA,
    )
    cuota_propio = Cuota(
        credito_id=cred_propio.id,
        nro_cuota=16,
        fecha_vencimiento=date(2026, 12, 10),
        capital=13964.87,
        interes=0.0,
        iva=0.0,
        estado=EstadoCuota.CANCELADA,
    )
    db_session.add_all([cuota_amuf, cuota_propio])
    db_session.flush()

    cob_amuf = Cobranza(
        cuota_id=cuota_amuf.id,
        tipo_cobranza=TipoCobranzaEnum.COMUN,
        capital=35755.73,
        interes=84568.11,
        iva=17759.30,
        fecha=date(2026, 12, 11),
        facturada=True,
    )
    cob_propio = Cobranza(
        cuota_id=cuota_propio.id,
        tipo_cobranza=TipoCobranzaEnum.COMUN,
        capital=13964.87,
        interes=0.0,
        iva=0.0,
        fecha=date(2026, 12, 11),
        facturada=True,
    )
    db_session.add_all([cob_amuf, cob_propio])
    db_session.flush()

    # 1. Factura COBRANZA real (CF, DNI, Chubut, AMUF, decimales coma)
    f_cob_amuf = Factura(
        cobranza_id=cob_amuf.id,
        origen="COBRANZA",
        punto_venta=3,
        tipo_comprobante=6,
        nro_comprobante=6446,
        fecha_emision=date(2026, 12, 12),
        tipo_doc_receptor="CF",
        cuit_cliente=cli_cf.cuil,
        razon_social_receptor="LATORRE, VIVIANA ANGELICA",
        domicilio_receptor="Av. Fontana 123",
        condicion_iva_receptor="Consumidor Final",
        condicion_iva_receptor_id=5,
        provincia_id=prov_chubut.id,
        importe_no_gravado=35755.73,
        neto_gravado_21=84568.11,
        iva_21=17759.30,
        importe_total=138083.14,
        cae="",
        estado_arca="AUTORIZADA_PRODUCCION",
    )

    # 2. Factura COBRANZA sin socio (fallback "Propio"), crédito PENALTY, neto=0 e iva=0 -> celdas vacías
    f_cob_propio = Factura(
        cobranza_id=cob_propio.id,
        origen="COBRANZA",
        punto_venta=3,
        tipo_comprobante=6,
        nro_comprobante=6447,
        fecha_emision=date(2026, 12, 12),
        tipo_doc_receptor="CF",
        cuit_cliente=cli_propio.cuil,
        razon_social_receptor="QUINTEROS, MARIA TERESA",
        condicion_iva_receptor="Consumidor Final",
        condicion_iva_receptor_id=5,
        provincia_id=prov_cordoba.id,
        importe_no_gravado=13964.87,
        neto_gravado_21=0.0,
        iva_21=0.0,
        importe_total=13964.87,
        cae=None,
        estado_arca="AUTORIZADA_PRODUCCION",
    )

    # 3. Factura FINANZAS RI con percepciones + otros_impuestos + Entre Ríos + ';' en concepto
    f_fin_ri = Factura(
        origen="FINANZAS",
        punto_venta=4,
        tipo_comprobante=1,
        nro_comprobante=12,
        fecha_emision=date(2026, 12, 13),
        tipo_doc_receptor="CUIT",
        cuit_cliente="30-71112223-3",
        razon_social_receptor="Fiduciaria Litoral &amp; Co",
        domicilio_receptor="D&apos;Orbigny 312",
        condicion_iva_receptor="Responsable Inscripto",
        condicion_iva_receptor_id=1,
        provincia_id=prov_entre_rios.id,
        neto_gravado_21=10000.0,
        iva_21=2100.0,
        percepcion_iva=500.0,
        percepcion_iibb=300.0,
        otros_impuestos=200.0,
        importe_total=13100.0,
        cae="75111122223333",
        estado_arca="AUTORIZADA_PRODUCCION",
        items_detalle=[
            {"descripcion": "Comisión; estructuración", "cantidad": 1, "precio_unitario": 10000.0}
        ],
        observaciones="Liquidación mensual",
    )

    # 4. Nota de Crédito A (MO) -> magnitudes positivas en CSV, Tipo Comprobante = NCA, Condicion = MO
    f_fin_nc_mo = Factura(
        origen="FINANZAS",
        punto_venta=4,
        tipo_comprobante=3,
        nro_comprobante=5,
        fecha_emision=date(2026, 12, 14),
        tipo_doc_receptor="CUIT",
        cuit_cliente="20363297588",
        razon_social_receptor="Juan Monotributo",
        condicion_iva_receptor="Monotributista",
        condicion_iva_receptor_id=6,
        provincia_id=prov_caba.id,
        neto_gravado_21=1000.0,
        iva_21=210.0,
        importe_total=1210.0,
        cae="75999988887777",
        estado_arca="AUTORIZADA_PRODUCCION",
        items_detalle=[{"descripcion": "Bonificación", "cantidad": 1, "precio_unitario": 1000.0}],
    )

    # 5. Factura B Exento (EX)
    f_fin_ex = Factura(
        origen="FINANZAS",
        punto_venta=4,
        tipo_comprobante=6,
        nro_comprobante=1,
        fecha_emision=date(2026, 12, 15),
        tipo_doc_receptor="CUIT",
        cuit_cliente="30717558142",
        razon_social_receptor="Entidad Exenta SA",
        condicion_iva_receptor="IVA Exento",
        condicion_iva_receptor_id=4,
        provincia_id=prov_caba.id,
        importe_exento=5000.0,
        importe_total=5000.0,
        cae="75000011112222",
        estado_arca="AUTORIZADA_PRODUCCION",
        items_detalle=[{"descripcion": "Servicio exento", "cantidad": 1, "precio_unitario": 5000.0}],
    )

    db_session.add_all([f_cob_amuf, f_cob_propio, f_fin_ri, f_fin_nc_mo, f_fin_ex])
    db_session.commit()

    app, client, create_token = _make_facturacion_test_client_and_tokens(db_session)
    try:
        token = create_token("finanzas_csv@test.com", TipoRolEnum.RESPONSABLE_FINANZAS)
        with client:
            res = client.get(
                "/api/v1/facturacion/contabilium-csv",
                headers={"Authorization": f"Bearer {token}"},
            )
        assert res.status_code == 200
        assert "text/csv" in res.headers["content-type"].lower()
        assert "facturas_contabilium.csv" in res.headers.get("content-disposition", "")

        raw = res.content
        assert not raw.startswith(b"\xef\xbb\xbf")
        text_cp1252 = raw.decode("cp1252")
        assert "\r\n" in text_cp1252
        # Toda línea debe terminar en CRLF (sin LF sueltos)
        assert text_cp1252.replace("\r\n", "").count("\n") == 0

        rows = list(csv.reader(io.StringIO(text_cp1252), delimiter=";"))
        assert len(rows) == 6
        assert rows[0] == EXPECTED_CONTABILIUM_HEADERS
        assert len(rows[0]) == 36
        for r in rows[1:]:
            assert len(r) == 36

        idx = {h: i for i, h in enumerate(EXPECTED_CONTABILIUM_HEADERS)}

        # Fila 1: COBRANZA LATORRE
        r1 = rows[1]
        assert r1[idx["RazonSocial"]] == "LATORRE VIVIANA ANGELICA"
        assert r1[idx["Email"]] == "viviana@test.com"
        assert r1[idx["Tipo de Documento"]] == "DNI"
        assert r1[idx["Nro de documento"]] == "17129477"
        assert r1[idx["Condicion del IVA"]] == "CF"
        assert r1[idx["Provincia"]] == "Chubut"
        assert r1[idx["Ciudad"]] == "Rawson"
        assert r1[idx["Domicilio"]] == "Av. Fontana 123"
        assert r1[idx["Concepto"]] == "Capital + Intereses"
        assert r1[idx["Fecha"]] == "12/12/2026"
        assert r1[idx["Modo"]] == "T"
        assert r1[idx["Tipo Comprobante"]] == "FCB"
        assert r1[idx["Punto de venta"]] == "3"
        assert r1[idx["Nro"]] == "6446"
        assert r1[idx["CAE"]] == ""
        assert r1[idx["Importe Neto"]] == "84568,11"
        assert r1[idx["Total No Gravado"]] == "35755,73"
        assert r1[idx["IVA 21%"]] == "17759,3"
        for empty_col in ("IVA 27%", "IVA 10,5%", "IVA 5%", "IVA 2,5%", "IVA 0,0%", "Percepción IVA %", "Percepcion IIBB %"):
            assert r1[idx[empty_col]] == ""
        assert r1[idx[" Total "]] == "138083,14"
        assert r1[idx["Forma de Pago (Transferencia, Efectivo, Deposito)"]] == "Default: Banco a conciliar"
        assert r1[idx["FechaPago"]] == "12/12/2026"
        assert r1[idx["Monto pagado"]] == "138083,14"
        assert r1[idx["CodigoCuentaContable"]] == "1.1.1.24"
        assert r1[idx["Observaciones"]] == f"Cobranza AMUF - 2026-12-11 - Credito: {cred_amuf.id} - Cuota: 7"

        # Fila 2: COBRANZA Propio (PENALTY), Importe Neto e IVA 21% son 0 -> deben quedar "" (sin "0")
        r2 = rows[2]
        assert r2[idx["Condicion del IVA"]] == "CF"
        assert r2[idx["Provincia"]] == "Córdoba"
        assert r2[idx["Concepto"]] == "Penalty"
        assert r2[idx["Importe Neto"]] == ""
        assert r2[idx["Total No Gravado"]] == "13964,87"
        assert r2[idx["IVA 21%"]] == ""
        assert r2[idx[" Total "]] == "13964,87"
        assert r2[idx["Observaciones"]] == f"Cobranza Propio - 2026-12-11 - Credito: {cred_propio.id} - Cuota: 16"

        # Fila 3: FINANZAS RI con percepciones y otros_impuestos plegado en Total No Gravado
        r3 = rows[3]
        assert r3[idx["RazonSocial"]] == "Fiduciaria Litoral & Co"
        assert r3[idx["Tipo de Documento"]] == "CUIT"
        assert r3[idx["Nro de documento"]] == "30711122233"
        assert r3[idx["Condicion del IVA"]] == "RI"
        assert r3[idx["Provincia"]] == "Entre Ríos"
        assert r3[idx["Domicilio"]] == "D'Orbigny 312"
        assert ";" not in r3[idx["Concepto"]]
        assert "Comisión" in r3[idx["Concepto"]]
        assert r3[idx["Tipo Comprobante"]] == "FCA"
        assert r3[idx["Punto de venta"]] == "4"
        assert r3[idx["Nro"]] == "12"
        assert r3[idx["CAE"]] == "75111122223333"
        assert r3[idx["Importe Neto"]] == "10000"
        assert r3[idx["Total No Gravado"]] == "200"
        assert r3[idx["IVA 21%"]] == "2100"
        assert r3[idx["Percepción IVA %"]] == "500"
        assert r3[idx["Percepcion IIBB %"]] == "300"
        assert r3[idx[" Total "]] == "13100"
        assert r3[idx["Monto pagado"]] == "13100"
        assert "$" not in ";".join(r3)

        # Fila 4: Nota de Crédito A (MO) en magnitudes positivas
        r4 = rows[4]
        assert r4[idx["Condicion del IVA"]] == "MO"
        assert r4[idx["Provincia"]] == "Capital Federal"
        assert r4[idx["Tipo Comprobante"]] == "NCA"
        assert r4[idx["Importe Neto"]] == "1000"
        assert r4[idx["IVA 21%"]] == "210"
        assert r4[idx[" Total "]] == "1210"
        assert r4[idx["Monto pagado"]] == "1210"

        # Fila 5: Factura B Exento (EX)
        r5 = rows[5]
        assert r5[idx["Condicion del IVA"]] == "EX"
        assert r5[idx["Tipo Comprobante"]] == "FCB"
        assert r5[idx["Total No Gravado"]] == "5000"
        assert r5[idx[" Total "]] == "5000"
    finally:
        app.dependency_overrides.clear()


def test_contabilium_csv_selection_parity_overrides_and_rbac(db_session):
    """
    Valida:
      - Paridad de selección con /libro-iva y /descargar-masivo (rango de fechas y exclusión MOCK en producción)
      - Defaults de arca_config.json vs overrides explícitos por query params (incluyendo cadena vacía "")
      - CSV vacío (0 facturas) devuelve únicamente los 36 encabezados
      - RBAC: 401 sin token, 403 COMERCIALIZADOR, 200 RESPONSABLE_FINANZAS y ADMINISTRADOR
    """
    import csv
    import zipfile
    from src.database.models.auth import TipoRolEnum
    from src.database.models.creditos.facturacion import Factura

    f_mock = Factura(
        origen="FINANZAS",
        punto_venta=1,
        tipo_comprobante=1,
        nro_comprobante=90,
        fecha_emision=date(2026, 11, 15),
        cuit_cliente="30711122233",
        razon_social_receptor="Mock Excluida SA",
        condicion_iva_receptor="Responsable Inscripto",
        neto_gravado_21=1000.0,
        iva_21=210.0,
        importe_total=1210.0,
        estado_arca="MOCK",
    )
    f_in_range = Factura(
        origen="FINANZAS",
        punto_venta=1,
        tipo_comprobante=1,
        nro_comprobante=10,
        fecha_emision=date(2026, 11, 10),
        cuit_cliente="30711122233",
        razon_social_receptor="Real En Rango SA",
        condicion_iva_receptor="Responsable Inscripto",
        neto_gravado_21=2000.0,
        iva_21=420.0,
        importe_total=2420.0,
        estado_arca="AUTORIZADA_PRODUCCION",
    )
    f_out_range = Factura(
        origen="FINANZAS",
        punto_venta=1,
        tipo_comprobante=1,
        nro_comprobante=11,
        fecha_emision=date(2026, 10, 5),
        cuit_cliente="30711122233",
        razon_social_receptor="Real Fuera Rango SA",
        condicion_iva_receptor="Responsable Inscripto",
        neto_gravado_21=3000.0,
        iva_21=630.0,
        importe_total=3630.0,
        estado_arca="AUTORIZADA_PRODUCCION",
    )
    db_session.add_all([f_mock, f_in_range, f_out_range])
    db_session.commit()

    arca_service.save_arca_config(
        {
            "environment": "produccion",
            "cuit": "30712345678",
            "punto_venta_default": 1,
            "contabilium_cuenta_contable_default": "1.1.1.88",
            "contabilium_forma_pago_default": "Efectivo",
        }
    )

    app, client, create_token = _make_facturacion_test_client_and_tokens(db_session)
    try:
        fin_token = create_token("fin_parity@test.com", TipoRolEnum.RESPONSABLE_FINANZAS)
        adm_token = create_token("adm_parity@test.com", TipoRolEnum.ADMINISTRADOR)
        com_token = create_token("com_parity@test.com", TipoRolEnum.COMERCIALIZADOR)

        with client:
            # RBAC
            assert client.get("/api/v1/facturacion/contabilium-csv").status_code == 401
            assert (
                client.get(
                    "/api/v1/facturacion/contabilium-csv",
                    headers={"Authorization": f"Bearer {com_token}"},
                ).status_code
                == 403
            )
            assert (
                client.get(
                    "/api/v1/facturacion/contabilium-csv",
                    headers={"Authorization": f"Bearer {adm_token}"},
                ).status_code
                == 200
            )

            params_rango = {"fecha_desde": "2026-11-01", "fecha_hasta": "2026-11-30"}
            headers = {"Authorization": f"Bearer {fin_token}"}

            res_csv = client.get(
                "/api/v1/facturacion/contabilium-csv",
                params=params_rango,
                headers=headers,
            )
            res_libro = client.get(
                "/api/v1/facturacion/libro-iva",
                params=params_rango,
                headers=headers,
            )
            res_zip = client.get(
                "/api/v1/facturacion/descargar-masivo",
                params=params_rango,
                headers=headers,
            )
            assert res_csv.status_code == 200
            assert res_libro.status_code == 200
            assert res_zip.status_code == 200

            df_libro = pd.read_excel(io.BytesIO(res_libro.content))
            with zipfile.ZipFile(io.BytesIO(res_zip.content)) as zf:
                zip_count = len(zf.namelist())

            rows_default = list(
                csv.reader(io.StringIO(res_csv.content.decode("cp1252")), delimiter=";")
            )
            idx = {h: i for i, h in enumerate(EXPECTED_CONTABILIUM_HEADERS)}

            # Paridad exacta: 1 comprobante (MOCK excluido y Octubre fuera de rango)
            assert len(df_libro) == 1
            assert zip_count == 1
            assert len(rows_default) == 2
            assert rows_default[1][idx["RazonSocial"]] == "Real En Rango SA"
            assert rows_default[1][idx["CodigoCuentaContable"]] == "1.1.1.88"
            assert rows_default[1][idx["Forma de Pago (Transferencia, Efectivo, Deposito)"]] == "Efectivo"

            # Override explícito por query params
            res_override = client.get(
                "/api/v1/facturacion/contabilium-csv",
                params={
                    **params_rango,
                    "codigo_cuenta_contable": "4.1.1.05",
                    "forma_pago": "Transferencia",
                },
                headers=headers,
            )
            rows_override = list(
                csv.reader(io.StringIO(res_override.content.decode("cp1252")), delimiter=";")
            )
            assert rows_override[1][idx["CodigoCuentaContable"]] == "4.1.1.05"
            assert rows_override[1][idx["Forma de Pago (Transferencia, Efectivo, Deposito)"]] == "Transferencia"

            # Override explícito con cadena vacía "" pisa los defaults configurados
            res_empty_override = client.get(
                "/api/v1/facturacion/contabilium-csv",
                params={
                    **params_rango,
                    "codigo_cuenta_contable": "",
                    "forma_pago": "",
                },
                headers=headers,
            )
            rows_empty_override = list(
                csv.reader(io.StringIO(res_empty_override.content.decode("cp1252")), delimiter=";")
            )
            assert rows_empty_override[1][idx["CodigoCuentaContable"]] == ""
            assert rows_empty_override[1][idx["Forma de Pago (Transferencia, Efectivo, Deposito)"]] == ""

            # Rango sin resultados -> solo línea de encabezados (36 columnas)
            res_no_rows = client.get(
                "/api/v1/facturacion/contabilium-csv",
                params={"fecha_desde": "2025-01-01", "fecha_hasta": "2025-01-31"},
                headers=headers,
            )
            assert res_no_rows.status_code == 200
            rows_no_rows = list(
                csv.reader(io.StringIO(res_no_rows.content.decode("cp1252")), delimiter=";")
            )
            assert rows_no_rows == [EXPECTED_CONTABILIUM_HEADERS]
    finally:
        app.dependency_overrides.clear()






