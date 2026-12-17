import enum
import logging
from datetime import date, datetime

from sqlalchemy import (
    Boolean,
    Column,
    Date,
    Enum,
    Numeric,
    ForeignKey,
    Integer,
    String,
    UniqueConstraint,
    DateTime,
    false,
    inspect,
    text,
)
from sqlalchemy.sql import func
from sqlalchemy.ext.hybrid import hybrid_property
from sqlalchemy.orm import relationship

from src.database import Base
from src.utils.dates import normalize_date


class OrigenCredito(str, enum.Enum):
    ORIGINADO = "ORIGINADO"
    COMPRADO = "COMPRADO"


class EstadoCredito(str, enum.Enum):
    CARGANDO = "CARGANDO"
    PENDIENTE_ANALISIS = "PENDIENTE_ANALISIS"
    OBSERVADO = "OBSERVADO"
    ANALIZADO = "ANALIZADO"
    FIRMADO = "FIRMADO"
    APROBADO = "APROBADO"
    RECHAZADO = "RECHAZADO"
    ACTIVO = "ACTIVO"
    CANCELADO = "CANCELADO"
    MOROSO = "MOROSO"
    JUDICIAL = "JUDICIAL"
    INCOBRABLE = "INCOBRABLE"


ESTADOS_TRAMITE_EXTERNO = (
    EstadoCredito.CARGANDO,
    EstadoCredito.PENDIENTE_ANALISIS,
    EstadoCredito.OBSERVADO,
    EstadoCredito.ANALIZADO,
)
ESTADOS_PRE_APROBACION = ESTADOS_TRAMITE_EXTERNO + (EstadoCredito.FIRMADO,)
ESTADOS_TRAMITE_EXTERNO_VALUES = {e.value for e in ESTADOS_TRAMITE_EXTERNO}
ESTADOS_PRE_APROBACION_VALUES = {e.value for e in ESTADOS_PRE_APROBACION}


class TipoCredito(str, enum.Enum):
    FRANCES = "SISTEMA FRANCES"
    ALEMAN = "SISTEMA ALEMAN"
    PENALTY = "PENALTY"

    @property
    def id(self) -> int:
        mapping = {
            "SISTEMA FRANCES": 1,
            "SISTEMA ALEMAN": 2,
            "PENALTY": 3,
        }
        return mapping[self.value]


