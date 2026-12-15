"""
Module: balances.py
Description: Optimized financial reporting for Web API integration.
             Returns raw numerical data to allow frontend-side formatting.
"""

from datetime import datetime

import numpy as np
import pandas as pd
from sqlalchemy import text

from src.config import get_company_data
from src.database import engine


TRAMO_MORA_ORDER = {
    "Al día": 0,
    "1 - 30 días": 1,
    "31 - 60 días": 2,
    "61 - 90 días": 3,
    "91 - 180 días": 4,
    "181 - 365 días": 5,
    "> 365 días": 6,
}


def saldos(
    fecha: datetime | None = None,
    con_saldo: bool = True,
    propias: bool | None = None,
    agrupar: bool = False,
    agrupadores: list[str] | None = None,
    moroso: bool | None = None,
    dias_mora_min: int | None = None,
    dias_mora_max: int | None = None,
):
    """
    =============================================================================
    Function: saldos
    Description: Generates an optimized loan balance report.
                 Returns raw numeric DataFrames for API compatibility.
    =============================================================================
    """
    if dias_mora_min is not None and dias_mora_min < 0:
        raise ValueError("dias_mora_min debe ser mayor o igual a 0")
    if dias_mora_max is not None and dias_mora_max < 0:
        raise ValueError("dias_mora_max debe ser mayor o igual a 0")
    if dias_mora_min is not None and dias_mora_max is not None and dias_mora_min > dias_mora_max:
        raise ValueError("dias_mora_min no puede ser mayor que dias_mora_max")

    if isinstance(fecha, str):
        fecha = pd.to_datetime(fecha)
    elif fecha is None:
        fecha = datetime.today()

    fecha_str = fecha.strftime("%Y-%m-%d")
    sql_params = {"fecha": fecha_str}

    # 1. SQL Push-down filtering
    df_crts = pd.read_sql_query(
        text(
            "SELECT * FROM creditos "
            "WHERE fecha_emision <= :fecha "
            "AND estado NOT IN ('RECHAZADO', 'CARGANDO', 'PENDIENTE_ANALISIS', 'OBSERVADO', 'ANALIZADO') "
            "AND NOT (estado = 'FIRMADO' AND NOT EXISTS (SELECT 1 FROM cuotas q WHERE q.credito_id = creditos.id))"
        ),
        engine,
        params=sql_params,
        index_col="id",
    )

    ctas_query = text("""
        SELECT c.* FROM cuotas c 
        JOIN creditos cr ON c.credito_id = cr.id 
        WHERE cr.fecha_emision <= :fecha
          AND cr.estado NOT IN ('RECHAZADO', 'CARGANDO', 'PENDIENTE_ANALISIS', 'OBSERVADO', 'ANALIZADO')
          AND NOT (cr.estado = 'FIRMADO' AND NOT EXISTS (SELECT 1 FROM cuotas q WHERE q.credito_id = cr.id))
          AND c.estado != 'ANULADA'
    """)

    df_ctas = pd.read_sql_query(ctas_query, engine, params=sql_params, index_col="id")
    df_cart = pd.read_sql("carteras", engine, index_col="id")
    df_socios = pd.read_sql("socios_comerciales", engine, index_col="id")

    df_cobr = pd.read_sql_query(
        text("SELECT * FROM cobranzas WHERE fecha <= :fecha"),
        engine,
        params=sql_params,
        index_col="id",
    )
    df_op_cart = pd.read_sql_query(
        text("SELECT * FROM operaciones_cartera WHERE fecha_registro <= :fecha"),
        engine,
        params=sql_params,
        index_col="cuota_id",
    )

    for col in ["capital", "interes", "iva", "punitorios"]:
        if col in df_ctas.columns:
            df_ctas[col] = pd.to_numeric(df_ctas[col], errors="coerce").fillna(0.0)
    for col in ["capital", "interes", "iva", "punitorios", "no_aplicado"]:
        if col in df_cobr.columns:
            df_cobr[col] = pd.to_numeric(df_cobr[col], errors="coerce").fillna(0.0)

    # 2. Data Mapping
    for col in ["fecha_emision", "cliente_cuil", "cartera_id", "socio_originador_id", "tipo_credito", "estado"]:
        df_ctas[col] = df_ctas["credito_id"].map(df_crts[col])
    
    df_ctas["estado_credito"] = df_ctas["credito_id"].map(df_crts["estado"])
    
    df_ctas["socio_id"] = df_ctas["cartera_id"].map(df_cart["socio_id"])
    df_ctas["Proveedor"] = df_ctas["socio_id"].map(df_socios["razon_social"])
    df_ctas["Originador"] = df_ctas["socio_originador_id"].map(
        df_socios["razon_social"]
    )
    df_ctas["recurso"] = df_ctas["cartera_id"].map(df_cart["recurso"])
    df_ctas["iva_operado"] = df_ctas["cartera_id"].map(df_cart["iva"])

    mask_penalty = (
        (df_ctas["Originador"].isna())
        & (df_ctas["tipo_credito"] == "PENALTY"))
    df_ctas.loc[mask_penalty, "Originador"] = "PENALTY"

    # 3. Financial Calculations
    if df_cobr.empty:
        df_cobr_sum = pd.DataFrame(columns=["capital", "interes", "iva"], dtype=float)
        df_cobr_sum.index.name = "cuota_id"
    else:
        df_cobr_sum = df_cobr.groupby("cuota_id")[["capital", "interes", "iva"]].sum()
    df = df_ctas.merge(
        df_cobr_sum,
        left_index=True,
        right_index=True,
        how="left",
        suffixes=("", "_cobr"),
    ).fillna(0.0)

    for col in ["capital", "interes", "iva"]:
        df[col] = pd.to_numeric(df[col], errors="coerce").fillna(0.0)
        df[f"{col}_cobr"] = pd.to_numeric(df[f"{col}_cobr"], errors="coerce").fillna(0.0)
        df[col] = (df[col].round(2) - df[f"{col}_cobr"].round(2)).round(2)

    df["total"] = df[["capital", "interes", "iva"]].sum(axis=1).astype(float)

    # 3.5. Recalcular estados a la fecha de corte
    fecha_corte_ts = pd.to_datetime(fecha_str)
    fecha_vto_ts = pd.to_datetime(df["fecha_vencimiento"], errors="coerce").dt.normalize()
    df["_vencida"] = fecha_vto_ts < fecha_corte_ts
    df["_saldo_positivo"] = df["total"].round(2) > 0

    if df.empty:
        df["_dias_atraso_cuota"] = pd.Series(dtype=int)
        df["_cred_total"] = pd.Series(dtype=float)
        df["_any_vencida"] = pd.Series(dtype=bool)
        df["dias_mora"] = pd.Series(dtype=int)
        df["tramo_mora"] = pd.Series(dtype=object)
    else:
        dias_diff = (fecha_corte_ts - fecha_vto_ts).dt.days.fillna(0).astype(int)
        df["_dias_atraso_cuota"] = np.where(df["_vencida"] & df["_saldo_positivo"], dias_diff, 0).astype(int)

        # Estado de la cuota
        df.loc[df["total"].round(2) <= 0, "estado"] = "PAGADA"
        df.loc[df["_saldo_positivo"] & df["_vencida"], "estado"] = "VENCIDA"
        df.loc[df["_saldo_positivo"] & ~df["_vencida"], "estado"] = "PENDIENTE"

        # Estado del crédito y días de mora a nivel crédito
        agg_states = df.assign(
            vencida_con_saldo=lambda x: x["_vencida"] & x["_saldo_positivo"]
        ).groupby("credito_id").agg(
            cred_total=("total", "sum"),
            any_vencida=("vencida_con_saldo", "any"),
            dias_mora=("_dias_atraso_cuota", "max"),
        )

        df["_cred_total"] = df["credito_id"].map(agg_states["cred_total"])
        df["_any_vencida"] = df["credito_id"].map(agg_states["any_vencida"])
        df["dias_mora"] = df["credito_id"].map(agg_states["dias_mora"]).fillna(0).astype(int)

        mask_cancelado = df["_cred_total"].round(2) <= 0
        mask_moroso = (df["_cred_total"].round(2) > 0) & df["_any_vencida"]
        mask_activo = (df["_cred_total"].round(2) > 0) & ~df["_any_vencida"]

        mask_keep_special = df["estado_credito"].isin(["INCOBRABLE", "JUDICIAL", "JUDICIALIZADO"])

        df.loc[mask_cancelado, "estado_credito"] = "CANCELADO"
        df.loc[mask_moroso & ~mask_keep_special, "estado_credito"] = "MOROSO"
        df.loc[mask_activo & ~mask_keep_special, "estado_credito"] = "ACTIVO"

        mora_conditions = [
            df["dias_mora"] <= 0,
            df["dias_mora"] <= 30,
            df["dias_mora"] <= 60,
            df["dias_mora"] <= 90,
            df["dias_mora"] <= 180,
            df["dias_mora"] <= 365,
        ]
        mora_choices = [
            "Al día",
            "1 - 30 días",
            "31 - 60 días",
            "61 - 90 días",
            "91 - 180 días",
            "181 - 365 días",
        ]
        df["tramo_mora"] = np.select(mora_conditions, mora_choices, default="> 365 días")

    df.drop(
        columns=["_vencida", "_saldo_positivo", "_dias_atraso_cuota", "_cred_total", "_any_vencida"],
        inplace=True,
        errors="ignore",
    )

    if con_saldo:
        df = df[df["total"].round(2) != 0.0]

    # 4. Vectorized Ownership Logic
    df_op_cart = df_op_cart.sort_values(by="fecha_registro")
    df_op_cart = df_op_cart[~df_op_cart.index.duplicated(keep="last")]

    df["Dueño_id_tmp"] = df.index.map(df_op_cart["cartera_id"])
    df["tipo_op"] = df["Dueño_id_tmp"].map(df_cart["tipo_operacion"])
    df["comercializada"] = df.index.map(df_op_cart["cuota_comercializada"])
    df["Partner_Name"] = (
        df["Dueño_id_tmp"].map(df_cart["socio_id"]).map(df_socios["razon_social"])
    )
    company_data = get_company_data()

    conditions = [
        (df["tipo_op"].isin(["COMPRA", "RECOMPRA"])) & (df["comercializada"] == True),  # noqa: E712
        (df["tipo_op"].isin(["COMPRA", "RECOMPRA"])) & (df["comercializada"] == False),  # noqa: E712
        (df["tipo_op"] == "VENTA") & (df["comercializada"] == True),  # noqa: E712
        (df["tipo_op"] == "VENTA") & (df["comercializada"] == False),  # noqa: E712
    ]
    choices = [
        company_data.razon_social,
        df["Partner_Name"],
        df["Partner_Name"],
        company_data.razon_social,
    ]
    df["Dueño"] = np.select(conditions, choices, default=company_data.razon_social)

    df.drop(
        columns=["Dueño_id_tmp", "Partner_Name", "comercializada"],
        inplace=True,
        errors="ignore",
    )

    if propias is None:
        pass
    elif propias:
        df = df[df["Dueño"] == company_data.razon_social]
    else:
        df = df[df["Dueño"] != company_data.razon_social]

    if moroso is True:
        df = df[df["dias_mora"] > 0]
    elif moroso is False:
        df = df[df["dias_mora"] == 0]

    if dias_mora_min is not None:
        df = df[df["dias_mora"] >= dias_mora_min]
    if dias_mora_max is not None:
        df = df[df["dias_mora"] <= dias_mora_max]

    if agrupar and agrupadores:
        mapper = {
            "credito": "credito_id",
            "clientes": "cliente_cuil",
            "socios": "Proveedor",
            "carteras": "cartera_id",
            "originador": "Originador",
            "dueno": "Dueño",
            "dueño": "Dueño",
            "vencimientos": "fecha_vencimiento",
            "recurso": "recurso",
            "iva": "iva_operado",
            "estado_credito": "estado_credito",
            "tramo_mora": "tramo_mora",
        }
        lista_agrupadores = [mapper[g] for g in agrupadores if g in mapper]
        if "fecha_vencimiento" in lista_agrupadores:
            df["fecha_vencimiento"] = pd.to_datetime(df["fecha_vencimiento"]).dt.strftime('%Y-%m')

        # We perform the sum but skip the string formatting
        df = df.groupby(lista_agrupadores, dropna=False)[["capital", "interes", "iva", "total"]].sum()
        if not df.empty and "tramo_mora" in lista_agrupadores:
            df = df.sort_index(
                key=lambda idx: (
                    idx.map(lambda v: TRAMO_MORA_ORDER.get(v, 999))
                    if idx.name == "tramo_mora"
                    else idx
                )
            )
    else:
        df.reset_index(drop=False, inplace=True)
        df.set_index(["credito_id", "nro_cuota"], inplace=True)
        df = df[
            [
                "Proveedor",
                "cartera_id",
                "Originador",
                "cliente_cuil",
                "fecha_emision",
                "id",
                "fecha_vencimiento",
                "Dueño",
                "estado",
                "estado_credito",
                "dias_mora",
                "tramo_mora",
                "capital",
                "interes",
                "iva",
                "total",
                "capital_cobr",
                "interes_cobr",
                "iva_cobr",
            ]
        ]

    # 6. Standard Renaming
    renames = {
        "id": "ID Cuota",
        "credito_id": "ID Credito",
        "nro_cuota": "Nro. Cuota",
        "fecha_vencimiento": "Fecha Vencimiento",
        "estado": "Estado",
        "estado_credito": "Estado Credito",
        "dias_mora": "Días de Mora",
        "tramo_mora": "Tramo de Mora",
        "capital": "Capital",
        "interes": "Interés",
        "iva": "IVA",
        "total": "Total",
        "capital_cobr": "Capital Cobrado",
        "interes_cobr": "Interés Cobrado",
        "iva_cobr": "IVA Cobrado",
        "fecha_emision": "Fecha Emisión",
        "cliente_cuil": "CUIL Cliente",
        "cartera_id": "ID Cartera",
    }
    df.rename(columns=renames, errors="ignore", inplace=True)

    for col in ["ID Cartera", "Proveedor", "Originador"]:
        if col in df.columns:
            df[col] = df[col].replace(0.0, None)

    for col in ["Fecha Vencimiento", "Fecha Emisión"]:
        if col in df.columns:
            df[col] = pd.to_datetime(df[col])

    df.rename_axis(index=renames, inplace=True)

    return df

