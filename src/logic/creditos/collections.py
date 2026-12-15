"""
Module: collections.py
Description: Logic for processing different types of collections (standard,
             early cancellation, and bonuses). Handles the allocation of funds
             across installments using a prioritized waterfall approach.
"""

import enum
import io
from datetime import date, datetime
from pathlib import Path

import numpy as np  # noqa: E402
import pandas as pd  # noqa: E402
from sqlalchemy import func, text  # noqa: E402
from sqlalchemy.orm import Session, joinedload  # noqa: E402

from src.database.connection import SessionLocal  # noqa: E402
from src.database.models import (  # noqa: E402
    AnticiposSinAplicar,
    Cartera,
    Cliente,
    Cobranza,
    Credito,
    Cuota,
    EstadoCredito,
    EstadoCuota,
    SocioComercial,
    TipoCobranzaEnum,
    Proceso,
    TipoProcesoEnum,
    EstadoProcesoEnum,
)
from src.logic.creditos.penalties import PenaltyManager  # noqa: E402
from src.utils.dates import normalize_date  # noqa: E402
from src.utils.files import select_file


class IdentificadorEnum(enum.Enum):
    CREDITO_ID = "credito_id"
    ID_EXTERNO = "id_externo"
    CLIENTE_CUIL = "cliente_cuil"
    CLIENTE_DNI = "cliente_dni"
    PROVEEDOR_CUIT = "proveedor_cuit"
    CARTERA_ID = "cartera_id"