class Credito(Base):
    """
    =============================================================================
    Model: Credito
    =============================================================================
    """

    __tablename__ = "creditos"

    __table_args__ = (
        UniqueConstraint(
            "id_externo",
            "socio_originador_id",
            name="uq_credito_id_externo_socio",
        ),
    )

    id = Column(Integer, primary_key=True, autoincrement=True)
    id_externo = Column(String(50), index=True, nullable=True)
    cliente_cuil = Column(String(11), ForeignKey("clientes.cuil"), nullable=False)

    socio_originador_id = Column(
        Integer, ForeignKey("socios_comerciales.id"), nullable=True
    )
    comercializador_id = Column(Integer, ForeignKey("comercializadores.id"), nullable=True)
    cartera_id = Column(Integer, ForeignKey("carteras.id"), nullable=True)
    comision_id = Column(Integer, ForeignKey("tasas_y_comisiones.id"), nullable=True)
    creado_por_usuario_id = Column(
        Integer, ForeignKey("usuarios.id", ondelete="SET NULL"), nullable=True, index=True
    )

    capital = Column(Numeric(15, 2), nullable=False)
    tna_c_iva = Column(Numeric(15, 6), nullable=False)
    plazo = Column(Integer, nullable=False)
    fecha_emision = Column(Date, nullable=False)

    estado = Column(Enum(EstadoCredito), default=EstadoCredito.APROBADO)
    tipo_credito = Column(Enum(TipoCredito), nullable=False, default=TipoCredito.FRANCES)
    dia_vencimiento = Column(Integer, default=28, nullable=False)

    @hybrid_property
    def origen(self):
        if self.cartera_id is not None:
            return OrigenCredito.COMPRADO
        return OrigenCredito.ORIGINADO

    # Relationships
    cliente = relationship("Cliente", back_populates="creditos")
    comercializador = relationship("Comercializador", back_populates="creditos")
    cuotas = relationship(
        "Cuota", back_populates="credito", cascade="all, delete-orphan", lazy="selectin"
    )
    socio_originador = relationship(
        "SocioComercial", back_populates="creditos_originados"
    )
    cartera = relationship("Cartera", back_populates="creditos_incluidos")
    comision = relationship("TasaYComision", back_populates="creditos")
    creado_por_usuario = relationship("Usuario", foreign_keys=[creado_por_usuario_id])
    transferencias = relationship("Transferencia", back_populates="credito", cascade="all, delete-orphan")
    documentos_legajo = relationship("DocumentoLegajo", back_populates="credito", cascade="all, delete-orphan")
    historial_estados = relationship(
        "HistorialEstadoCredito",
        back_populates="credito",
        cascade="all, delete-orphan",
        order_by="desc(HistorialEstadoCredito.fecha_cambio)",
    )

    def actualizar_estado(self) -> str:
        estados_manuales = {
            EstadoCredito.RECHAZADO.value,
            EstadoCredito.JUDICIAL.value,
            EstadoCredito.INCOBRABLE.value,
        } | ESTADOS_TRAMITE_EXTERNO_VALUES
        estado_actual = (
            self.estado.value
            if isinstance(self.estado, EstadoCredito)
            else str(self.estado)
        )

        if estado_actual in estados_manuales:
            mensaje_alerta = f"⚠️ Warning: Automatic update attempt skipped for Credito ID {self.id}. State blocked: {estado_actual}."
            print(mensaje_alerta)
            logging.warning(mensaje_alerta)
            return estado_actual

        if estado_actual == EstadoCredito.FIRMADO.value and not self.cuotas:
            mensaje_alerta = f"⚠️ Warning: Automatic update attempt skipped for Credito ID {self.id}. State FIRMADO without cuotas."
            print(mensaje_alerta)
            logging.warning(mensaje_alerta)
            return estado_actual

        cuotas_activas = [
            c
            for c in self.cuotas
            if (c.estado.value if isinstance(c.estado, EstadoCuota) else c.estado)
            not in (EstadoCuota.NO_COMPRADA.value, "NO_COMPRADA", EstadoCuota.ANULADA.value)
        ]

        if not cuotas_activas:
            self.estado = EstadoCredito.CANCELADO.value
            return self.estado

        estados_cuotas = [(c.estado.value if isinstance(c.estado, EstadoCuota) else c.estado) for c in cuotas_activas]

        if any(e == EstadoCuota.INCOBRABLE.value for e in estados_cuotas):
            self.estado = EstadoCredito.INCOBRABLE.value
        elif any(e == EstadoCuota.MOROSA.value for e in estados_cuotas):
            self.estado = EstadoCredito.MOROSO.value
        elif all(e == EstadoCuota.CANCELADA.value for e in estados_cuotas):
            self.estado = EstadoCredito.CANCELADO.value
        else:
            self.estado = EstadoCredito.ACTIVO.value

        return (
            self.estado.value if isinstance(self.estado, EstadoCredito) else self.estado
        )

    @property
    def carteras_de_venta(self) -> list:
        from src.database.models import TipoOperacionCartera
        ventas = set()
        for cuota in self.cuotas:
            for operacion in cuota.movimientos_cartera:
                if (
                    operacion.cartera
                    and operacion.cartera.tipo_operacion == TipoOperacionCartera.VENTA
                ):
                    ventas.add(operacion.cartera)
        return list(ventas)

    def validar_politicas(self, db_session) -> bool:
        """
        =============================================================================
        Method: validar_politicas
        Description: Verifica que el cliente cumpla con las condiciones de la 
                     política crediticia activa (del socio, o la general).
        Returns:
            bool: True si cumple todas las condiciones.
        Raises:
            ValueError: Si alguna condición no se cumple o faltan datos.
        =============================================================================
        """
        from src.database.models import PoliticaCrediticia, SexoEnum
        from datetime import date

        # 1. Obtener la política (específica del socio, o la general de fallback)
        politica = None
        if self.socio_originador_id:
            politica = db_session.query(PoliticaCrediticia).filter_by(socio_originador_id=self.socio_originador_id).order_by(PoliticaCrediticia.fecha.desc()).first()
        
        if not politica:
            politica = db_session.query(PoliticaCrediticia).filter_by(socio_originador_id=None).order_by(PoliticaCrediticia.fecha.desc()).first()

        if not politica:
            raise ValueError("No se encontraron políticas crediticias configuradas en el sistema.")

        # 2. Validar que el cliente tenga los datos necesarios
        cliente = self.cliente
        if not cliente:
            raise ValueError("El crédito debe tener un cliente asignado para validar las políticas.")
        if not cliente.fecha_nacimiento:
            raise ValueError("El cliente no tiene una fecha de nacimiento registrada.")

        # 3. Calcular edad y antigüedad
        hoy = date.today()
        edad = hoy.year - cliente.fecha_nacimiento.year - ((hoy.month, hoy.day) < (cliente.fecha_nacimiento.month, cliente.fecha_nacimiento.day))

        antiguedad_meses = 0
        if cliente.fecha_ingreso:
            antiguedad_meses = (hoy.year - cliente.fecha_ingreso.year) * 12 + hoy.month - cliente.fecha_ingreso.month
            if hoy.day < cliente.fecha_ingreso.day:
                antiguedad_meses -= 1

        # Determinar si es jubilado en base al tipo de empleador (es_pasivo = True)
        es_jubilado = False
        if cliente.empleador and cliente.empleador.es_pasivo:
            es_jubilado = True

        # 4. Validar Edad
        if es_jubilado:
            if edad > politica.edad_maxima_jubilado:
                raise ValueError(f"La edad del jubilado ({edad}) supera el máximo permitido ({politica.edad_maxima_jubilado}).")
        else:
            if cliente.sexo == SexoEnum.MASCULINO:
                if edad < politica.edad_minima_hombre or edad > politica.edad_maxima_hombre:
                    raise ValueError(f"La edad ({edad}) no está en el rango permitido para hombres ({politica.edad_minima_hombre}-{politica.edad_maxima_hombre}).")
            elif cliente.sexo == SexoEnum.FEMENINO:
                if edad < politica.edad_minima_mujer or edad > politica.edad_maxima_mujer:
                    raise ValueError(f"La edad ({edad}) no está en el rango permitido para mujeres ({politica.edad_minima_mujer}-{politica.edad_maxima_mujer}).")
            else:
                # Si el sexo es OTRO, aplicamos la regla más restrictiva de ambos
                min_edad = max(politica.edad_minima_hombre, politica.edad_minima_mujer)
                max_edad = min(politica.edad_maxima_hombre, politica.edad_maxima_mujer)
                if edad < min_edad or edad > max_edad:
                    raise ValueError(f"La edad ({edad}) no está en el rango permitido ({min_edad}-{max_edad}).")

        # 5. Validar Antigüedad
        if not es_jubilado:
            if not cliente.fecha_ingreso:
                if politica.antiguedad_empleado > 0:
                    raise ValueError("El cliente no tiene fecha de ingreso registrada y la política exige antigüedad.")
            else:
                if antiguedad_meses < politica.antiguedad_empleado:
                    raise ValueError(f"La antigüedad ({antiguedad_meses} meses) es menor al mínimo para empleados ({politica.antiguedad_empleado} meses).")

        return True

    def __repr__(self):
        return (
            f"<Credito(id={self.id}, cliente='{self.cliente_cuil}', "
            f"monto={self.capital}, origen={self.origen.value})>"
        )


