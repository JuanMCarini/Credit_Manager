"""
Module: origination.py
Description: Object-oriented loan origination pipeline.
"""

from datetime import date

from sqlalchemy.orm import Session

from src.database.connection import SessionLocal
from src.database.models import (
    Cliente,
    Credito,
    EstadoCredito,
    SocioComercial,
    TasaYComision,
    TipoCredito,
    Transferencia,
)
from src.logic.creditos.amortization import AmortizationEngine


class LoanOriginator:
    """
    =============================================================================
    Class: LoanOriginator
    Description: Orchestrates the formal origination of new credits. Handles both
                 existing clients and simultaneous onboarding of new customers.
                 Ensures atomic transactions and automatic schedule generation.
    =============================================================================
    """

    def __init__(self, db_session: Session | None = None):
        self.db = db_session or SessionLocal()
        self._own_session = db_session is None
        self.client: Cliente | None = None
        self.partner: SocioComercial | None = None
        self.credit: Credito | None = None

    def close(self) -> None:
        if hasattr(self, "_own_session") and self._own_session and hasattr(self, "db") and self.db:
            self.db.close()

    def __del__(self):
        self.close()

    def _validate_client(self, client_cuil: str) -> None:
        """
        =============================================================================
        Method: _validate_client
        Description: Ensures the client exists before processing a standard loan.
        =============================================================================
        """
        self.client = self.db.query(Cliente).filter_by(cuil=client_cuil).first()
        if not self.client:
            raise ValueError(
                f"Client with CUIL {client_cuil} not found. Register the client first."
            )

    def _get_partner_cutoff_day(self, partner_id: int | None) -> int:
        """
        =============================================================================
        Method: _get_partner_cutoff_day
        Description: Retrieves the partner's cutoff day for grace period calculation.
        =============================================================================
        """
        if partner_id:
            self.partner = self.db.get(SocioComercial, partner_id)
            if self.partner:
                return self.partner.dia_corte
        return 28

    def _resolve_gracia(self, comision_id: int | None, gracia: int | None = None) -> int:
        resolved_gracia = gracia
        if resolved_gracia is None and comision_id is not None:
            tasa_obj = self.db.get(TasaYComision, comision_id)
            if tasa_obj is not None and getattr(tasa_obj, "gracia", None) is not None:
                resolved_gracia = int(tasa_obj.gracia)
        if resolved_gracia is None:
            resolved_gracia = 2
        return resolved_gracia

    def generate_schedule_for_existing_credit(self, credito: Credito, commit: bool = False) -> list:
        """
        Generates and persists installments for an already-created pre-approval credit
        (for example when an external credit transitions to APROBADO).
        """
        if getattr(credito, "cuotas", None):
            return list(credito.cuotas)

        cutoff_day = self._get_partner_cutoff_day(credito.socio_originador_id)
        resolved_gracia = self._resolve_gracia(credito.comision_id)
        issuance_date = credito.fecha_emision or date.today()
        due_day = credito.dia_vencimiento or 28
        credit_type = credito.tipo_credito
        credit_type_val = credit_type.value if hasattr(credit_type, "value") else str(credit_type)

        if credit_type_val != TipoCredito.FRANCES.value:
            raise ValueError(f"The credit type {credit_type_val} is not configured yet.")

        installments = AmortizationEngine.generate_french_schedule(
            credito_id=credito.id,
            capital=float(credito.capital),
            tna_c_iva=float(credito.tna_c_iva),
            plazo=int(credito.plazo),
            fecha_emision=issuance_date,
            dia_vencimiento=due_day,
            gracia=resolved_gracia,
            dia_corte=cutoff_day,
        )
        self.db.add_all(installments)
        if commit:
            self.db.commit()
        else:
            self.db.flush()
        return installments

    def _generate_credit_and_schedule(
        self,
        capital: float,
        tna_c_iva: float,
        term: int,
        partner_id: int | None,
        issuance_date: date,
        due_day: int,
        cutoff_day: int,
        type: TipoCredito,
        comercializador_id: int | None = None,
        comision_id: int | None = None,
        id_externo: str | None = None,
        strict_policy: bool = True,
        gracia: int | None = None,
        initial_estado: EstadoCredito = EstadoCredito.APROBADO,
        generate_schedule: bool = True,
        creado_por_usuario_id: int | None = None,
    ) -> list:
        """
        =============================================================================
        Method: _generate_credit_and_schedule
        Description: Internal helper to instantiate the credit and its installments.
        Returns a list of observations if strict_policy=False.
        =============================================================================
        """
        self.credit = Credito(
            cliente_cuil=self.client.cuil,
            socio_originador_id=partner_id,
            comercializador_id=comercializador_id,
            comision_id=comision_id,
            creado_por_usuario_id=creado_por_usuario_id,
            capital=capital,
            tna_c_iva=tna_c_iva,
            plazo=term,
            fecha_emision=issuance_date,
            estado=initial_estado,
            dia_vencimiento=due_day,
            tipo_credito=type,
            id_externo=id_externo,
        )

        self.db.add(self.credit)
        self.db.flush()  # Generate Credit ID for installments

        if generate_schedule:
            resolved_gracia = self._resolve_gracia(comision_id, gracia=gracia)

            if type == TipoCredito.FRANCES:
                installments = AmortizationEngine.generate_french_schedule(
                    credito_id=self.credit.id,
                    capital=capital,
                    tna_c_iva=tna_c_iva,
                    plazo=term,
                    fecha_emision=issuance_date,
                    dia_vencimiento=due_day,
                    gracia=resolved_gracia,
                    dia_corte=cutoff_day,
                )
            else:
                raise ValueError(
                    f"The credit type {type.value} is not configured yet."
                )

            self.db.add_all(installments)

        observaciones = []
        if strict_policy:
            self.credit.validar_politicas(self.db)
        else:
            try:
                self.credit.validar_politicas(self.db)
            except ValueError as e:
                observaciones.append(f"Política: {e}")
                
            try:
                from src.logic.uif.riesgo_cliente import calculo
                df_riesgo, riesgo_final, adv = calculo(
                    cuil=self.client.cuil, save=True, update_at=issuance_date, db=self.db
                )
                if riesgo_final.value == "Alto":
                    observaciones.append("Riesgo UIF ALTO")
            except Exception as e:
                observaciones.append(f"Error UIF: {str(e)}")

            try:
                from src.services.repet import screen_person
                full_name = f"{self.client.nombre} {self.client.apellido}"
                repet_result = screen_person(self.db, full_name=full_name, cuil_cliente=self.client.cuil, user_id=None, commit=False)
                if repet_result.get("status") == "ALERT":
                    self.client.repet = True
                    observaciones.append("Alerta RePET")
            except Exception as e:
                observaciones.append(f"Error RePET: {str(e)}")

        return observaciones

    def originate(
        self,
        client_cuil: str,
        capital: float,
        tna_c_iva: float,
        term: int,
        partner_id: int | None = None,
        issuance_date: date | None = None,
        due_day: int = 28,
        type: TipoCredito = TipoCredito.FRANCES,
        comercializador_id: int | None = None,
        comision_id: int | None = None,
        id_externo: str | None = None,
        transferencias_data: list = None,
        commit: bool = True,
        strict_policy: bool = True,
        gracia: int | None = None,
        initial_estado: EstadoCredito = EstadoCredito.APROBADO,
        generate_schedule: bool = True,
        creado_por_usuario_id: int | None = None,
    ) -> tuple[Credito, list] | Credito:
        """
        =============================================================================
        Method: originate
        Description: Originates a loan for an already existing client.
        =============================================================================
        """
        if issuance_date is None:
            issuance_date = date.today()

        try:
            self._validate_client(client_cuil)
            cutoff_day = self._get_partner_cutoff_day(partner_id)
            observaciones = self._generate_credit_and_schedule(
                capital,
                tna_c_iva,
                term,
                partner_id,
                issuance_date,
                due_day,
                cutoff_day,
                type,
                comercializador_id,
                comision_id,
                id_externo,
                strict_policy,
                gracia=gracia,
                initial_estado=initial_estado,
                generate_schedule=generate_schedule,
                creado_por_usuario_id=creado_por_usuario_id,
            )


            if getattr(self.credit, 'comision', None) and getattr(self.credit.comision, 'porcentaje_sellado', 0):
                porcentaje = float(self.credit.comision.porcentaje_sellado)
                if porcentaje > 0:
                    monto_sellado = float(self.credit.capital) * porcentaje
                    t_sellado = Transferencia(
                        credito_id=self.credit.id,
                        cbu="0000000000000000000000",
                        monto=monto_sellado,
                        cuit="",
                        razon_social="Sellado"
                    )
                    self.db.add(t_sellado)

            if transferencias_data:
                for t_data in transferencias_data:
                    # Depending on if it's Pydantic model or dict
                    t_dict = t_data.dict() if hasattr(t_data, 'dict') else t_data
                    transferencia = Transferencia(
                        credito_id=self.credit.id,
                        cbu=t_dict['cbu'],
                        monto=t_dict['monto'],
                        cuit=t_dict['cuit'],
                        razon_social=t_dict['razon_social']
                    )
                    self.db.add(transferencia)

            if commit:
                self.db.commit()
            else:
                self.db.flush()
                
            if not strict_policy:
                return self.credit, observaciones
            return self.credit

        except Exception as e:
            if commit:
                self.db.rollback()
            raise RuntimeError(f"Failed to originate credit: {e}")

    def originate_with_new_client(
        self,
        client_data: dict,
        capital: float,
        tna_c_iva: float,
        term: int,
        partner_id: int | None = None,
        issuance_date: date | None = None,
        due_day: int = 28,
        type: TipoCredito = TipoCredito.FRANCES,
        comision_id: int | None = None,
        id_externo: str | None = None,
        transferencias_data: list = None,
        commit: bool = True,
        strict_policy: bool = True,
        gracia: int | None = None,
    ) -> tuple[Credito, list] | Credito:
        """
        =============================================================================
        Method: originate_with_new_client
        Description: Registers a new client and immediately originates a loan for them
                     within the same atomic database transaction.
        =============================================================================
        """
        if issuance_date is None:
            issuance_date = date.today()

        try:
            cuil = client_data.get("cuil")
            if not cuil:
                raise ValueError("Client data must include a valid 'cuil'.")

            # Validate if client already exists to prevent UniqueConstraint violations
            existing_client = self.db.query(Cliente).filter_by(cuil=cuil).first()
            if existing_client:
                self.client = existing_client
            else:
                self.client = Cliente(**client_data)
                self.db.add(self.client)
                self.db.flush()  # Persist client to generate relationships

            cutoff_day = self._get_partner_cutoff_day(partner_id)
            observaciones = self._generate_credit_and_schedule(
                capital,
                tna_c_iva,
                term,
                partner_id,
                issuance_date,
                due_day,
                cutoff_day,
                type,
                None,
                comision_id,
                id_externo,
                strict_policy,
                gracia=gracia,
            )


            if getattr(self.credit, 'comision', None) and getattr(self.credit.comision, 'porcentaje_sellado', 0):
                porcentaje = float(self.credit.comision.porcentaje_sellado)
                if porcentaje > 0:
                    monto_sellado = float(self.credit.capital) * porcentaje
                    t_sellado = Transferencia(
                        credito_id=self.credit.id,
                        cbu="0000000000000000000000",
                        monto=monto_sellado,
                        cuit="",
                        razon_social="Sellado"
                    )
                    self.db.add(t_sellado)

            if transferencias_data:
                for t_data in transferencias_data:
                    t_dict = t_data.dict() if hasattr(t_data, 'dict') else t_data
                    transferencia = Transferencia(
                        credito_id=self.credit.id,
                        cbu=t_dict['cbu'],
                        monto=t_dict['monto'],
                        cuit=t_dict['cuit'],
                        razon_social=t_dict['razon_social']
                    )
                    self.db.add(transferencia)

            if commit:
                self.db.commit()
            else:
                self.db.flush()
                
            if not strict_policy:
                return self.credit, observaciones
            return self.credit

        except Exception as e:
            if commit:
                self.db.rollback()
            raise RuntimeError(f"Failed to originate credit with new client: {e}")
