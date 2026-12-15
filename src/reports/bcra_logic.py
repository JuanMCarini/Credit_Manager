import io
import zipfile
import unicodedata
from datetime import datetime, date
from typing import Optional

import pandas as pd
from sqlalchemy import text, bindparam

from src.database import engine
from src.reports.balances import saldos

def normalize_text(text: str) -> str:
    if pd.isna(text):
        return "DESCONOCIDO"
    text = str(text).upper()
    text = text.replace("Ñ", "N")
    # Remove accents (e.g. Á -> A)
    text = ''.join(c for c in unicodedata.normalize('NFD', text) if unicodedata.category(c) != 'Mn')
    return text.replace(";", "").strip()


def format_bcra_amount(amount: float) -> str:
    """Format amount to thousands of pesos (rounded)."""
    thousands = int(float(amount or 0.0) / 1000.0)
    return f"{thousands:012d}"


def apply_custom_filters(
    df: pd.DataFrame,
    origen: Optional[str] = None,
    socio_originador: Optional[str] = None,
    nro_orden: Optional[str] = None,
    sit_mora: Optional[str] = None,
    comprado: Optional[str] = None,  # "Ambas", "Propias", "Terceros"
) -> pd.DataFrame:
    
    if df.empty:
        return df

    if origen and origen != "Ambos":
        if "tipo_op" in df.columns:
            if origen == "Comprados":
                df = df[df["tipo_op"] == "COMPRA"]
            elif origen == "Propios":
                df = df[df["tipo_op"] != "COMPRA"]

    if socio_originador and socio_originador != "Todos" and socio_originador.strip():
        df = df[df["Originador"] == socio_originador]

    # Nro de orden is a metadata field for the presentation, not a filter for Credit ID.

    return df


def calculate_arrears_and_situation(df: pd.DataFrame, fecha_corte: datetime) -> pd.DataFrame:
    """
    Calculate dias de atraso and assign BCRA situation.
    """
    if df.empty:
        df["dias_atraso"] = 0
        return df
        
    df["dias_atraso"] = (fecha_corte - pd.to_datetime(df["Fecha Vencimiento"])).dt.days
    df.loc[df["dias_atraso"] < 0, "dias_atraso"] = 0
    return df


def assign_bcra_situation(dias: int) -> str:
    if dias <= 31:
        return "01"
    elif dias <= 90:
        return "21"
    elif dias <= 180:
        return "03"
    elif dias <= 365:
        return "04"
    else:
        return "05"



def _get_bcra_aggregated_data(
    fecha_corte: date,
    vto_hasta: Optional[date] = None,
    origen: Optional[str] = None,
    socio_originador: Optional[str] = None,
    nro_orden: Optional[str] = None,
    sit_mora: Optional[str] = None,
    comprado: Optional[str] = None,
    min_monto_mora: Optional[float] = None,
    tipo_reporte: Optional[str] = "NORMAL",
    cliente: Optional[str] = None,
):
    dt_corte = datetime.combine(fecha_corte, datetime.min.time())
    
    propias = None
    if comprado == "Propias":
        propias = True
    elif comprado == "Terceros":
        propias = False
        
    df = saldos(fecha=dt_corte, con_saldo=True, propias=propias)
    df = df.reset_index()
    df = apply_custom_filters(df, origen, socio_originador, nro_orden, None, comprado)

    if tipo_reporte == "RECTIFICATORIO" and cliente and cliente.strip():
        cids = [c.strip() for c in cliente.split(",") if c.strip()]
        matching_cuils = []
        with engine.connect() as conn:
            for cid in cids:
                where_clause = "cuil = :cid OR documento = :cid"
                params = {"cid": cid}
                    
                res = conn.execute(text(f"SELECT cuil FROM clientes WHERE {where_clause}"), params).fetchall()
                matching_cuils.extend([r[0] for r in res])
                
        if matching_cuils:
            df = df[df["CUIL Cliente"].isin(matching_cuils)]
        else:
            return pd.DataFrame(), None

    
    if vto_hasta:
        dt_vto = datetime.combine(vto_hasta, datetime.min.time())
        df = df[pd.to_datetime(df["Fecha Emisión"]) <= dt_vto]

    df = calculate_arrears_and_situation(df, dt_corte)

    if df.empty:
        return pd.DataFrame(), None

    df["Importe_BCRA"] = df.apply(
        lambda row: row["Total"] if row["dias_atraso"] > 0 else row["Capital"], 
        axis=1
    )
        
    # Fetch client names
    cuils = df["CUIL Cliente"].dropna().unique().tolist()
    if len(cuils) > 0:
        clientes_query = text("SELECT cuil, apellido, nombre FROM clientes WHERE cuil IN :cuils").bindparams(
            bindparam("cuils", list(cuils), expanding=True)
        )
        df_clientes = pd.read_sql_query(clientes_query, engine)
        df_clientes["Nombre Completo"] = df_clientes["apellido"] + " " + df_clientes["nombre"]
        df_clientes["Nombre Completo"] = df_clientes["Nombre Completo"].apply(normalize_text)
        df = df.merge(df_clientes[["cuil", "Nombre Completo"]], left_on="CUIL Cliente", right_on="cuil", how="left")
    else:
        df["Nombre Completo"] = "DESCONOCIDO"

    # Aggregate by Client
    agg_df = df.groupby("CUIL Cliente").agg(
        Total_Deuda=("Importe_BCRA", "sum"),
        Max_Dias_Atraso=("dias_atraso", "max"),
        Nombre=("Nombre Completo", "first")
    ).reset_index()

    agg_df["Situacion"] = agg_df["Max_Dias_Atraso"].apply(assign_bcra_situation)
    
    if sit_mora and sit_mora != "Todas" and str(sit_mora).strip():
        agg_df = agg_df[agg_df["Situacion"] == str(sit_mora).strip()]

    if min_monto_mora is not None:
        agg_df = agg_df[agg_df["Total_Deuda"] >= min_monto_mora]

    # Get TNA
    min_tna_val = None
    credito_ids = [int(c) for c in df["ID Credito"].dropna().unique().tolist()]
    if len(credito_ids) > 0:
        min_tna_query = text(
            "SELECT MIN(tna_c_iva) FROM creditos WHERE id IN :ids AND tna_c_iva > 0 "
            "AND estado NOT IN ('RECHAZADO', 'CARGANDO', 'PENDIENTE_ANALISIS', 'OBSERVADO', 'ANALIZADO') "
            "AND NOT (estado = 'FIRMADO' AND NOT EXISTS (SELECT 1 FROM cuotas q WHERE q.credito_id = creditos.id))"
        ).bindparams(
            bindparam("ids", list(credito_ids), expanding=True)
        )
        with engine.connect() as conn:
            min_tna_val = conn.execute(min_tna_query).scalar()
            if min_tna_val is None:
                min_tna_val = conn.execute(
                    text(
                        "SELECT MIN(tna_c_iva) FROM creditos WHERE tna_c_iva > 0 "
                        "AND estado NOT IN ('RECHAZADO', 'CARGANDO', 'PENDIENTE_ANALISIS', 'OBSERVADO', 'ANALIZADO') "
                        "AND NOT (estado = 'FIRMADO' AND NOT EXISTS (SELECT 1 FROM cuotas q WHERE q.credito_id = creditos.id))"
                    )
                ).scalar()
                
    return agg_df, min_tna_val