class EstadoCuota(str, enum.Enum):
    NO_COMPRADA = "NO COMPRADA"
    PENDIENTE = "PENDIENTE"
    MOROSA = "MOROSA"
    CANCELADA = "CANCELADA"
    INCOBRABLE = "INCOBRABLE"
    ANULADA = "ANULADA"


class EstadoCuotaCedida(str, enum.Enum):
    NO_VENDIDA = "NO VENDIDA"
    NO_COMPRADA = "NO COMPRADA"
    PENDIENTE = "PENDIENTE"
    MOROSA = "MOROSA"
    CANCELADA = "CANCELADA"


class Cuota(Base):
    """
    =============================================================================
    Model: Cuota
    =============================================================================
    """

    __tablename__ = "cuotas"

    id = Column(Integer, primary_key=True, autoincrement=True)
    credito_id = Column(Integer, ForeignKey("creditos.id"), nullable=False)
    nro_cuota = Column(Integer, nullable=False)

    fecha_vencimiento = Column(Date, nullable=False)
    capital = Column(Numeric(15, 2), nullable=False)
    interes = Column(Numeric(15, 2), nullable=False)
    iva = Column(Numeric(15, 2), default=0.0)

    estado = Column(Enum(EstadoCuota), nullable=False, default=EstadoCuota.PENDIENTE)
    estado_cesion = Column(
        Enum(EstadoCuotaCedida, name="estadocuotacedida"),
        nullable=False,
        default=EstadoCuotaCedida.NO_VENDIDA,
    )

    # Relationships
    credito = relationship("Credito", back_populates="cuotas")
    movimientos_cartera = relationship("OperacionCartera", back_populates="cuota", lazy="selectin")
    cobranzas = relationship("Cobranza", back_populates="cuota")
    liquidaciones = relationship("LiquidacionCuotaCedida", back_populates="cuota")

    def actualizar_estado(self, fecha_evaluacion: str | datetime) -> str:
        from sqlalchemy.orm import object_session
        session = object_session(self)

        c_est_inicial = (
            self.estado.value
            if isinstance(self.estado, EstadoCuota)
            else (str(self.estado) if self.estado is not None else "")
        )
        cred_est = (
            self.credito.estado.value
            if self.credito and hasattr(self.credito.estado, "value")
            else (str(self.credito.estado) if self.credito and self.credito.estado is not None else None)
        )
        if c_est_inicial == EstadoCuota.ANULADA.value or cred_est == EstadoCredito.RECHAZADO.value:
            return c_est_inicial

        fecha_evaluacion = normalize_date(fecha_evaluacion)
        if self.estado in (EstadoCuota.NO_COMPRADA, EstadoCuota.NO_COMPRADA.value):
            return self.estado.value if isinstance(self.estado, EstadoCuota) else self.estado

        total_esperado = round(float(self.capital) + float(self.interes) + float(self.iva), 2)
        total_cobrado = round(sum(
            round(float(c.capital) + float(c.interes) + float(c.iva), 2) for c in self.cobranzas if not session or c not in session.deleted
        ), 2)

        if total_cobrado >= total_esperado:
            self.estado = EstadoCuota.CANCELADA.value
            return self.estado.value if isinstance(self.estado, EstadoCuota) else self.estado

        c_est = self.estado.value if isinstance(self.estado, EstadoCuota) else str(self.estado)
        cred_est = (self.credito.estado.value if hasattr(self.credito.estado, "value") else str(self.credito.estado)) if self.credito else None
        if c_est == EstadoCuota.INCOBRABLE.value or cred_est == "INCOBRABLE":
            self.estado = EstadoCuota.INCOBRABLE.value
            return self.estado.value if isinstance(self.estado, EstadoCuota) else self.estado

        if fecha_evaluacion > normalize_date(self.fecha_vencimiento):
            self.estado = EstadoCuota.MOROSA.value
        else:
            self.estado = EstadoCuota.PENDIENTE.value

        return self.estado.value if isinstance(self.estado, EstadoCuota) else self.estado

    def actualizar_estado_cedido(self, fecha_evaluacion: str | datetime) -> str:
        from sqlalchemy.orm import object_session
        session = object_session(self)
        
        fecha_evaluacion = normalize_date(fecha_evaluacion)
        if self.estado_cesion in [
            EstadoCuotaCedida.NO_COMPRADA,
            EstadoCuotaCedida.NO_VENDIDA,
            EstadoCuotaCedida.NO_COMPRADA.value,
            EstadoCuotaCedida.NO_VENDIDA.value,
        ]:
            return self.estado_cesion.value if isinstance(self.estado_cesion, EstadoCuotaCedida) else self.estado_cesion

        total_esperado = round(float(self.capital) + float(self.interes) + float(self.iva), 2)
        total_cobrado = round(sum(
            round(float(c.capital) + float(c.interes) + float(c.iva), 2) for c in self.liquidaciones if bool(c.cancelada) and (not session or c not in session.deleted)
        ), 2)

        if total_cobrado >= total_esperado:
            self.estado_cesion = EstadoCuotaCedida.CANCELADA.value
        elif fecha_evaluacion > normalize_date(self.fecha_vencimiento):
            self.estado_cesion = EstadoCuotaCedida.MOROSA.value
        else:
            self.estado_cesion = EstadoCuotaCedida.PENDIENTE.value

        return self.estado_cesion.value if isinstance(self.estado_cesion, EstadoCuotaCedida) else self.estado_cesion

    def __repr__(self):
        return f"<Cuota(credito_id={self.credito_id}, nro={self.nro_cuota}, estado={self.estado}, estado_cesion={self.estado_cesion})>"