def cobranzas_recibidas(meses: int = 12, fecha: datetime | None = None):
    """
    =============================================================================
    Function: cobranzas_recibidas
    Description: Generates an optimized historical collections report.
                 Returns raw numeric DataFrames grouped by period, Owner and Originator.
    =============================================================================
    """
    if fecha is None:
        fecha = datetime.today()
        
    fecha_inicio = (fecha - pd.DateOffset(months=meses - 1)).replace(day=1)
    fecha_inicio_str = fecha_inicio.strftime("%Y-%m-%d")
    fecha_fin_str = fecha.strftime("%Y-%m-%d")
    sql_params = {"fecha_inicio": fecha_inicio_str, "fecha_fin": fecha_fin_str}

    df_cobr = pd.read_sql_query(
        text("""
            SELECT c.* FROM cobranzas c
            JOIN cuotas ct ON c.cuota_id = ct.id
            JOIN creditos cr ON ct.credito_id = cr.id
            WHERE c.fecha >= :fecha_inicio AND c.fecha <= :fecha_fin
              AND cr.estado NOT IN ('RECHAZADO', 'CARGANDO', 'PENDIENTE_ANALISIS', 'OBSERVADO', 'ANALIZADO')
              AND NOT (cr.estado = 'FIRMADO' AND NOT EXISTS (SELECT 1 FROM cuotas q WHERE q.credito_id = cr.id))
              AND ct.estado != 'ANULADA'
        """),
        engine,
        params=sql_params,
        index_col="id",
    )

    if df_cobr.empty:
        return pd.DataFrame()

    for col in ["capital", "interes", "iva", "punitorios", "no_aplicado"]:
        if col in df_cobr.columns:
            df_cobr[col] = pd.to_numeric(df_cobr[col], errors="coerce").fillna(0.0)

    df_ctas = pd.read_sql_query(text("SELECT * FROM cuotas WHERE estado != 'ANULADA'"), engine, index_col="id")
    df_crts = pd.read_sql_query(
        text(
            "SELECT * FROM creditos "
            "WHERE estado NOT IN ('RECHAZADO', 'CARGANDO', 'PENDIENTE_ANALISIS', 'OBSERVADO', 'ANALIZADO') "
            "AND NOT (estado = 'FIRMADO' AND NOT EXISTS (SELECT 1 FROM cuotas q WHERE q.credito_id = creditos.id))"
        ),
        engine,
        index_col="id",
    )
    df_cart = pd.read_sql("carteras", engine, index_col="id")
    df_socios = pd.read_sql("socios_comerciales", engine, index_col="id")
    df_op_cart = pd.read_sql_query(text("SELECT * FROM operaciones_cartera"), engine, index_col="cuota_id")

    df_cobr["credito_id"] = df_cobr["cuota_id"].map(df_ctas["credito_id"])
    df_cobr["cartera_id"] = df_cobr["credito_id"].map(df_crts["cartera_id"])
    df_cobr["socio_originador_id"] = df_cobr["credito_id"].map(df_crts["socio_originador_id"])
    df_cobr["tipo_credito"] = df_cobr["credito_id"].map(df_crts["tipo_credito"])

    df_cobr["socio_id"] = df_cobr["cartera_id"].map(df_cart["socio_id"])
    df_cobr["Originador"] = df_cobr["socio_originador_id"].map(df_socios["razon_social"])

    mask_penalty = (
        (df_cobr["Originador"].isna())
        & (df_cobr["tipo_credito"] == "PENALTY"))
    df_cobr.loc[mask_penalty, "Originador"] = "PENALTY"

    df_op_cart = df_op_cart.sort_values(by="fecha_registro")
    df_op_cart = df_op_cart[~df_op_cart.index.duplicated(keep="last")]

    df_cobr["Dueño_id_tmp"] = df_cobr["cuota_id"].map(df_op_cart["cartera_id"])
    df_cobr["tipo_op"] = df_cobr["Dueño_id_tmp"].map(df_cart["tipo_operacion"])
    df_cobr["comercializada"] = df_cobr["cuota_id"].map(df_op_cart["cuota_comercializada"])
    df_cobr["Partner_Name"] = df_cobr["Dueño_id_tmp"].map(df_cart["socio_id"]).map(df_socios["razon_social"])

    company_data = get_company_data()

    conditions = [
        (df_cobr["tipo_op"].isin(["COMPRA", "RECOMPRA"])) & (df_cobr["comercializada"] == True),
        (df_cobr["tipo_op"].isin(["COMPRA", "RECOMPRA"])) & (df_cobr["comercializada"] == False),
        (df_cobr["tipo_op"] == "VENTA") & (df_cobr["comercializada"] == True),
        (df_cobr["tipo_op"] == "VENTA") & (df_cobr["comercializada"] == False),
    ]
    choices = [
        company_data.razon_social,
        df_cobr["Partner_Name"],
        df_cobr["Partner_Name"],
        company_data.razon_social,
    ]
    df_cobr["Dueño"] = np.select(conditions, choices, default=company_data.razon_social)
    
    df_cobr['periodo'] = pd.to_datetime(df_cobr['fecha']).dt.strftime('%Y-%m')
    
    # Calculate recupero_mora (payments made after the due date)
    df_cobr['fecha_vencimiento'] = pd.to_datetime(df_cobr['cuota_id'].map(df_ctas['fecha_vencimiento']))
    df_cobr['fecha_pago_dt'] = pd.to_datetime(df_cobr['fecha'])
    df_cobr['es_mora'] = df_cobr['fecha_pago_dt'] > df_cobr['fecha_vencimiento']
    df_cobr['recupero_mora'] = np.where(df_cobr['es_mora'], df_cobr['capital'] + df_cobr['interes'] + df_cobr['iva'], 0)

    agrupado = df_cobr.groupby(['periodo', 'Dueño', 'Originador', 'tipo_cobranza'], dropna=False)[['capital', 'interes', 'iva', 'recupero_mora']].sum().reset_index()
    
    agrupado['total'] = agrupado['capital'] + agrupado['interes'] + agrupado['iva']
    
    return agrupado