def generate_bcra_files(
    fecha_corte: date,
    vto_hasta: Optional[date] = None,
    origen: Optional[str] = None,
    socio_originador: Optional[str] = None,
    nro_orden: Optional[str] = None,
    sit_mora: Optional[str] = None,
    comprado: Optional[str] = None,
    min_monto_mora: Optional[float] = None,
    tipo_reporte: Optional[str] = "NORMAL",
    cliente: Optional[str] = None,
) -> bytes:
    agg_df, min_tna_val = _get_bcra_aggregated_data(
        fecha_corte, vto_hasta, origen, socio_originador, nro_orden, sit_mora, comprado, min_monto_mora, tipo_reporte, cliente
    )
    
    if agg_df.empty:
        if tipo_reporte == "RECTIFICATORIO":
            return _create_zip_rectificativa("")
        return _create_zip("", "", "0;000,00\r\n")

    if tipo_reporte == "RECTIFICATORIO":
        rectificativa_lines = []
        periodo = fecha_corte.strftime("%Y%m")
        for _, row in agg_df.iterrows():
            cuil = str(row["CUIL Cliente"]).replace("-", "").strip()
            sit = row["Situacion"]
            total_miles = format_bcra_amount(row["Total_Deuda"])
            total_miles_12 = str(total_miles).zfill(12)
            
            # Format: YYYYMM ; 11 ; CUIL ; 2 ; Sit ; 0 ; Importe (12)
            rectificativa_lines.append(f"{periodo};11;{cuil};2;{sit};0;{total_miles_12}")
            
        rect_txt = "\r\n".join(rectificativa_lines) + "\r\n"
        return _create_zip_rectificativa(rect_txt)
    else:
        proveedores_lines = []
        importes_lines = []
        
        for _, row in agg_df.iterrows():
            cuil = str(row["CUIL Cliente"]).replace("-", "").strip()
            nombre = str(row["Nombre"])
            sit = row["Situacion"]
            total_miles = format_bcra_amount(row["Total_Deuda"])
            
            nombre_padded = nombre.ljust(55)[:55]
            total_miles_proveedores = str(total_miles).zfill(14)
            total_miles_importes = str(total_miles).zfill(12)
            
            proveedores_lines.append(f"11;{cuil};{nombre_padded};{sit};{total_miles_proveedores};0;0;0000;00")
            importes_lines.append(f"11;{cuil};09;{total_miles_importes}")

        proveedores_txt = "\r\n".join(proveedores_lines) + "\r\n"
        importes_txt = "\r\n".join(importes_lines) + "\r\n"
        
        if min_tna_val is not None:
            tna_formatted = f"{float(min_tna_val) * 100:06.2f}".replace(".", ",")
            tasa_txt = f"1;{tna_formatted}\r\n"
        else:
            tasa_txt = "1;000,00\r\n"
            
        return _create_zip(proveedores_txt, importes_txt, tasa_txt)