class CollectionManager:
    """
    =============================================================================
    Class: CollectionManager
    Description: Orchestrates the allocation of received payments to credit
                 installments. Ensures that payments are applied correctly
                 following financial priority rules (IVA -> Interest -> Capital).
    =============================================================================
    """

    def __init__(self, db_session: Session | None = None):
        self.db = db_session or SessionLocal()
        self._own_session = db_session is None

    def __del__(self):
        """
        Safely closes the database session if it was created internally.
        """
        if hasattr(self, "_own_session") and self._own_session and hasattr(self, "db") and self.db:
            self.db.close()

    @staticmethod
    def _normalize_id_val(val_id: int | float | str, as_int: bool = False) -> int | str:
        if pd.isna(val_id):
            return 0 if as_int else ""
        if as_int:
            return int(float(val_id))
        if isinstance(val_id, int) and not isinstance(val_id, bool):
            return str(val_id)
        if isinstance(val_id, float):
            return str(int(val_id)) if val_id.is_integer() else str(val_id)
        val_str = str(val_id).strip()
        if val_str.endswith(".0"):
            val_str = val_str[:-2]
        return val_str

    @staticmethod
    def _clean_amount(val: float | int | None) -> float:
        if val is None or pd.isna(val):
            return 0.0
        rounded = round(float(val), 2)
        return 0.0 if abs(rounded) < 0.005 else rounded

    @staticmethod
    def _format_date_iso(val) -> str | None:
        if val is None or pd.isna(val):
            return None
        if isinstance(val, pd.Timestamp):
            return val.date().isoformat()
        if isinstance(val, datetime):
            return val.date().isoformat()
        if isinstance(val, date):
            return val.isoformat()
        return normalize_date(val, as_type=str)

    @staticmethod
    def _generate_empty_collections() -> pd.DataFrame:
        """
        =============================================================================
        Method: _generate_empty_collections_df
        Description: Generates an empty pandas DataFrame with the standardized schema
                     for collections. Used as a safe return type for early exits
                     when no installments match the query criteria.
        Returns:
            pd.DataFrame: An empty DataFrame with predefined columns and named index.
        =============================================================================
        """

        return pd.DataFrame(
            columns=[
                "credito_id",
                "nro_cuota",
                "fecha_vencimiento",
                "capital",
                "interes",
                "iva",
                "documento",
                "total",
                "tipo_cobranza",
            ],
            index=pd.Index([], name="id"),
        )

    def _fetch_installments_by_identifier(
        self, identificador: str, val_id: int | str, recurso: bool = False
    ) -> pd.DataFrame:
        """
        =============================================================================
        Method: _fetch_installments_by_identifier
        Description: Dynamically constructs and executes an optimized SQL query to
                     retrieve installments (cuotas) based on the provided identifier.
                     Utilizes Python 3.10+ structural pattern matching for highly
                     efficient routing and conditionally applies JOINs.
        Parameters:
            identificador (str): The search dimension (e.g., 'CREDITO_ID', 'CLIENTE_DNI').
            id_val (int | str): The specific value to query against.
        Returns:
            pd.DataFrame: A pandas DataFrame containing the matching installments,
                          indexed by the installment 'id'.
        =============================================================================
        """

        # 1. Iniciamos la query base
        query = self.db.query(Cuota)

        # 2. Ruteo optimizado con match-case, pero encadenando JOINs y WHEREs programáticos
        match identificador:
            case "CREDITO_ID":
                val_id = self._normalize_id_val(val_id, as_int=True)
                credito = self.db.query(Credito).filter(Credito.id == val_id).first()
                if credito and (
                    credito.estado.value if hasattr(credito.estado, "value") else str(credito.estado)
                ) == EstadoCredito.RECHAZADO.value:
                    raise ValueError(
                        f"No se pueden procesar cobranzas sobre el crédito #{val_id} porque está en estado RECHAZADO."
                    )
                query = query.join(Credito).filter(
                    Cuota.credito_id == val_id,
                    Credito.estado != EstadoCredito.RECHAZADO,
                    Cuota.estado != EstadoCuota.ANULADA,
                )

            case "ID_EXTERNO":
                val_id = self._normalize_id_val(val_id, as_int=False)
                matching_credits = self.db.query(Credito).filter(Credito.id_externo == val_id).all()
                if matching_credits and all(
                    (c.estado.value if hasattr(c.estado, "value") else str(c.estado))
                    == EstadoCredito.RECHAZADO.value
                    for c in matching_credits
                ):
                    raise ValueError(
                        f"No se pueden procesar cobranzas sobre el crédito '{val_id}' porque está en estado RECHAZADO."
                    )
                query = query.join(Credito).filter(
                    Credito.id_externo == val_id,
                    Credito.estado != EstadoCredito.RECHAZADO,
                    Cuota.estado != EstadoCuota.ANULADA,
                )

            case "CLIENTE_CUIL":
                val_id = self._normalize_id_val(val_id, as_int=False)
                query = query.join(Credito).filter(
                    Credito.cliente_cuil == val_id,
                    Credito.estado != EstadoCredito.RECHAZADO,
                    Cuota.estado != EstadoCuota.ANULADA,
                )

            case "CLIENTE_DNI":
                val_id = self._normalize_id_val(val_id, as_int=False)
                query = (
                    query.join(Credito)
                    .join(Cliente)
                    .filter(
                        Cliente.documento == val_id,
                        Credito.estado != EstadoCredito.RECHAZADO,
                        Cuota.estado != EstadoCuota.ANULADA,
                    )
                )
            case "PROVEEDOR_CUIT":
                val_id = self._normalize_id_val(val_id, as_int=False)
                query = (
                    query.join(Credito)
                    .join(Cartera, Credito.cartera_id == Cartera.id)
                    .join(SocioComercial, Cartera.socio_id == SocioComercial.id)
                    .filter(
                        SocioComercial.cuit == val_id,
                        Cartera.recurso == recurso,
                        Credito.estado != EstadoCredito.RECHAZADO,
                        Cuota.estado != EstadoCuota.ANULADA,
                        Cuota.estado.in_([EstadoCuota.PENDIENTE, EstadoCuota.MOROSA]),
                    )
                )

            case "CARTERA_ID":
                val_id = self._normalize_id_val(val_id, as_int=True)
                query = (
                    query.join(Credito)
                    .join(Cartera, Credito.cartera_id == Cartera.id)
                    .filter(
                        Cartera.id == val_id,
                        Cartera.recurso == recurso,
                        Credito.estado != EstadoCredito.RECHAZADO,
                        Cuota.estado != EstadoCuota.ANULADA,
                        Cuota.estado.in_([EstadoCuota.PENDIENTE, EstadoCuota.MOROSA]),
                    )
                )

            case _:
                raise ValueError(f"⚠️ '{identificador}' is not a valid identifier type.")

        # 3. Ejecución final
        df = pd.read_sql(query.statement, self.db.connection(), index_col="id")

        return df

    def _calculate_pending_balances(self, df_ctas: pd.DataFrame) -> pd.DataFrame:
        """
        =============================================================================
        Method: _calculate_pending_balances
        Description: Calculates the exact outstanding balances for a given set of
                     installments. It fetches all historical collections linked to
                     these installments, aggregates them, and subtracts them from
                     the original expected values.
                     Filters out completely paid installments and returns a clean,
                     chronologically sorted DataFrame of pending debt.
        Parameters:
            df_ctas (pd.DataFrame): DataFrame of installments indexed by 'id'.
        Returns:
            pd.DataFrame: Sorted DataFrame of pending installments with calculated
                          'total' column.
        =============================================================================
        """
        import pandas as pd

        from sqlalchemy import select
        
        # 1. Preparation of the safe IN clause
        cuotas_ids = list(df_ctas.index)

        # 2. Extraction of historical collections via SQLAlchemy Core API
        stmt = select(Cobranza).where(Cobranza.cuota_id.in_(cuotas_ids))
        df_cobr = pd.read_sql(stmt, self.db.connection(), index_col="cuota_id")

        # 3. Grouping and data crossing (Vectorized)
        df_cobr_sum = df_cobr.groupby("cuota_id")[["capital", "interes", "iva"]].sum()
        df = df_ctas.merge(
            df_cobr_sum,
            left_index=True,
            right_index=True,
            how="left",
            suffixes=("", "_cobr"),
        ).fillna(0.0)

        # 4. Calculation of pending balances per component
        for col in ["capital", "interes", "iva"]:
            df[col] -= df[f"{col}_cobr"].round(2)

        # 5. Column cleanup and chronological ordering
        df.drop(columns=["capital_cobr", "interes_cobr", "iva_cobr"], inplace=True)
        df["fecha_vencimiento"] = pd.to_datetime(df["fecha_vencimiento"])
        df.sort_values(by=["fecha_vencimiento", "credito_id", "nro_cuota"], inplace=True)

        # 6. Identification of total balance and filtering of already paid installments
        df["total"] = df[["capital", "interes", "iva"]].sum(axis=1).round(2)
        df_pending = df[df["total"].round(2) != 0.0].copy()

        return df_pending

    def _get_pending_installments(
        self, identificador: str, id_val: int | str, recurso: bool = False
    ) -> pd.DataFrame:
        """
        =============================================================================
        Method: _get_pending_installments
        Description: Orchestrates the retrieval and calculation of pending debt.
                     Fetches raw installments, validates business rules (like unique
                     external IDs), calculates remaining balances, and returns the
                     final DataFrame ready for allocation. Returns an empty template
                     if no debt exists.
        Parameters:
            identificador (str): The search dimension (e.g., 'CREDITO_ID').
            id_val (int | str): The specific value to query.
        Returns:
            pd.DataFrame: DataFrame with pending installments, or an empty template.
        =============================================================================
        """
        # 1. Initial installment extraction (using the router)
        df_ctas = self._fetch_installments_by_identifier(identificador, id_val, recurso)

        # If there are no installments at all
        if df_ctas.empty:
            return self._generate_empty_collections()

        # 2. Uniqueness validation for ID_EXTERNO
        match identificador:
            case "ID_EXTERNO":
                if len(df_ctas["credito_id"].unique()) > 1:
                    raise ValueError(
                        f"⚠️ There is more than one credit with external ID {id_val}."
                    )
            case "PROVEEDOR_CUIT":
                if not recurso:
                    raise ValueError(
                        "⚠️ We cannot collect using the CUIT of a supplier where the file is without resources."
                    )

        # 3. Calculation of pending balances
        df = self._calculate_pending_balances(df_ctas)

        # 4. Final verification: if there are installments but they are all already paid
        if df.empty:
            return self._generate_empty_collections()

        return df

    def _persist_collections(
        self, df_cobr: pd.DataFrame, payment_date: datetime, proceso_id: int | None = None, commit: bool = True, 
        descripcion: str | None = None, tipo_proceso: str = TipoProcesoEnum.INDIVIDUAL.value
    ) -> pd.DataFrame:
        """
        =============================================================================
        Method: _persist_collections
        Description: Instantiates ORM objects from the processed DataFrame, bulk
                     inserts them into the database, updates the status of all
                     affected credits, and commits the transaction safely.
        Parameters:
            df_cobr (pd.DataFrame): The fully processed collections DataFrame.
            payment_date (datetime | date): The date to stamp on the records.
        Returns:
            pd.DataFrame: The original DataFrame if the transaction succeeds.
        Raises:
            RuntimeError: If the database commit fails, triggers a rollback.
        =============================================================================
        """

        # Create process if no proceso_id is provided
        if not proceso_id:
            proceso = Proceso(
                tipo=tipo_proceso,
                estado=EstadoProcesoEnum.COMPLETADO.value,
                descripcion=descripcion
            )
            self.db.add(proceso)
            self.db.flush()
            proceso_id = proceso.id

        # 1. Instantiate ORM objects in bulk
        for col in ["capital", "interes", "iva"]:
            df_cobr[col] = df_cobr[col].round(2)

        from src.database.models.creditos.carteras import Cartera, OperacionCartera, TipoOperacionCartera
        cuotas_ids = df_cobr.index.tolist()
        # Querying in descending order so the first record for a cuota_id is the latest one.
        ops = self.db.query(OperacionCartera.cuota_id, Cartera.iva, Cartera.tipo_operacion).join(
            Cartera, Cartera.id == OperacionCartera.cartera_id
        ).filter(OperacionCartera.cuota_id.in_(cuotas_ids)).order_by(OperacionCartera.id.desc()).all()
        
        cuota_cartera_map = {}
        for cuota_id, iva, tipo in ops:
            if cuota_id not in cuota_cartera_map:
                cuota_cartera_map[cuota_id] = {"iva": iva, "tipo": tipo}

        tipos_no_facturados = [
            TipoCobranzaEnum.COMUN.value,
            TipoCobranzaEnum.ANTICIPO.value,
            TipoCobranzaEnum.CA.value,
            TipoCobranzaEnum.PENALTY.value,
            TipoCobranzaEnum.RECURSO.value
        ]

        records = []
        for row in df_cobr.itertuples():
            cuota_id = row.Index
            tipo_val = row.tipo_cobranza
            
            facturada = True
            if tipo_val in tipos_no_facturados:
                cartera_info = cuota_cartera_map.get(cuota_id)
                if cartera_info is not None:
                    iva = cartera_info["iva"]
                    tipo_op = cartera_info["tipo"]
                    if tipo_op == TipoOperacionCartera.VENTA:
                        facturada = True if iva is True else False
                    else:
                        facturada = False if iva is True else True
                else:
                    facturada = True if tipo_val == TipoCobranzaEnum.RECURSO.value else False

            records.append({
                "cuota_id": cuota_id,
                "proceso_id": proceso_id,
                "tipo_cobranza": tipo_val,
                "capital": row.capital,
                "interes": row.interes,
                "iva": row.iva,
                "fecha": payment_date,
                "facturada": facturada,
            })

        from sqlalchemy import insert
        self.db.execute(insert(Cobranza), records)
        self.db.flush()

        # 2. Identify and update all affected credits dynamically
        # This prevents errors if the original search was done by DNI or CUIL
        affected_credits = df_cobr["credito_id"].unique().tolist()
        cuotas_db = (
            self.db.query(Cuota).filter(Cuota.credito_id.in_(affected_credits)).all()
        )
        for cuota in cuotas_db:
            cuota.actualizar_estado(payment_date)

        creditos_db = (
            self.db.query(Credito).filter(Credito.id.in_(affected_credits)).all()
        )
        for credito in creditos_db:
            credito.actualizar_estado()

        # 3. Safe persistence
        if commit:
            try:
                self.db.commit()
            except Exception as e:
                self.db.rollback()
                raise RuntimeError(f"Error persisting the collections transaction: {e}")

        columns = {
            "credito_id": "ID Crédito",
            "nro_cuota": "Nro. Cuota",
            "fecha_vencimiento": "Fecha Vencimiento",
            "capital": "Capital",
            "interes": "Interés",
            "iva": "IVA",
            "documento": "Documento",
            "total": "Total",
            "tipo_cobranza": "Tipo Cobranza",
        }
        df_cobr["Fecha Emisión"] = payment_date
        df_cobr.rename(columns=columns, inplace=True)
        df_cobr.set_index(["ID Crédito", "Nro. Cuota"], inplace=True)
        df_cobr["Fecha Vencimiento"] = pd.to_datetime(
            df_cobr["Fecha Vencimiento"]
        ).dt.to_period("D")
        df_cobr = df_cobr.sort_index()
        df_cobr = df_cobr[
            [
                "Fecha Emisión",
                "Tipo Cobranza",
                "Fecha Vencimiento",
                "Capital",
                "Interés",
                "IVA",
                "Total",
            ]
        ]
        df_cobr.attrs["proceso_id"] = proceso_id

        return df_cobr

    def _process_sobrante_as_penalty(
        self,
        df_cobr: pd.DataFrame,
        sobrante: float,
        payment_date: datetime | str,
        tasa_iva: float = 0.21,
        commit: bool = True,
    ) -> pd.DataFrame:
        """
        =============================================================================
        Method: _process_sobrante_as_penalty
        Description: Evaluates if there is a leftover amount (sobrante) and generates
                     a PENALTY credit to absorb it. Safely appends the new penalty
                     installment to the collections DataFrame.
        Parameters:
            df_cobr (pd.DataFrame): The current collections DataFrame.
            sobrante (float): The unused payment amount.
            payment_date (datetime | str): The date of the payment.
            tasa_iva (float): Applicable tax rate.
        Returns:
            pd.DataFrame: The updated DataFrame including the penalty row.
        Raises:
            RuntimeError: If the penalty generation fails.
        =============================================================================
        """
        if sobrante <= 0:
            return df_cobr

        # 1. Share the active session
        new_penalty = PenaltyManager(self.db)

        try:
            # 2. Extract a single valid ID (we take the credit of the last processed installment)
            credito_origen_real = int(df_cobr.iloc[-1]["credito_id"])
            orig_credito = self.db.query(Credito).filter(Credito.id == credito_origen_real).first()
            penalty_tasa_iva = tasa_iva
            if orig_credito and orig_credito.cartera and not orig_credito.cartera.iva:
                penalty_tasa_iva = 0.0

            # 3. Generate the credit and installment using the leftover
            penalty_credito, penalty_cuota = new_penalty.generate_penalty_credit(
                credito_origen_id=credito_origen_real,
                monto_punitorio=sobrante,
                fecha_emision=payment_date,
                fecha_vencimiento=payment_date,
                tasa_iva=penalty_tasa_iva,
                commit=commit,
            )

            # 4. Add the new row using the installment ID as index
            df_cobr.loc[penalty_cuota.id] = {
                "credito_id": penalty_credito.id,
                "nro_cuota": penalty_cuota.nro_cuota,
                # Keeping pd.Timestamp prevents Pandas TypeError:
                "fecha_vencimiento": pd.Timestamp(penalty_cuota.fecha_vencimiento),
                "capital": penalty_cuota.capital,
                "interes": penalty_cuota.interes,
                "iva": penalty_cuota.iva,
                "tipo_cobranza": TipoCobranzaEnum.PENALTY.value,
                "total": round(
                    penalty_cuota.capital + penalty_cuota.interes + penalty_cuota.iva, 2
                ),
            }

        except Exception as e:
            self.db.rollback()
            raise RuntimeError(f"Critical error generating PENALTY for leftover: {e}")

        return df_cobr

    def _process_rounding_adjustment(
        self,
        df_pending: pd.DataFrame,
        df_cobr: pd.DataFrame,
    ):
        if df_cobr.empty or df_pending.empty:
            return df_cobr

        # 1. Total cobrado por cuota y concepto en esta operación
        collected_per_cuota = df_cobr.groupby(level=0)[["capital", "interes", "iva", "total"]].sum()
        
        # Intersect with df_pending to exclude newly generated penalty installments
        valid_indices = collected_per_cuota.index.intersection(df_pending.index)
        collected_per_cuota = collected_per_cuota.loc[valid_indices]
        
        if collected_per_cuota.empty:
            return df_cobr
        
        # 2. Total esperado por cuota original (solo las cuotas tocadas)
        expected_per_cuota = df_pending.loc[collected_per_cuota.index, ["capital", "interes", "iva", "total"]]

        # 3. Diferencia total (lo que falta pagar para que quede CANCELADA)
        diff_total = (expected_per_cuota["total"] - collected_per_cuota["total"]).round(2)

        # 4. Tolerancia: filtramos donde la deuda restante sea mayor a 0 y hasta 0.05
        adjust_mask = (diff_total > 0.0) & (diff_total <= 0.05)
        cuotas_to_adjust = diff_total[adjust_mask].index

        if cuotas_to_adjust.empty:
            return df_cobr

        adjustment_rows = []
        for cuota_id in cuotas_to_adjust:
            # Clonamos la fila original para heredar 'credito_id', 'fecha_vencimiento', etc.
            adj_row = df_pending.loc[cuota_id].copy()
            
            # Formateamos los importes de ajuste exactos por concepto
            rem_capital = round(expected_per_cuota.loc[cuota_id, "capital"] - collected_per_cuota.loc[cuota_id, "capital"], 2)
            rem_interes = round(expected_per_cuota.loc[cuota_id, "interes"] - collected_per_cuota.loc[cuota_id, "interes"], 2)
            rem_iva = round(expected_per_cuota.loc[cuota_id, "iva"] - collected_per_cuota.loc[cuota_id, "iva"], 2)
            
            adj_row["capital"] = max(0.0, rem_capital)
            adj_row["interes"] = max(0.0, rem_interes)
            adj_row["iva"] = max(0.0, rem_iva)
            adj_row["total"] = round(adj_row["capital"] + adj_row["interes"] + adj_row["iva"], 2)
            adj_row["tipo_cobranza"] = TipoCobranzaEnum.AJUSTE.value
            
            # Lo encapsulamos en un dataframe respetando el index
            adjustment_rows.append(pd.DataFrame([adj_row.to_dict()], index=[cuota_id]))

        if adjustment_rows:
            # Preservamos los attrs (por ej. proceso_id)
            attrs_backup = df_cobr.attrs.copy()
            df_adj = pd.concat(adjustment_rows)
            df_cobr = pd.concat([df_cobr, df_adj])
            df_cobr.attrs = attrs_backup

        return df_cobr

    def _allocate_standard_dataframe(
        self,
        df_pending: pd.DataFrame,
        amount: float,
        vto_date: datetime,
        tasa_iva: float = 0.21,
    ) -> tuple[pd.DataFrame, float]:
        """Asigna un monto en cascada estándar (IVA -> Interés -> Capital) sin tocar la BD."""
        df = df_pending.copy()
        vto_ts = pd.Timestamp(vto_date)

        df["total_acum"] = df["total"].cumsum().round(2)
        df_cobr = df[df["total_acum"] <= amount].copy()

        cobr = float(df_cobr["total"].sum()) if not df_cobr.empty else 0.0
        unuse_amount = round(float(amount) - cobr, 2)

        if unuse_amount > 0:
            pending_rows = df[df["total_acum"] > amount]

            if not pending_rows.empty:
                partial_df = pending_rows.iloc[[0]].copy()
                row = partial_df.index.values[0]
                partial_df.loc[row, "total"] = unuse_amount

                expected_iva = float(partial_df.loc[row, "iva"])
                expected_int = float(partial_df.loc[row, "interes"])
                if expected_iva <= 0.0:
                    tasa_iva_cuota = 0.0
                elif expected_int > 0.0:
                    tasa_iva_cuota = expected_iva / expected_int
                else:
                    tasa_iva_cuota = tasa_iva

                if unuse_amount <= (expected_int + expected_iva):
                    if tasa_iva_cuota > 0.0:
                        partial_df.loc[row, "interes"] = round(
                            unuse_amount / (1 + tasa_iva_cuota), 2
                        )
                        partial_df.loc[row, "iva"] = round(
                            unuse_amount - partial_df.loc[row, "interes"], 2
                        )
                    else:
                        partial_df.loc[row, "interes"] = unuse_amount
                        partial_df.loc[row, "iva"] = 0.0
                    partial_df.loc[row, "capital"] = 0.0
                else:
                    partial_df.loc[row, "capital"] = round(
                        unuse_amount - float(partial_df.loc[row, ["interes", "iva"]].sum()),
                        2,
                    )

                df_cobr = pd.concat([df_cobr, partial_df], axis=0)

        if "total_acum" in df_cobr.columns:
            df_cobr.drop(columns=["total_acum"], inplace=True)

        if not df_cobr.empty:
            df_cobr["tipo_cobranza"] = np.where(
                df_cobr["fecha_vencimiento"] <= vto_ts,
                TipoCobranzaEnum.COMUN.value,
                TipoCobranzaEnum.ANTICIPO.value,
            )
            total_cobrado = float(df_cobr["total"].sum())
        else:
            df_cobr["tipo_cobranza"] = pd.Series(dtype="object")
            total_cobrado = 0.0

        sobrante = round(float(amount) - total_cobrado, 2)
        return df_cobr, sobrante

    def _allocate_early_dataframe(
        self,
        df_pending: pd.DataFrame,
        amount: float,
        vto_date: datetime,
        tasa_iva: float = 0.21,
    ) -> tuple[pd.DataFrame, float, pd.DataFrame]:
        """Asigna cancelación anticipada (COMUN + CA + BCA) en memoria sin tocar la BD."""
        df = df_pending.copy()
        vto_ts = pd.Timestamp(vto_date)

        a_vencer = df["fecha_vencimiento"] > vto_ts
        df_BCA = df.loc[a_vencer].copy()
        df.loc[a_vencer, ["interes", "iva"]] = [0.0, 0.0]
        df["total"] = df[["capital", "interes", "iva"]].sum(axis=1)

        df["total_acum"] = df["total"].cumsum().round(2)
        df_cobr = df[df["total_acum"] <= amount].copy()

        cobr = float(df_cobr["total"].sum()) if not df_cobr.empty else 0.0
        unuse_amount = round(float(amount) - cobr, 2)

        if unuse_amount > 0:
            pending_rows = df[df["total_acum"] > amount]

            if not pending_rows.empty:
                partial_df = pending_rows.iloc[[0]].copy()
                row = partial_df.index.values[0]
                partial_df.loc[row, "total"] = unuse_amount

                expected_iva = float(partial_df.loc[row, "iva"])
                expected_int = float(partial_df.loc[row, "interes"])
                if expected_iva <= 0.0:
                    tasa_iva_cuota = 0.0
                elif expected_int > 0.0:
                    tasa_iva_cuota = expected_iva / expected_int
                else:
                    tasa_iva_cuota = tasa_iva

                if unuse_amount <= (expected_int + expected_iva):
                    if tasa_iva_cuota > 0.0:
                        partial_df.loc[row, "interes"] = round(
                            unuse_amount / (1 + tasa_iva_cuota), 2
                        )
                        partial_df.loc[row, "iva"] = round(
                            unuse_amount - partial_df.loc[row, "interes"], 2
                        )
                    else:
                        partial_df.loc[row, "interes"] = unuse_amount
                        partial_df.loc[row, "iva"] = 0.0
                    partial_df.loc[row, "capital"] = 0.0
                else:
                    partial_df.loc[row, "capital"] = round(
                        unuse_amount - float(partial_df.loc[row, ["interes", "iva"]].sum()),
                        2,
                    )

                df_cobr = pd.concat([df_cobr, partial_df], axis=0)

        if "total_acum" in df_cobr.columns:
            df_cobr.drop(columns=["total_acum"], inplace=True)

        if not df_cobr.empty:
            df_cobr["tipo_cobranza"] = np.where(
                df_cobr["fecha_vencimiento"] <= vto_ts,
                TipoCobranzaEnum.COMUN.value,
                TipoCobranzaEnum.CA.value,
            )
            total_cobrado = float(df_cobr["total"].sum())
        else:
            df_cobr["tipo_cobranza"] = pd.Series(dtype="object")
            total_cobrado = 0.0

        sobrante = round(float(amount) - total_cobrado, 2)

        if not df_BCA.empty and not df_cobr.empty:
            df_BCA = df_BCA.merge(
                df_cobr["capital"], left_index=True, right_index=True, suffixes=("", "_BCA")
            )
            df_BCA["capital"] = (df_BCA["capital"] - df_BCA["capital_BCA"]).round(2)
            df_BCA.drop(columns=["capital_BCA"], inplace=True)
            df_BCA = df_BCA.loc[df_BCA["capital"] == 0.0]
            df_BCA["total"] = df_BCA[["capital", "interes", "iva"]].sum(axis=1)

            if not df_BCA.empty:
                df_BCA["tipo_cobranza"] = TipoCobranzaEnum.BCA.value
                df_cobr = pd.concat([df_cobr, df_BCA])

        return df_cobr, sobrante, df

    def _calculate_penalty_breakdown(
        self,
        credito_origen_id: int,
        sobrante: float,
        tasa_iva: float = 0.21,
    ) -> dict:
        """Calcula en memoria el desglose de un crédito PENALTY replicando PenaltyManager."""
        orig_credito = (
            self.db.query(Credito)
            .options(joinedload(Credito.cartera), joinedload(Credito.cliente))
            .filter(Credito.id == credito_origen_id)
            .first()
        )
        if not orig_credito:
            raise ValueError(f"Origin credit with ID {credito_origen_id} not found.")

        penalty_tasa_iva = tasa_iva
        if orig_credito.cartera and not orig_credito.cartera.iva:
            penalty_tasa_iva = 0.0

        monto_bruto = round(float(sobrante), 2)
        interes_neto = round(monto_bruto / (1 + penalty_tasa_iva), 2)
        monto_iva = round(monto_bruto - interes_neto, 2)

        cliente_nombre = None
        if orig_credito.cliente:
            cliente_nombre = f"{orig_credito.cliente.apellido}, {orig_credito.cliente.nombre}"

        return {
            "credito_origen_id": int(orig_credito.id),
            "id_externo": f"PEN-{orig_credito.id}",
            "cliente_cuil": orig_credito.cliente_cuil,
            "cliente_nombre": cliente_nombre,
            "capital": 0.0,
            "interes": self._clean_amount(interes_neto),
            "iva": self._clean_amount(monto_iva),
            "total": self._clean_amount(interes_neto + monto_iva),
        }

    def resolve_individual_tipo_cobranza(
        self,
        df_cobr: pd.DataFrame,
        payment_date: datetime,
        anticipada: bool,
        tipo_cobranza: str | None = None,
    ) -> pd.DataFrame:
        """Aplica el override de tipo_cobranza propio del endpoint individual."""
        if df_cobr.empty or anticipada:
            return df_cobr

        tipo_solicitado = (tipo_cobranza or "COMUN").upper()
        if tipo_solicitado not in ("COMUN", "AJUSTE"):
            return df_cobr

        credito_ids = [int(cid) for cid in df_cobr["credito_id"].dropna().unique().tolist()]
        recurso_map: dict[int, bool] = {}
        if credito_ids:
            creditos = (
                self.db.query(Credito)
                .options(joinedload(Credito.cartera))
                .filter(Credito.id.in_(credito_ids))
                .all()
            )
            recurso_map = {
                c.id: bool(c.cartera and c.cartera.recurso)
                for c in creditos
            }

        payment_date_only = normalize_date(payment_date, as_type=date)
        nuevos_tipos = []
        for idx_pos in range(len(df_cobr)):
            row = df_cobr.iloc[idx_pos]
            tipo_actual = row["tipo_cobranza"]
            tipo_actual = tipo_actual.value if hasattr(tipo_actual, "value") else str(tipo_actual)

            if tipo_actual not in (TipoCobranzaEnum.COMUN.value, TipoCobranzaEnum.ANTICIPO.value):
                nuevos_tipos.append(tipo_actual)
                continue

            if tipo_solicitado == "AJUSTE":
                nuevos_tipos.append(TipoCobranzaEnum.AJUSTE.value)
            else:
                cred_id = int(row["credito_id"]) if pd.notna(row["credito_id"]) else None
                if cred_id is not None and recurso_map.get(cred_id, False):
                    nuevos_tipos.append(TipoCobranzaEnum.RECURSO.value)
                else:
                    fecha_vto = row["fecha_vencimiento"]
                    fecha_vto_date = (
                        fecha_vto.date()
                        if isinstance(fecha_vto, (datetime, pd.Timestamp))
                        else fecha_vto
                    )
                    if fecha_vto_date and fecha_vto_date > payment_date_only:
                        nuevos_tipos.append(TipoCobranzaEnum.ANTICIPO.value)
                    else:
                        nuevos_tipos.append(TipoCobranzaEnum.COMUN.value)

        df_result = df_cobr.copy()
        df_result["tipo_cobranza"] = nuevos_tipos
        return df_result

    def process_standard_payment(
        self,
        identificador: str,
        id_val: int | str | None,
        amount: float,
        payment_date: datetime | str | None = None,
        vto_date: datetime | str | None = None,
        tasa_iva: float = 0.21,
        proceso_id: int | None = None,
        commit: bool = True,
    ) -> pd.DataFrame:

        # 1. Normalization
        payment_date = normalize_date(payment_date)
        vto_date = normalize_date(vto_date) if vto_date is not None else payment_date

        # 2. Debt extraction and calculation (Early exit if there is no debt)
        df = self._get_pending_installments(identificador, id_val)
        if df.empty:
            return self._generate_empty_collections()

        # 3-6. Allocation & classification
        df_cobr, sobrante = self._allocate_standard_dataframe(
            df_pending=df,
            amount=amount,
            vto_date=vto_date,
            tasa_iva=tasa_iva,
        )

        # We delegate the penalty creation (if leftover is 0, the function returns the intact DF)
        df_cobr = self._process_sobrante_as_penalty(
            df_cobr, sobrante, payment_date, tasa_iva, commit=commit
        )
        df_cobr = self._process_rounding_adjustment(df, df_cobr)
        
        # 7. Final delegated persistence
        return self._persist_collections(df_cobr, payment_date, proceso_id=proceso_id, commit=commit, descripcion=f"{identificador}: {id_val}")

    def process_early_cancellation(
        self,
        identificador: str,
        id_val: int | str | None,
        amount: float,
        payment_date: datetime | str | None = None,
        vto_date: datetime | str | None = None,
        tasa_iva: float = 0.21,
        proceso_id: int | None = None,
        commit: bool = True,
    ) -> pd.DataFrame:
        """
        =============================================================================
        Method: process_early_cancellation
        Description: Handles total or partial early cancellation. Usually prioritizes
                     capital reduction and may involve interest waivers.
        =============================================================================
        """

        # 1. Normalization
        payment_date = normalize_date(payment_date)
        vto_date = normalize_date(vto_date) if vto_date is not None else payment_date

        # 2. Debt extraction and calculation (Early exit if there is no debt)
        df = self._get_pending_installments(identificador, id_val)
        if df.empty:
            return df

        # 3-6. Allocation & classification
        df_cobr, sobrante, df_adj_base = self._allocate_early_dataframe(
            df_pending=df,
            amount=amount,
            vto_date=vto_date,
            tasa_iva=tasa_iva,
        )

        # We delegate the penalty creation (if leftover is 0, the function returns the intact DF)
        df_cobr = self._process_sobrante_as_penalty(
            df_cobr, sobrante, payment_date, tasa_iva, commit=commit
        )

        df_cobr = self._process_rounding_adjustment(df_adj_base, df_cobr)

        # 7. Final delegated persistence
        return self._persist_collections(df_cobr, payment_date, proceso_id=proceso_id, commit=commit, descripcion=f"{identificador}: {id_val}")

    def process_resource(
        self,
        identificador: str,
        id_val: int | str,
        amount: float,
        payment_date: str | datetime,
        proceso_id: int | None = None,
    ) -> pd.DataFrame:
        """
        =============================================================================
        Method: process_resource
        Description: Processes wholesale institutional resource collections. Tracks
                     historical advances (anticipos), updates the available cash
                     pool, filters fully covered installments ordered by due date,
                     persists collections under RECURSO type, and stores any
                     leftover amount as a new partner advance. Safe against DB locks.
        Parameters:
            payment_date (str | datetime): The settlement transaction date.
            amount (float): Raw cash amount received from the partner.
            id_val (int | str): The identification value (CUIT or Portfolio ID).
            identificador (str): The dimension type (defaults to 'PROVEEDOR_CUIT').
        Returns:
            pd.DataFrame: Processed collections breakdown template or an empty template.
        =============================================================================
        """

        from src.database.models import TipoCobranzaEnum
        from src.database.models.creditos.carteras import EstadoCartera

        payment_date = normalize_date(payment_date)
        id_tipo = identificador.upper()

        try:
            # 0. Verification of portfolio states and socio resolution without multiplying rows
            socio_id = None
            socio_razon_social = None
            if id_tipo == "PROVEEDOR_CUIT":
                id_val = self._normalize_id_val(id_val, as_int=False)
                carteras_pendientes = self.db.query(Cartera).join(SocioComercial).filter(
                    SocioComercial.cuit == id_val,
                    Cartera.recurso == True,
                    Cartera.estado == EstadoCartera.PENDIENTE
                ).all()
                if carteras_pendientes:
                    ids = [c.id for c in carteras_pendientes]
                    raise ValueError(f"⚠️ El socio posee carteras con recurso PENDIENTES de confirmación (IDs: {ids}). Debe confirmarlas antes de procesar la cobranza.")
                cartera_recurso = (
                    self.db.query(Cartera.socio_id, SocioComercial.razon_social)
                    .join(SocioComercial, SocioComercial.id == Cartera.socio_id)
                    .filter(SocioComercial.cuit == id_val, Cartera.recurso == True)
                    .first()
                )
                if cartera_recurso:
                    socio_id, socio_razon_social = cartera_recurso
                else:
                    socio = self.db.query(SocioComercial.razon_social).filter(SocioComercial.cuit == id_val).first()
                    socio_razon_social = socio[0] if socio else None
            elif id_tipo == "CARTERA_ID":
                id_val = self._normalize_id_val(id_val, as_int=True)
                cartera = (
                    self.db.query(Cartera)
                    .options(joinedload(Cartera.socio))
                    .filter(Cartera.id == id_val)
                    .first()
                )
                if cartera and cartera.estado == EstadoCartera.PENDIENTE:
                    raise ValueError(f"⚠️ La cartera {cartera.id} se encuentra PENDIENTE. Debe confirmarla antes de procesar la cobranza.")
                socio_id = cartera.socio_id if (cartera and cartera.recurso) else None
                socio_razon_social = cartera.socio.razon_social if (cartera and cartera.socio) else None

            # 1. Query historical advances directly by socio_id (without joining Cartera)
            if socio_id is not None:
                query_anticipos = self.db.query(AnticiposSinAplicar).filter(
                    AnticiposSinAplicar.socio_id == socio_id
                )
                anticipos = pd.read_sql(
                    query_anticipos.statement,
                    self.db.connection(),
                    index_col="id",
                )
                monto_anticipos = (
                    float(anticipos["monto"].sum()) if "monto" in anticipos.columns else 0.0
                )
            else:
                monto_anticipos = 0.0

            amount += monto_anticipos
            # 3. Extraction and calculation of filtered current debt
            df = self._fetch_installments_by_identifier(identificador, id_val, True)
            df = self._calculate_pending_balances(df)

            # 4. Chronological grouping by due date to determine total coverage
            df_vto = df.groupby("fecha_vencimiento")[["total"]].sum().sort_index()
            df_vto["total_acum"] = df_vto["total"].cumsum().round(2)
            df_vto = df_vto[df_vto["total_acum"] <= amount]
            sobrante = round(amount - df_vto["total"].sum() - monto_anticipos, 2)

            # 5. Filtering of installments falling within fully covered due dates
            df = df.loc[df["fecha_vencimiento"].isin(df_vto.index)].copy()

            fecha_iso = normalize_date(payment_date, as_type=str)

            def _insert_anticipo_socio(target_proceso_id: int | None) -> None:
                if socio_id is not None:
                    self.db.execute(
                        text("""
                            INSERT INTO anticipos_socios (socio_id, monto, fecha, proceso_id)
                            VALUES (:socio_id, :monto, :fecha, :proceso_id)
                        """),
                        {
                            "socio_id": socio_id,
                            "monto": sobrante,
                            "fecha": fecha_iso,
                            "proceso_id": target_proceso_id,
                        },
                    )
                elif id_tipo == "PROVEEDOR_CUIT":
                    self.db.execute(
                        text("""
                            INSERT INTO anticipos_socios (socio_id, monto, fecha, proceso_id)
                            SELECT id, :monto, :fecha, :proceso_id FROM socios_comerciales WHERE cuit = :cuit
                        """),
                        {
                            "monto": sobrante,
                            "fecha": fecha_iso,
                            "proceso_id": target_proceso_id,
                            "cuit": id_val,
                        },
                    )
                elif id_tipo == "CARTERA_ID":
                    self.db.execute(
                        text("""
                            INSERT INTO anticipos_socios (socio_id, monto, fecha, proceso_id)
                            SELECT socio_id, :monto, :fecha, :proceso_id FROM carteras WHERE id = :cartera_id
                        """),
                        {
                            "monto": sobrante,
                            "fecha": fecha_iso,
                            "proceso_id": target_proceso_id,
                            "cartera_id": id_val,
                        },
                    )
                self.db.flush()

            # 6. Guard clause: If no installments are collected, save the advance (unlinked) and exit
            if df.empty:
                if sobrante != 0:
                    _insert_anticipo_socio(None)
                self.db.commit()
                res = self._generate_empty_collections()
                res.attrs["anticipos_previos"] = monto_anticipos
                res.attrs["sobrante"] = sobrante
                res.attrs["anticipos_actualizado"] = round(monto_anticipos + sobrante, 2)
                return res

            # 7. Create/resolve Proceso first so anticipos_socios links to proceso_id
            descripcion = socio_razon_social if socio_razon_social else f"{identificador}: {id_val}"
            if proceso_id is None:
                proceso = Proceso(
                    tipo=TipoProcesoEnum.RECURSO.value,
                    estado=EstadoProcesoEnum.COMPLETADO.value,
                    descripcion=descripcion,
                )
                self.db.add(proceso)
                self.db.flush()
                proceso_id = proceso.id
            else:
                proceso = self.db.query(Proceso).filter(Proceso.id == proceso_id).first()

            if sobrante != 0:
                _insert_anticipo_socio(proceso_id)
            elif proceso is not None:
                proceso.snapshot_json = {
                    "recurso_anticipo_tracked": True,
                    "recurso_sobrante": 0.0,
                }
                self.db.flush()

            # 8. Final classification of collection type and delegation of persistence (which includes commit)
            df["tipo_cobranza"] = TipoCobranzaEnum.RECURSO.value
            res = self._persist_collections(
                df, 
                payment_date, 
                proceso_id=proceso_id, 
                descripcion=descripcion,
                tipo_proceso=TipoProcesoEnum.RECURSO.value
            )
            res.attrs["anticipos_previos"] = monto_anticipos
            res.attrs["sobrante"] = sobrante
            res.attrs["anticipos_actualizado"] = round(monto_anticipos + sobrante, 2)
            return res

        except Exception as e:
            self.db.rollback()
            raise RuntimeError(f"Error processing partner resources: {e}")

    def _get_last_canceled_credit(self, identificador: str, id_val: int | str):
        from src.database.models import Credito, Cliente, Cartera, TipoCredito, EstadoCredito, SocioComercial
        query = self.db.query(Credito).filter(
            Credito.tipo_credito != TipoCredito.PENALTY.value,
            Credito.estado == EstadoCredito.CANCELADO.value
        )
        match identificador:
            case "CREDITO_ID":
                val_id = self._normalize_id_val(id_val, as_int=True)
                query = query.filter(Credito.id == val_id)
            case "ID_EXTERNO":
                val_id = self._normalize_id_val(id_val, as_int=False)
                query = query.filter(Credito.id_externo == val_id)
            case "CLIENTE_CUIL":
                val_id = self._normalize_id_val(id_val, as_int=False)
                query = query.filter(Credito.cliente_cuil == val_id)
            case "CLIENTE_DNI":
                val_id = self._normalize_id_val(id_val, as_int=False)
                query = query.join(Cliente).filter(Cliente.documento == val_id)
            case "PROVEEDOR_CUIT":
                val_id = self._normalize_id_val(id_val, as_int=False)
                query = (
                    query.join(Cartera, Credito.cartera_id == Cartera.id)
                    .join(SocioComercial, Cartera.socio_id == SocioComercial.id)
                    .filter(SocioComercial.cuit == val_id)
                )
            case "CARTERA_ID":
                val_id = self._normalize_id_val(id_val, as_int=True)
                query = query.filter(Credito.cartera_id == val_id)
            case _:
                return None
                
        return query.order_by(Credito.id.desc()).first()

    def _parse_massive_excel(
        self,
        data_source,
        identificador: str,
        id_column: str = "A",
        amount_column: str = "B",
    ) -> tuple[pd.DataFrame, str]:
        match identificador:
            case "CREDITO_ID":
                ident = "credito_id"
            case "CLIENTE_CUIL":
                ident = "cliente_cuil"
            case "CLIENTE_DNI":
                ident = "cliente_dni"
            case "ID_EXTERNO":
                ident = "id_externo"
            case "PROVEEDOR_CUIT":
                ident = "proveedor_cuit"
            case "CARTERA_ID":
                ident = "cartera_id"
            case _:
                raise ValueError(
                    f"Identificador '{identificador}' no soportado para cobros masivos."
                )

        # By passing a single comma-separated string, Pandas treats them as Excel column letters (A, B, N, etc)
        # instead of literal column header names.
        df = pd.read_excel(data_source, usecols=f"{id_column},{amount_column}")
        header = [ident, "monto"]
        df.columns = header
        df.dropna(subset=[ident, "monto"], inplace=True)
        valores_invalidos = {
            "total",
            "total general",
            "nan",
            "none",
            "",
            ident.lower(),
            "id",
            "id_credito",
            "id credito",
            "id_externo",
            "id externo",
        }
        df = df[~df[ident].astype(str).str.strip().str.lower().isin(valores_invalidos)]
        df["monto"] = pd.to_numeric(df["monto"], errors="coerce")
        df.dropna(subset=["monto"], inplace=True)
        df = df[df["monto"] != 0]

        df[ident] = df[ident].apply(lambda x: self._normalize_id_val(x, as_int=False))
        df = df[df[ident] != ""]
        df = df.groupby(ident)[["monto"]].sum().reset_index()

        if (df["monto"] >= 0).all() or (df["monto"] <= 0).all():
            df["monto"] = df["monto"].abs()
        else:
            raise ValueError("Amounts with different signs.")

        return df, ident

    def _build_preview_rows_and_summary(
        self,
        simulated_items: list[dict],
        pending_saldo_map: dict[int, float],
        payment_date: datetime,
        monto_ingresado: float,
    ) -> tuple[list[dict], dict, list[str]]:
        """
        Enriquece las filas simuladas (cuotas reales y penalties nuevos) con datos
        de Cuota/Credito/Cliente mediante consultas en bloque (read-only) y arma el resumen.
        """
        cuota_ids = sorted(
            {
                int(item["cuota_id"])
                for item in simulated_items
                if item.get("cuota_id") is not None
            }
        )

        cuota_map: dict[int, Cuota] = {}
        if cuota_ids:
            cuotas_db = (
                self.db.query(Cuota)
                .options(joinedload(Cuota.credito).joinedload(Credito.cliente))
                .filter(Cuota.id.in_(cuota_ids))
                .all()
            )
            cuota_map = {c.id: c for c in cuotas_db}

        imputado_por_cuota: dict[int, float] = {}
        for item in simulated_items:
            cid = item.get("cuota_id")
            if cid is not None:
                imputado_por_cuota[cid] = round(
                    imputado_por_cuota.get(cid, 0.0) + float(item["total"]), 2
                )

        payment_date_norm = normalize_date(payment_date)
        payment_date_iso = self._format_date_iso(payment_date_norm)

        filas: list[dict] = []
        cuota_result_state: dict[int, str] = {}
        creditos_afectados: set[int] = set()
        clientes_afectados: set[str] = set()

        for item in simulated_items:
            tipo_val = (
                item["tipo_cobranza"].value
                if hasattr(item["tipo_cobranza"], "value")
                else str(item["tipo_cobranza"])
            )
            cap = self._clean_amount(item["capital"])
            inte = self._clean_amount(item["interes"])
            iva = self._clean_amount(item["iva"])
            tot = self._clean_amount(item["total"])

            if item.get("es_penalty_nuevo"):
                cuil = item.get("cliente_cuil")
                if item.get("credito_origen_id") is not None:
                    creditos_afectados.add(int(item["credito_origen_id"]))
                if cuil:
                    clientes_afectados.add(cuil)

                filas.append(
                    {
                        "cuota_id": None,
                        "credito_id": None,
                        "credito_origen_id": item.get("credito_origen_id"),
                        "id_externo": item.get("id_externo"),
                        "cliente_cuil": cuil,
                        "cliente_nombre": item.get("cliente_nombre"),
                        "identificador_origen": item.get("identificador_origen"),
                        "nro_cuota": 1,
                        "fecha_vencimiento": self._format_date_iso(
                            item.get("fecha_vencimiento")
                        ),
                        "fecha_pago": payment_date_iso,
                        "tipo_cobranza": TipoCobranzaEnum.PENALTY.value,
                        "capital": cap,
                        "interes": inte,
                        "iva": iva,
                        "total": tot,
                        "saldo_anterior_cuota": tot,
                        "saldo_restante_cuota": 0.0,
                        "estado_anterior_cuota": "NUEVO PENALTY",
                        "estado_resultante_cuota": EstadoCuota.CANCELADA.value,
                        "es_penalty_nuevo": True,
                        "es_ajuste_redondeo": False,
                        "es_bonificacion_ca": False,
                    }
                )
                continue

            cuota_id = int(item["cuota_id"])
            cuota_obj = cuota_map.get(cuota_id)
            credito_obj = cuota_obj.credito if cuota_obj else None
            cliente_obj = credito_obj.cliente if credito_obj else None

            credito_id = (
                int(credito_obj.id)
                if credito_obj
                else (int(item["credito_id"]) if item.get("credito_id") is not None else None)
            )
            id_externo = credito_obj.id_externo if credito_obj else None
            cliente_cuil = credito_obj.cliente_cuil if credito_obj else None
            cliente_nombre = (
                f"{cliente_obj.apellido}, {cliente_obj.nombre}"
                if cliente_obj
                else None
            )
            nro_cuota = (
                int(cuota_obj.nro_cuota)
                if cuota_obj
                else int(item.get("nro_cuota") or 1)
            )
            fecha_vto_raw = (
                cuota_obj.fecha_vencimiento
                if cuota_obj
                else item.get("fecha_vencimiento")
            )
            fecha_vto_iso = self._format_date_iso(fecha_vto_raw)

            estado_ant = (
                (
                    cuota_obj.estado.value
                    if hasattr(cuota_obj.estado, "value")
                    else str(cuota_obj.estado)
                )
                if cuota_obj
                else EstadoCuota.PENDIENTE.value
            )

            if cuota_id in pending_saldo_map:
                saldo_ant = self._clean_amount(pending_saldo_map[cuota_id])
            elif cuota_obj is not None:
                saldo_ant = self._clean_amount(
                    float(cuota_obj.capital) + float(cuota_obj.interes) + float(cuota_obj.iva)
                )
            else:
                saldo_ant = tot

            total_imputado = imputado_por_cuota.get(cuota_id, tot)
            saldo_rest = self._clean_amount(max(0.0, round(saldo_ant - total_imputado, 2)))

            cred_est = (
                (
                    credito_obj.estado.value
                    if hasattr(credito_obj.estado, "value")
                    else str(credito_obj.estado)
                )
                if credito_obj and credito_obj.estado is not None
                else None
            )

            if saldo_rest <= 0.0:
                estado_res = EstadoCuota.CANCELADA.value
            elif estado_ant == EstadoCuota.INCOBRABLE.value or cred_est == "INCOBRABLE":
                estado_res = EstadoCuota.INCOBRABLE.value
            elif fecha_vto_raw is not None and payment_date_norm > normalize_date(fecha_vto_raw):
                estado_res = EstadoCuota.MOROSA.value
            else:
                estado_res = EstadoCuota.PENDIENTE.value

            cuota_result_state[cuota_id] = estado_res
            if credito_id is not None:
                creditos_afectados.add(credito_id)
            if cliente_cuil:
                clientes_afectados.add(cliente_cuil)

            filas.append(
                {
                    "cuota_id": cuota_id,
                    "credito_id": credito_id,
                    "credito_origen_id": None,
                    "id_externo": id_externo,
                    "cliente_cuil": cliente_cuil,
                    "cliente_nombre": cliente_nombre,
                    "identificador_origen": item.get("identificador_origen"),
                    "nro_cuota": nro_cuota,
                    "fecha_vencimiento": fecha_vto_iso,
                    "fecha_pago": payment_date_iso,
                    "tipo_cobranza": tipo_val,
                    "capital": cap,
                    "interes": inte,
                    "iva": iva,
                    "total": tot,
                    "saldo_anterior_cuota": saldo_ant,
                    "saldo_restante_cuota": saldo_rest,
                    "estado_anterior_cuota": estado_ant,
                    "estado_resultante_cuota": estado_res,
                    "es_penalty_nuevo": False,
                    "es_ajuste_redondeo": bool(item.get("es_ajuste_redondeo", False)),
                    "es_bonificacion_ca": tipo_val == TipoCobranzaEnum.BCA.value,
                }
            )

        filas.sort(
            key=lambda f: (
                f["credito_id"] if f["credito_id"] is not None else (f["credito_origen_id"] or 0),
                f["fecha_vencimiento"] or "",
                f["nro_cuota"],
                1 if f["es_penalty_nuevo"] else 0,
                1 if f["es_ajuste_redondeo"] else 0,
            )
        )

        por_tipo: dict[str, dict] = {}
        total_capital = 0.0
        total_interes = 0.0
        total_iva = 0.0
        total_cobranzas = 0.0
        cantidad_penalties = 0
        monto_penalties = 0.0
        cantidad_ajustes = 0
        monto_ajustes = 0.0
        cantidad_bca = 0
        monto_bca = 0.0

        for f in filas:
            t = f["tipo_cobranza"]
            if t not in por_tipo:
                por_tipo[t] = {
                    "cantidad": 0,
                    "capital": 0.0,
                    "interes": 0.0,
                    "iva": 0.0,
                    "total": 0.0,
                }
            por_tipo[t]["cantidad"] += 1
            por_tipo[t]["capital"] = self._clean_amount(por_tipo[t]["capital"] + f["capital"])
            por_tipo[t]["interes"] = self._clean_amount(por_tipo[t]["interes"] + f["interes"])
            por_tipo[t]["iva"] = self._clean_amount(por_tipo[t]["iva"] + f["iva"])
            por_tipo[t]["total"] = self._clean_amount(por_tipo[t]["total"] + f["total"])

            total_capital += f["capital"]
            total_interes += f["interes"]
            total_iva += f["iva"]
            total_cobranzas += f["total"]

            if f["es_penalty_nuevo"]:
                cantidad_penalties += 1
                monto_penalties += f["total"]
            if f["es_ajuste_redondeo"]:
                cantidad_ajustes += 1
                monto_ajustes += f["total"]
            if f["es_bonificacion_ca"]:
                cantidad_bca += 1
                monto_bca += f["total"]

        cuotas_a_cancelar = sum(
            1 for est in cuota_result_state.values() if est == EstadoCuota.CANCELADA.value
        )
        cuotas_pago_parcial = len(cuota_result_state) - cuotas_a_cancelar

        advertencias: list[str] = []
        if cantidad_penalties > 0:
            advertencias.append(
                f"Se generará(n) {cantidad_penalties} crédito(s) PENALTY automático(s) por un total de ${self._clean_amount(monto_penalties):,.2f}."
            )
        if cantidad_ajustes > 0:
            advertencias.append(
                f"Se aplicará(n) {cantidad_ajustes} ajuste(s) automático(s) de redondeo (≤ $0,05) por ${self._clean_amount(monto_ajustes):,.2f}."
            )
        if cantidad_bca > 0:
            advertencias.append(
                f"Se registrará(n) {cantidad_bca} bonificación(es) por cancelación anticipada (BCA) por ${self._clean_amount(monto_bca):,.2f}."
            )

        resumen = {
            "monto_ingresado": self._clean_amount(monto_ingresado),
            "total_capital": self._clean_amount(total_capital),
            "total_interes": self._clean_amount(total_interes),
            "total_iva": self._clean_amount(total_iva),
            "total_cobranzas": self._clean_amount(total_cobranzas),
            "cantidad_filas": len(filas),
            "cantidad_cuotas_afectadas": len(cuota_result_state),
            "cantidad_creditos_afectados": len(creditos_afectados),
            "cantidad_clientes_afectados": len(clientes_afectados),
            "cuotas_a_cancelar": cuotas_a_cancelar,
            "cuotas_pago_parcial": cuotas_pago_parcial,
            "cantidad_penalties_nuevos": cantidad_penalties,
            "monto_penalties_nuevos": self._clean_amount(monto_penalties),
            "cantidad_ajustes_redondeo": cantidad_ajustes,
            "monto_ajustes_redondeo": self._clean_amount(monto_ajustes),
            "cantidad_bonificaciones_ca": cantidad_bca,
            "monto_bonificaciones_ca": self._clean_amount(monto_bca),
            "por_tipo": por_tipo,
        }

        return filas, resumen, advertencias

    def _simulate_single_allocation(
        self,
        identificador: str,
        id_val: int | str,
        amount: float,
        payment_date_dt: datetime,
        vto_date_dt: datetime,
        early: bool,
        tasa_iva: float = 0.21,
        identificador_origen: str | None = None,
        apply_individual_override: bool = False,
        tipo_cobranza: str | None = None,
    ) -> tuple[list[dict], dict[int, float]]:
        """Simula una imputación individual (estándar o anticipada) sin modificar la BD."""
        df_pending = self._get_pending_installments(identificador, id_val)
        if df_pending.empty:
            return [], {}

        pending_saldo_map = {
            int(cid): float(row["total"])
            for cid, row in df_pending.iterrows()
        }

        if early:
            df_cobr, sobrante, df_adj_base = self._allocate_early_dataframe(
                df_pending=df_pending,
                amount=amount,
                vto_date=vto_date_dt,
                tasa_iva=tasa_iva,
            )
        else:
            df_cobr, sobrante = self._allocate_standard_dataframe(
                df_pending=df_pending,
                amount=amount,
                vto_date=vto_date_dt,
                tasa_iva=tasa_iva,
            )
            df_adj_base = df_pending

        penalty_item = None
        if sobrante > 0 and not df_cobr.empty:
            credito_origen_id = int(df_cobr.iloc[-1]["credito_id"])
            p_info = self._calculate_penalty_breakdown(
                credito_origen_id=credito_origen_id,
                sobrante=sobrante,
                tasa_iva=tasa_iva,
            )
            penalty_item = {
                "cuota_id": None,
                "credito_id": None,
                "credito_origen_id": p_info["credito_origen_id"],
                "id_externo": p_info["id_externo"],
                "cliente_cuil": p_info["cliente_cuil"],
                "cliente_nombre": p_info["cliente_nombre"],
                "identificador_origen": identificador_origen,
                "nro_cuota": 1,
                "fecha_vencimiento": payment_date_dt,
                "capital": p_info["capital"],
                "interes": p_info["interes"],
                "iva": p_info["iva"],
                "total": p_info["total"],
                "tipo_cobranza": TipoCobranzaEnum.PENALTY.value,
                "es_penalty_nuevo": True,
                "es_ajuste_redondeo": False,
            }

        len_before_adj = len(df_cobr)
        df_cobr = self._process_rounding_adjustment(df_adj_base, df_cobr)
        len_after_adj = len(df_cobr)
        adj_flags = [idx >= len_before_adj for idx in range(len_after_adj)]

        if apply_individual_override:
            df_cobr = self.resolve_individual_tipo_cobranza(
                df_cobr=df_cobr,
                payment_date=payment_date_dt,
                anticipada=early,
                tipo_cobranza=tipo_cobranza,
            )

        items: list[dict] = []
        for idx_pos in range(len(df_cobr)):
            row = df_cobr.iloc[idx_pos]
            cuota_idx = df_cobr.index[idx_pos]
            items.append(
                {
                    "cuota_id": int(cuota_idx),
                    "credito_id": int(row["credito_id"]),
                    "nro_cuota": int(row["nro_cuota"]),
                    "fecha_vencimiento": row["fecha_vencimiento"],
                    "capital": float(row["capital"]),
                    "interes": float(row["interes"]),
                    "iva": float(row["iva"]),
                    "total": float(row["total"]),
                    "tipo_cobranza": row["tipo_cobranza"],
                    "identificador_origen": identificador_origen,
                    "es_penalty_nuevo": False,
                    "es_ajuste_redondeo": adj_flags[idx_pos],
                }
            )

        if penalty_item is not None:
            items.append(penalty_item)

        return items, pending_saldo_map

    def preview_individual_payment(
        self,
        identificador: str,
        id_val: int | str,
        amount: float,
        payment_date: datetime | str | None = None,
        vto_date: datetime | str | None = None,
        anticipada: bool = False,
        tipo_cobranza: str | None = None,
        tasa_iva: float = 0.21,
    ) -> dict:
        """Simula una cobranza individual en modo estrictamente read-only."""
        if amount is None or float(amount) <= 0:
            raise ValueError("El monto a cobrar debe ser mayor a 0.")

        payment_date_dt = normalize_date(payment_date)
        vto_date_dt = normalize_date(vto_date) if vto_date is not None else payment_date_dt

        items, pending_saldo_map = self._simulate_single_allocation(
            identificador=identificador,
            id_val=id_val,
            amount=float(amount),
            payment_date_dt=payment_date_dt,
            vto_date_dt=vto_date_dt,
            early=anticipada,
            tasa_iva=tasa_iva,
            identificador_origen=str(id_val),
            apply_individual_override=True,
            tipo_cobranza=tipo_cobranza,
        )

        if not items:
            raise ValueError(
                "No se encontraron cuotas pendientes para el identificador proporcionado o la cobranza resultó vacía."
            )

        filas, resumen, advertencias = self._build_preview_rows_and_summary(
            simulated_items=items,
            pending_saldo_map=pending_saldo_map,
            payment_date=payment_date_dt,
            monto_ingresado=float(amount),
        )

        return {
            "modalidad": "INDIVIDUAL",
            "puede_confirmar": True,
            "parametros": {
                "identificador": identificador,
                "id_val": str(id_val),
                "filename": None,
                "id_column": None,
                "amount_column": None,
                "monto_ingresado": self._clean_amount(amount),
                "fecha_pago": self._format_date_iso(payment_date_dt),
                "fecha_corte": self._format_date_iso(vto_date_dt),
                "anticipada": bool(anticipada),
                "tipo_cobranza": (
                    "CANCELACION ANTICIPADA"
                    if anticipada
                    else (tipo_cobranza or "COMUN").upper()
                ),
            },
            "resumen": resumen,
            "recurso_info": None,
            "filas": filas,
            "errores": [],
            "advertencias": advertencias,
        }

    def preview_massive_collection(
        self,
        identificador: str,
        id_column: str = "A",
        amount_column: str = "B",
        payment_date: str | datetime | None = None,
        vto_date: str | datetime | None = None,
        path: str | Path | None = None,
        early: bool = False,
        file_bytes: bytes | None = None,
        filename: str | None = None,
    ) -> dict:
        """Simula una cobranza masiva desde Excel en modo estrictamente read-only."""
        if payment_date is None:
            payment_date = datetime.today()
        if vto_date is None:
            vto_date = datetime.today()

        payment_date_dt = normalize_date(payment_date)
        vto_date_dt = normalize_date(vto_date)

        if file_bytes is not None:
            data_source = io.BytesIO(file_bytes)
        elif path is not None:
            data_source = path
        else:
            raise ValueError("Debe proporcionar un archivo Excel para previsualizar.")

        df_excel, ident = self._parse_massive_excel(
            data_source=data_source,
            identificador=identificador,
            id_column=id_column,
            amount_column=amount_column,
        )
        if df_excel.empty:
            raise ValueError("El archivo Excel no contiene filas válidas para procesar.")

        all_items: list[dict] = []
        pending_saldo_map: dict[int, float] = {}
        errores: list[dict] = []

        for _, row in df_excel.iterrows():
            id_val_row = row[ident]
            monto_row = float(row["monto"])
            try:
                items, saldo_map = self._simulate_single_allocation(
                    identificador=identificador,
                    id_val=id_val_row,
                    amount=monto_row,
                    payment_date_dt=payment_date_dt,
                    vto_date_dt=vto_date_dt,
                    early=early,
                    tasa_iva=0.21,
                    identificador_origen=str(id_val_row),
                    apply_individual_override=False,
                    tipo_cobranza=None,
                )
                if items:
                    all_items.extend(items)
                    pending_saldo_map.update(saldo_map)
                else:
                    last_credit = self._get_last_canceled_credit(identificador, id_val_row)
                    if last_credit:
                        p_info = self._calculate_penalty_breakdown(
                            credito_origen_id=last_credit.id,
                            sobrante=monto_row,
                            tasa_iva=0.21,
                        )
                        all_items.append(
                            {
                                "cuota_id": None,
                                "credito_id": None,
                                "credito_origen_id": p_info["credito_origen_id"],
                                "id_externo": p_info["id_externo"],
                                "cliente_cuil": p_info["cliente_cuil"],
                                "cliente_nombre": p_info["cliente_nombre"],
                                "identificador_origen": str(id_val_row),
                                "nro_cuota": 1,
                                "fecha_vencimiento": vto_date_dt,
                                "capital": p_info["capital"],
                                "interes": p_info["interes"],
                                "iva": p_info["iva"],
                                "total": p_info["total"],
                                "tipo_cobranza": TipoCobranzaEnum.PENALTY.value,
                                "es_penalty_nuevo": True,
                                "es_ajuste_redondeo": False,
                            }
                        )
                    else:
                        errores.append(
                            {
                                "identificador_val": str(id_val_row),
                                "monto": self._clean_amount(monto_row),
                                "motivo": "No se encontraron cuotas pendientes ni crédito cancelado previo para imputar punitorio.",
                            }
                        )
            except Exception as exc:
                errores.append(
                    {
                        "identificador_val": str(id_val_row),
                        "monto": self._clean_amount(monto_row),
                        "motivo": str(exc),
                    }
                )

        monto_ingresado = self._clean_amount(float(df_excel["monto"].sum()))
        filas, resumen, advertencias = self._build_preview_rows_and_summary(
            simulated_items=all_items,
            pending_saldo_map=pending_saldo_map,
            payment_date=payment_date_dt,
            monto_ingresado=monto_ingresado,
        )

        if errores:
            advertencias.insert(
                0,
                f"Se detectaron {len(errores)} fila(s) con errores. La confirmación está bloqueada hasta corregir el archivo.",
            )

        resolved_filename = filename or (Path(path).name if path else None)

        return {
            "modalidad": "MASIVA",
            "puede_confirmar": len(errores) == 0 and len(filas) > 0,
            "parametros": {
                "identificador": identificador,
                "id_val": None,
                "filename": resolved_filename,
                "id_column": id_column.upper(),
                "amount_column": amount_column.upper(),
                "monto_ingresado": monto_ingresado,
                "fecha_pago": self._format_date_iso(payment_date_dt),
                "fecha_corte": self._format_date_iso(vto_date_dt),
                "anticipada": bool(early),
                "tipo_cobranza": "CANCELACION ANTICIPADA" if early else "COMUN",
            },
            "resumen": resumen,
            "recurso_info": None,
            "filas": filas,
            "errores": errores,
            "advertencias": advertencias,
        }

    def preview_resource(
        self,
        identificador: str,
        id_val: int | str,
        amount: float,
        payment_date: str | datetime | None = None,
    ) -> dict:
        """Simula una cobranza con recurso y su impacto sobre anticipos en modo read-only."""
        from src.database.models.creditos.carteras import EstadoCartera

        if amount is None or float(amount) <= 0:
            raise ValueError("El monto a cobrar debe ser mayor a 0.")

        payment_date_dt = normalize_date(payment_date)
        id_tipo = identificador.upper()
        if id_tipo not in ("PROVEEDOR_CUIT", "CARTERA_ID"):
            raise ValueError(
                f"⚠️ '{identificador}' no es un identificador válido para cobranzas con recurso."
            )

        socio_id: int | None = None
        socio_razon_social: str | None = None
        socio_cuit: str | None = None
        cartera_nombre: str | None = None

        if id_tipo == "PROVEEDOR_CUIT":
            id_val_norm = self._normalize_id_val(id_val, as_int=False)
            socio = (
                self.db.query(SocioComercial)
                .filter(SocioComercial.cuit == id_val_norm)
                .first()
            )
            if not socio:
                raise ValueError(
                    f"No se encontró un Socio Comercial con CUIT {id_val_norm}."
                )

            carteras_pendientes = (
                self.db.query(Cartera)
                .join(SocioComercial)
                .filter(
                    SocioComercial.cuit == id_val_norm,
                    Cartera.recurso == True,
                    Cartera.estado == EstadoCartera.PENDIENTE,
                )
                .all()
            )
            if carteras_pendientes:
                ids = [c.id for c in carteras_pendientes]
                raise ValueError(
                    f"⚠️ El socio posee carteras con recurso PENDIENTES de confirmación (IDs: {ids}). Debe confirmarlas antes de procesar la cobranza."
                )

            cartera_recurso = (
                self.db.query(Cartera.socio_id)
                .join(SocioComercial, SocioComercial.id == Cartera.socio_id)
                .filter(SocioComercial.cuit == id_val_norm, Cartera.recurso == True)
                .first()
            )
            socio_id = cartera_recurso[0] if cartera_recurso else socio.id
            socio_razon_social = socio.razon_social
            socio_cuit = socio.cuit
        else:
            id_val_norm = self._normalize_id_val(id_val, as_int=True)
            cartera = (
                self.db.query(Cartera)
                .options(joinedload(Cartera.socio))
                .filter(Cartera.id == id_val_norm)
                .first()
            )
            if not cartera:
                raise ValueError(f"No se encontró la cartera con ID {id_val_norm}.")
            if cartera.estado == EstadoCartera.PENDIENTE:
                raise ValueError(
                    f"⚠️ La cartera {cartera.id} se encuentra PENDIENTE. Debe confirmarla antes de procesar la cobranza."
                )
            if not cartera.recurso:
                raise ValueError(
                    f"La cartera {cartera.id} ({cartera.nombre}) no es una cartera con recurso."
                )
            socio_id = cartera.socio_id
            cartera_nombre = cartera.nombre
            if cartera.socio:
                socio_razon_social = cartera.socio.razon_social
                socio_cuit = cartera.socio.cuit

        monto_anticipos = 0.0
        if socio_id is not None:
            anticipos_sum = (
                self.db.query(func.sum(AnticiposSinAplicar.monto))
                .filter(AnticiposSinAplicar.socio_id == socio_id)
                .scalar()
            )
            monto_anticipos = self._clean_amount(anticipos_sum or 0.0)

        monto_disponible = self._clean_amount(float(amount) + monto_anticipos)

        df_raw = self._fetch_installments_by_identifier(identificador, id_val_norm, True)
        if df_raw.empty:
            df_pending = self._generate_empty_collections()
        else:
            df_pending = self._calculate_pending_balances(df_raw)

        pending_saldo_map: dict[int, float] = {}
        simulated_items: list[dict] = []
        vencimientos_cubiertos: list[dict] = []
        proximo_vencimiento_no_cubierto: dict | None = None

        if df_pending.empty:
            total_aplicado = 0.0
            sobrante = self._clean_amount(amount)
            anticipos_actualizado = self._clean_amount(monto_anticipos + sobrante)
        else:
            pending_saldo_map = {
                int(cid): float(row["total"])
                for cid, row in df_pending.iterrows()
            }
            df_vto = (
                df_pending.groupby("fecha_vencimiento")[["capital", "interes", "iva", "total"]]
                .sum()
                .sort_index()
            )
            counts_vto = df_pending.groupby("fecha_vencimiento").size()
            df_vto["total_acum"] = df_vto["total"].cumsum().round(2)

            df_vto_cubiertos = df_vto[df_vto["total_acum"] <= monto_disponible]
            df_vto_pendientes = df_vto[df_vto["total_acum"] > monto_disponible]

            total_aplicado = (
                self._clean_amount(df_vto_cubiertos["total"].sum())
                if not df_vto_cubiertos.empty
                else 0.0
            )
            sobrante = self._clean_amount(monto_disponible - total_aplicado - monto_anticipos)
            anticipos_actualizado = self._clean_amount(monto_anticipos + sobrante)

            for fecha_vto, row_vto in df_vto_cubiertos.iterrows():
                vencimientos_cubiertos.append(
                    {
                        "fecha_vencimiento": self._format_date_iso(fecha_vto),
                        "cantidad_cuotas": int(counts_vto.loc[fecha_vto]),
                        "capital": self._clean_amount(row_vto["capital"]),
                        "interes": self._clean_amount(row_vto["interes"]),
                        "iva": self._clean_amount(row_vto["iva"]),
                        "total": self._clean_amount(row_vto["total"]),
                    }
                )

            if not df_vto_pendientes.empty:
                prox_fecha = df_vto_pendientes.index[0]
                prox_total = self._clean_amount(df_vto_pendientes.iloc[0]["total"])
                faltante = self._clean_amount(max(0.0, prox_total - anticipos_actualizado))
                proximo_vencimiento_no_cubierto = {
                    "fecha_vencimiento": self._format_date_iso(prox_fecha),
                    "total_requerido": prox_total,
                    "faltante": faltante,
                }

            df_cobr = df_pending.loc[
                df_pending["fecha_vencimiento"].isin(df_vto_cubiertos.index)
            ].copy()
            for idx_pos in range(len(df_cobr)):
                row = df_cobr.iloc[idx_pos]
                cuota_idx = df_cobr.index[idx_pos]
                simulated_items.append(
                    {
                        "cuota_id": int(cuota_idx),
                        "credito_id": int(row["credito_id"]),
                        "nro_cuota": int(row["nro_cuota"]),
                        "fecha_vencimiento": row["fecha_vencimiento"],
                        "capital": float(row["capital"]),
                        "interes": float(row["interes"]),
                        "iva": float(row["iva"]),
                        "total": float(row["total"]),
                        "tipo_cobranza": TipoCobranzaEnum.RECURSO.value,
                        "identificador_origen": str(id_val_norm),
                        "es_penalty_nuevo": False,
                        "es_ajuste_redondeo": False,
                    }
                )

        filas, resumen, advertencias = self._build_preview_rows_and_summary(
            simulated_items=simulated_items,
            pending_saldo_map=pending_saldo_map,
            payment_date=payment_date_dt,
            monto_ingresado=float(amount),
        )

        if not filas:
            advertencias.append(
                f"No se cubrirán cuotas en esta operación; se enviarán ${self._clean_amount(sobrante):,.2f} a anticipos del socio (acumulado resultante: ${anticipos_actualizado:,.2f})."
            )
        elif sobrante > 0:
            advertencias.append(
                f"Sobrarán ${sobrante:,.2f} que se acreditarán a anticipos del socio (acumulado resultante: ${anticipos_actualizado:,.2f})."
            )
        elif sobrante < 0:
            advertencias.append(
                f"Se utilizarán ${abs(sobrante):,.2f} de anticipos previos del socio (saldo remanente: ${anticipos_actualizado:,.2f})."
            )

        recurso_info = {
            "socio_id": socio_id,
            "socio_razon_social": socio_razon_social,
            "socio_cuit": socio_cuit,
            "cartera_nombre": cartera_nombre,
            "anticipos_previos": monto_anticipos,
            "monto_ingresado": self._clean_amount(amount),
            "monto_disponible": monto_disponible,
            "total_aplicado_cuotas": total_aplicado,
            "sobrante": sobrante,
            "anticipos_actualizado": anticipos_actualizado,
            "vencimientos_cubiertos": vencimientos_cubiertos,
            "proximo_vencimiento_no_cubierto": proximo_vencimiento_no_cubierto,
        }

        return {
            "modalidad": "RECURSO",
            "puede_confirmar": True,
            "parametros": {
                "identificador": identificador,
                "id_val": str(id_val_norm),
                "filename": None,
                "id_column": None,
                "amount_column": None,
                "monto_ingresado": self._clean_amount(amount),
                "fecha_pago": self._format_date_iso(payment_date_dt),
                "fecha_corte": None,
                "anticipada": False,
                "tipo_cobranza": TipoCobranzaEnum.RECURSO.value,
            },
            "resumen": resumen,
            "recurso_info": recurso_info,
            "filas": filas,
            "errores": [],
            "advertencias": advertencias,
        }

    def process_massive_collection(
        self,
        identificador: str,
        id_column: str = "A",
        amount_column: str = "B",
        payment_date: str | datetime | None = None,
        vto_date: str | datetime | None = None,
        path: str | Path | None = None,
        early: bool = False,
        file_bytes: bytes | None = None,
        filename: str | None = None,
    ) -> pd.DataFrame:

        if payment_date is None:
            payment_date = datetime.today()
        if vto_date is None:
            vto_date = datetime.today()

        if file_bytes is not None:
            data_source = io.BytesIO(file_bytes)
        elif path is not None:
            data_source = path
        else:
            data_source = select_file()

        df, ident = self._parse_massive_excel(
            data_source=data_source,
            identificador=identificador,
            id_column=id_column,
            amount_column=amount_column,
        )

        lista_cobranzas = []
        problems = []
        if early:
            process = self.process_early_cancellation
        else:
            process = self.process_standard_payment

        try:
            proceso_masivo = Proceso(
                tipo=TipoProcesoEnum.MASIVO_CSV.value,
                estado=EstadoProcesoEnum.PROCESANDO.value,
                descripcion=filename or "Proceso Masivo"
            )
            self.db.add(proceso_masivo)
            self.db.flush()
            p_id = proceso_masivo.id

            for i, row in df.iterrows():
                new_cobr = process(
                    identificador,
                    row[ident],
                    row["monto"],
                    payment_date,
                    vto_date,
                    proceso_id=p_id,
                    commit=False,
                )
                if not new_cobr.empty:
                    lista_cobranzas.append(new_cobr)
                else:
                    last_credit = self._get_last_canceled_credit(identificador, row[ident])
                    if last_credit:
                        penalty_tasa_iva = 0.21
                        if last_credit.cartera and not last_credit.cartera.iva:
                            penalty_tasa_iva = 0.0
                        pm = PenaltyManager(self.db)
                        penalty_credito, penalty_cuota = pm.generate_penalty_credit(
                            credito_origen_id=last_credit.id,
                            monto_punitorio=row["monto"],
                            fecha_emision=payment_date,
                            fecha_vencimiento=vto_date,
                            tasa_iva=penalty_tasa_iva,
                            commit=False
                        )
                        df_penalty = pd.DataFrame(
                            {
                                "credito_id": [penalty_credito.id],
                                "nro_cuota": [penalty_cuota.nro_cuota],
                                "fecha_vencimiento": [pd.Timestamp(penalty_cuota.fecha_vencimiento)],
                                "capital": [penalty_cuota.capital],
                                "interes": [penalty_cuota.interes],
                                "iva": [penalty_cuota.iva],
                                "tipo_cobranza": [TipoCobranzaEnum.PENALTY.value],
                                "total": [round(penalty_cuota.capital + penalty_cuota.interes + penalty_cuota.iva, 2)],
                            },
                            index=[penalty_cuota.id]
                        )
                        new_cobr_penalty = self._persist_collections(
                            df_penalty, 
                            payment_date, 
                            proceso_id=p_id, 
                            commit=False,
                            descripcion=f"{identificador}: {row[ident]}"
                        )
                        lista_cobranzas.append(new_cobr_penalty)
                    else:
                        problems.append(row[ident])

            if problems:
                self.db.rollback()
                df_prob = df.loc[df[ident].isin(problems)]
                raise ValueError(
                    f"Se encontraron problemas al procesar las siguientes filas: {problems}. Se aplicó un rollback total."
                )

            proceso_masivo.estado = EstadoProcesoEnum.COMPLETADO.value
            self.db.commit()
        except Exception as e:
            self.db.rollback()
            raise e

        df_cobr = pd.concat(lista_cobranzas) if lista_cobranzas else pd.DataFrame()
        df_cobr.attrs["proceso_id"] = p_id
        return df_cobr