class Transferencia(Base):
    __tablename__ = "transferencias"

    id = Column(Integer, primary_key=True, autoincrement=True)
    cbu = Column(String(22), nullable=False)
    monto = Column(Numeric(15, 2), nullable=False)
    cuit = Column(String(11), nullable=False)
    credito_id = Column(Integer, ForeignKey("creditos.id"), nullable=False)
    razon_social = Column(String(255), nullable=False)

    credito = relationship("Credito", back_populates="transferencias")

    def __repr__(self):
        return f"<Transferencia(cbu={self.cbu}, monto={self.monto}, cuit={self.cuit}, credito_id={self.credito_id}, razon_social={self.razon_social})>"


class DocumentoLegajo(Base):
    __tablename__ = "documentos_legajo"

    id = Column(Integer, primary_key=True, autoincrement=True)
    credito_id = Column(Integer, ForeignKey("creditos.id"), nullable=False)
    nombre_archivo = Column(String(255), nullable=False)
    ruta_archivo = Column(String(500), nullable=False)
    tipo_archivo = Column(String(50), nullable=False)
    fecha_subida = Column(DateTime, default=func.now(), nullable=False)
    transferencia_id = Column(Integer, ForeignKey("transferencias.id"), nullable=True)
    es_legajo_firmado = Column(
        Boolean, nullable=False, default=False, server_default=false()
    )
    orden = Column(Integer, nullable=True, default=None)

    credito = relationship("Credito", back_populates="documentos_legajo")
    transferencia = relationship("Transferencia", backref="documentos_legajo")

    def __repr__(self):
        return f"<DocumentoLegajo(id={self.id}, credito_id={self.credito_id}, nombre_archivo={self.nombre_archivo})>"