def _create_zip(proveedores: str, importes: str, tasa: str) -> bytes:
    zip_buffer = io.BytesIO()
    with zipfile.ZipFile(zip_buffer, "a", zipfile.ZIP_DEFLATED, False) as zip_file:
        zip_file.writestr("PROVEEDORES.TXT", proveedores.encode('cp1252', errors='replace'))
        zip_file.writestr("IMPORTES.TXT", importes.encode('cp1252', errors='replace'))
        zip_file.writestr("TASA.TXT", tasa.encode('cp1252', errors='replace'))
    return zip_buffer.getvalue()

def _create_zip_rectificativa(rectificativa: str) -> bytes:
    zip_buffer = io.BytesIO()
    with zipfile.ZipFile(zip_buffer, "a", zipfile.ZIP_DEFLATED, False) as zip_file:
        zip_file.writestr("RECTIFICATIVA.TXT", rectificativa.encode('cp1252', errors='replace'))
    return zip_buffer.getvalue()


def generar_reporte_personalizado_excel(
    fecha_corte: date,
    vto_hasta: Optional[date] = None,
    origen: Optional[str] = None,
    socio_originador: Optional[str] = None,
    nro_orden: Optional[str] = None,
    sit_mora: Optional[str] = None,
    comprado: Optional[str] = None,
    min_monto_mora: Optional[float] = None,
    tipo_reporte: Optional[str] = "NORMAL",
    cliente: Optional[str] = None,
) -> io.BytesIO:
    agg_df, min_tna_val = _get_bcra_aggregated_data(
        fecha_corte, vto_hasta, origen, socio_originador, nro_orden, sit_mora, comprado, min_monto_mora, tipo_reporte, cliente
    )
    
    proveedores_data = []
    importes_data = []
    
    if not agg_df.empty:
        for _, row in agg_df.iterrows():
            cuil = str(row["CUIL Cliente"]).replace("-", "").strip()
            nombre = str(row["Nombre"])
            sit = row["Situacion"]
            total_miles = format_bcra_amount(row["Total_Deuda"])
            
            nombre_padded = nombre.ljust(55)[:55]
            total_miles_proveedores = str(total_miles).zfill(14)
            total_miles_importes = str(total_miles).zfill(12)
            
            if tipo_reporte == "RECTIFICATORIO":
                periodo = fecha_corte.strftime("%Y%m")
                total_miles_12 = str(total_miles).zfill(12)
                proveedores_data.append({
                    "Periodo": periodo,
                    "Tipo Id": "11",
                    "CUIL": cuil,
                    "Columna 4": "2",
                    "Situacion": sit,
                    "Columna 6": "0",
                    "Importe": total_miles_12
                })
            else:
                proveedores_data.append({
                    "Tipo Id": "11",
                    "Nro Id": cuil,
                    "Nombre": nombre_padded,
                    "Situacion": sit,
                    "Importe": total_miles_proveedores,
                    "Encuadramiento Art 26": "0",
                    "Recategorizacion": "0",
                    "Dias Atraso": "0000",
                    "Sit sin reclasif": "00"
                })
                
                importes_data.append({
                    "Tipo Id": "11",
                    "Nro Id": cuil,
                    "Tipo Asistencia": "09",
                    "Importe": total_miles_importes
                })
            
    tasa_data = []
    if tipo_reporte != "RECTIFICATORIO":
        if agg_df.empty:
            tasa_data.append({"Tipo": "0", "TNA": "000,00"})
        else:
            if min_tna_val is not None:
                tna_formatted = f"{float(min_tna_val) * 100:06.2f}".replace(".", ",")
                tasa_data.append({"Tipo": "1", "TNA": tna_formatted})
            else:
                tasa_data.append({"Tipo": "1", "TNA": "000,00"})
            
    df_prov = pd.DataFrame(proveedores_data)
    df_imp = pd.DataFrame(importes_data)
    df_tasa = pd.DataFrame(tasa_data)

    output = io.BytesIO()
    with pd.ExcelWriter(output, engine='openpyxl') as writer:
        if tipo_reporte == "RECTIFICATORIO":
            if df_prov.empty:
                df_prov = pd.DataFrame(columns=["Periodo", "Tipo Id", "CUIL", "Columna 4", "Situacion", "Columna 6", "Importe"])
            df_prov.to_excel(writer, index=False, sheet_name='RECTIFICATIVA')
        else:
            if df_prov.empty:
                df_prov = pd.DataFrame(columns=["Tipo Id", "Nro Id", "Nombre", "Situacion", "Importe", "Encuadramiento Art 26", "Recategorizacion", "Dias Atraso", "Sit sin reclasif"])
            if df_imp.empty:
                df_imp = pd.DataFrame(columns=["Tipo Id", "Nro Id", "Tipo Asistencia", "Importe"])
            df_prov.to_excel(writer, index=False, sheet_name='PROVEEDORES')
            df_imp.to_excel(writer, index=False, sheet_name='IMPORTES')
            df_tasa.to_excel(writer, index=False, sheet_name='TASA')
    output.seek(0)
    return output