def cuotas_teoricas(meses: int = 12, fecha: datetime | None = None):
    if fecha is None:
        fecha = datetime.today()
        
    fecha_inicio = (fecha - pd.DateOffset(months=meses - 1)).replace(day=1)
    fecha_inicio_str = fecha_inicio.strftime("%Y-%m-%d")
    fecha_fin_str = fecha.strftime("%Y-%m-%d")
    sql_params = {"fecha_inicio": fecha_inicio_str, "fecha_fin": fecha_fin_str}

    # Query only cuotas whose expiration falls in the window (excluding RECHAZADO / pre-approval credits and ANULADA cuotas)
    df_ctas = pd.read_sql_query(
        text("""
            SELECT c.* FROM cuotas c
            JOIN creditos cr ON c.credito_id = cr.id
            WHERE c.fecha_vencimiento >= :fecha_inicio
              AND c.fecha_vencimiento <= :fecha_fin
              AND cr.estado NOT IN ('RECHAZADO', 'CARGANDO', 'PENDIENTE_ANALISIS', 'OBSERVADO', 'ANALIZADO')
              AND NOT (cr.estado = 'FIRMADO' AND NOT EXISTS (SELECT 1 FROM cuotas q WHERE q.credito_id = cr.id))
              AND c.estado != 'ANULADA'
        """),
        engine,
        params=sql_params,
        index_col="id",
    )

    if df_ctas.empty:
        return pd.DataFrame()

    for col in ["capital", "interes", "iva", "punitorios"]:
        if col in df_ctas.columns:
            df_ctas[col] = pd.to_numeric(df_ctas[col], errors="coerce").fillna(0.0)

    df_crts = pd.read_sql_query(
        text(
            "SELECT * FROM creditos "
            "WHERE estado NOT IN ('RECHAZADO', 'CARGANDO', 'PENDIENTE_ANALISIS', 'OBSERVADO', 'ANALIZADO') "
            "AND NOT (estado = 'FIRMADO' AND NOT EXISTS (SELECT 1 FROM cuotas q WHERE q.credito_id = creditos.id))"
        ),
        engine,
        index_col="id",
    )
    df_cart = pd.read_sql("carteras", engine, index_col="id")
    df_socios = pd.read_sql("socios_comerciales", engine, index_col="id")
    df_op_cart = pd.read_sql_query(text("SELECT * FROM operaciones_cartera"), engine, index_col="cuota_id")

    df_ctas["cartera_id"] = df_ctas["credito_id"].map(df_crts["cartera_id"])
    df_ctas["socio_originador_id"] = df_ctas["credito_id"].map(df_crts["socio_originador_id"])
    df_ctas["tipo_credito"] = df_ctas["credito_id"].map(df_crts["tipo_credito"])

    df_ctas["Originador"] = df_ctas["socio_originador_id"].map(df_socios["razon_social"])

    mask_penalty = (
        (df_ctas["Originador"].isna())
        & (df_ctas["tipo_credito"] == "PENALTY"))
    df_ctas.loc[mask_penalty, "Originador"] = "PENALTY"

    df_op_cart = df_op_cart.sort_values(by="fecha_registro")
    df_op_cart = df_op_cart[~df_op_cart.index.duplicated(keep="last")]

    df_ctas["Dueño_id_tmp"] = df_ctas.index.map(df_op_cart["cartera_id"])
    df_ctas["tipo_op"] = df_ctas["Dueño_id_tmp"].map(df_cart["tipo_operacion"])
    df_ctas["comercializada"] = df_ctas.index.map(df_op_cart["cuota_comercializada"])
    df_ctas["Partner_Name"] = df_ctas["Dueño_id_tmp"].map(df_cart["socio_id"]).map(df_socios["razon_social"])

    company_data = get_company_data()

    conditions = [
        (df_ctas["tipo_op"].isin(["COMPRA", "RECOMPRA"])) & (df_ctas["comercializada"] == True),
        (df_ctas["tipo_op"].isin(["COMPRA", "RECOMPRA"])) & (df_ctas["comercializada"] == False),
        (df_ctas["tipo_op"] == "VENTA") & (df_ctas["comercializada"] == True),
        (df_ctas["tipo_op"] == "VENTA") & (df_ctas["comercializada"] == False),
    ]
    choices = [
        company_data.razon_social,
        df_ctas["Partner_Name"],
        df_ctas["Partner_Name"],
        company_data.razon_social,
    ]
    df_ctas["Dueño"] = np.select(conditions, choices, default=company_data.razon_social)
    
    df_ctas['periodo'] = pd.to_datetime(df_ctas['fecha_vencimiento']).dt.strftime('%Y-%m')

    # Calculate real collections for these specific cuotas, up to fecha_corte (fecha_fin)
    df_cobr_teo = pd.read_sql_query(
        text("SELECT cuota_id, capital, interes, iva FROM cobranzas WHERE fecha <= :fecha_fin"),
        engine,
        params={"fecha_fin": fecha_fin_str}
    )
    if not df_cobr_teo.empty:
        for col in ["capital", "interes", "iva"]:
            if col in df_cobr_teo.columns:
                df_cobr_teo[col] = pd.to_numeric(df_cobr_teo[col], errors="coerce").fillna(0.0)
        cobr_grouped = df_cobr_teo.groupby('cuota_id')[['capital', 'interes', 'iva']].sum()
        df_ctas['cobr_capital'] = pd.to_numeric(df_ctas.index.map(cobr_grouped['capital']), errors="coerce").fillna(0.0)
        df_ctas['cobr_interes'] = pd.to_numeric(df_ctas.index.map(cobr_grouped['interes']), errors="coerce").fillna(0.0)
        df_ctas['cobr_iva'] = pd.to_numeric(df_ctas.index.map(cobr_grouped['iva']), errors="coerce").fillna(0.0)
    else:
        df_ctas['cobr_capital'] = 0.0
        df_ctas['cobr_interes'] = 0.0
        df_ctas['cobr_iva'] = 0.0

    agrupado = df_ctas.groupby(['periodo', 'Dueño', 'Originador'], dropna=False)[
        ['capital', 'interes', 'iva', 'cobr_capital', 'cobr_interes', 'cobr_iva']
    ].sum().reset_index()
    
    agrupado['total'] = agrupado['capital'] + agrupado['interes'] + agrupado['iva']
    agrupado['total_cobr'] = agrupado['cobr_capital'] + agrupado['cobr_interes'] + agrupado['cobr_iva']
    
    return agrupado