def ensure_creditos_schema(engine) -> None:
    """
    Asegura de forma idempotente:
    1. En PostgreSQL (AUTOCOMMIT), los valores de enum requeridos en `estadocuota`
       ('ANULADA') y `estadocredito` ('CARGANDO', 'PENDIENTE_ANALISIS', 'OBSERVADO',
       'ANALIZADO').
    2. Columnas e índices nuevos en `creditos` (`creado_por_usuario_id`) y
       `documentos_legajo` (`es_legajo_firmado`, `orden`).
    3. En una transacción separada, alinea las cuotas de créditos RECHAZADO elegibles
       (sin cobranzas, liquidaciones ni cesiones VENTA) a 'ANULADA'.
    """
    try:
        if engine.dialect.name == "postgresql":
            with engine.connect().execution_options(isolation_level="AUTOCOMMIT") as conn:
                has_enum = conn.execute(
                    text(
                        "SELECT 1 FROM pg_type "
                        "WHERE typname = 'estadocuota' AND pg_type_is_visible(oid)"
                    )
                ).scalar()
                if has_enum:
                    conn.execute(
                        text("ALTER TYPE estadocuota ADD VALUE IF NOT EXISTS 'ANULADA'")
                    )

                has_cred_enum = conn.execute(
                    text(
                        "SELECT 1 FROM pg_type "
                        "WHERE typname = 'estadocredito' AND pg_type_is_visible(oid)"
                    )
                ).scalar()
                if has_cred_enum:
                    for val in (
                        "CARGANDO",
                        "PENDIENTE_ANALISIS",
                        "OBSERVADO",
                        "ANALIZADO",
                    ):
                        conn.execute(
                            text(
                                f"ALTER TYPE estadocredito ADD VALUE IF NOT EXISTS '{val}'"
                            )
                        )
                if callable(getattr(conn, "in_transaction", None)) and conn.in_transaction():
                    conn.commit()

        inspector = inspect(engine)

        if inspector.has_table("creditos"):
            cred_cols = {col["name"] for col in inspector.get_columns("creditos")}
            with engine.begin() as conn:
                if "creado_por_usuario_id" not in cred_cols:
                    if engine.dialect.name == "postgresql" and inspector.has_table("usuarios"):
                        conn.execute(
                            text(
                                "ALTER TABLE creditos "
                                "ADD COLUMN creado_por_usuario_id INTEGER NULL "
                                "REFERENCES usuarios(id) ON DELETE SET NULL"
                            )
                        )
                    else:
                        conn.execute(
                            text(
                                "ALTER TABLE creditos "
                                "ADD COLUMN creado_por_usuario_id INTEGER NULL"
                            )
                        )
                conn.execute(
                    text(
                        "CREATE INDEX IF NOT EXISTS ix_creditos_creado_por_usuario_id "
                        "ON creditos (creado_por_usuario_id)"
                    )
                )

        if inspector.has_table("documentos_legajo"):
            doc_cols = {col["name"] for col in inspector.get_columns("documentos_legajo")}
            doc_alters = []
            if "es_legajo_firmado" not in doc_cols:
                doc_alters.append(
                    "ALTER TABLE documentos_legajo "
                    "ADD COLUMN es_legajo_firmado BOOLEAN NOT NULL DEFAULT FALSE"
                )
            if "orden" not in doc_cols:
                doc_alters.append(
                    "ALTER TABLE documentos_legajo "
                    "ADD COLUMN orden INTEGER NULL"
                )
            if doc_alters:
                with engine.begin() as conn:
                    for stmt in doc_alters:
                        conn.execute(text(stmt))

        if not (inspector.has_table("creditos") and inspector.has_table("cuotas")):
            return

        cuota_cols = {col["name"] for col in inspector.get_columns("cuotas")}
        extra_conds = []
        if "estado_cesion" in cuota_cols:
            extra_conds.append(
                "NOT EXISTS ("
                "SELECT 1 FROM cuotas c2 "
                "WHERE c2.credito_id = creditos.id "
                "AND CAST(c2.estado_cesion AS TEXT) NOT IN ('NO_VENDIDA', 'NO_COMPRADA', 'NO VENDIDA', 'NO COMPRADA')"
                ")"
            )
        if inspector.has_table("cobranzas"):
            extra_conds.append(
                "NOT EXISTS ("
                "SELECT 1 FROM cobranzas cob "
                "JOIN cuotas c2 ON cob.cuota_id = c2.id "
                "WHERE c2.credito_id = creditos.id"
                ")"
            )
        if inspector.has_table("liquidaciones_cuotas"):
            extra_conds.append(
                "NOT EXISTS ("
                "SELECT 1 FROM liquidaciones_cuotas liq "
                "JOIN cuotas c2 ON liq.cuota_id = c2.id "
                "WHERE c2.credito_id = creditos.id"
                ")"
            )
        if inspector.has_table("operaciones_cartera") and inspector.has_table("carteras"):
            extra_conds.append(
                "NOT EXISTS ("
                "SELECT 1 FROM operaciones_cartera op "
                "JOIN cuotas c2 ON op.cuota_id = c2.id "
                "JOIN carteras car ON op.cartera_id = car.id "
                "WHERE c2.credito_id = creditos.id AND car.tipo_operacion = 'VENTA'"
                ")"
            )

        where_extra = (" AND " + " AND ".join(extra_conds)) if extra_conds else ""
        sql = (
            "UPDATE cuotas "
            "SET estado = 'ANULADA' "
            "WHERE estado != 'ANULADA' "
            "AND credito_id IN ("
            "SELECT creditos.id FROM creditos "
            f"WHERE creditos.estado = 'RECHAZADO'{where_extra}"
            ")"
        )
        with engine.begin() as conn:
            conn.execute(text(sql))
    except Exception as exc:
        logging.warning(f"Warning al verificar esquema de creditos: {exc}")
        print(f"⚠️ Warning al verificar esquema de creditos: {exc}")