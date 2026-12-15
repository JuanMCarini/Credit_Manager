import enum
from datetime import date, datetime

from sqlalchemy import (
    Boolean,
    Column,
    Date,
    DateTime,
    Enum,
    JSON,
    Numeric,
    ForeignKey,
    Integer,
    String,
    inspect,
    text,
)
from sqlalchemy.orm import relationship

from src.database import Base


class TipoProcesoEnum(str, enum.Enum):
    INDIVIDUAL = "INDIVIDUAL"
    MASIVO_CSV = "MASIVO_CSV"
    LIQUIDACIONES_INDIVIDUALES = "LIQUIDACIONES_INDIVIDUALES"
    LIQUIDACIONES_MASIVAS = "LIQUIDACIONES_MASIVAS"
    RECURSO = "RECURSO"


class EstadoProcesoEnum(str, enum.Enum):
    COMPLETADO = "COMPLETADO"
    REVERTIDO = "REVERTIDO"
    PROCESANDO = "PROCESANDO"
    PENDIENTE = "PENDIENTE"
    FALLIDO = "FALLIDO"


class Proceso(Base):
    """
    =============================================================================
    Model: Proceso
    =============================================================================
    Representa un agrupador o 'lote' lógico para la ingesta de pagos.
    Envuelve tanto a cobranzas aisladas como a importaciones masivas.
    
    Parameters:
    - tipo: Define el origen (e.g. INDIVIDUAL, MASIVO_CSV).
    - estado: Estado de ejecución (e.g. COMPLETADO, REVERTIDO).
    - fecha_ejecucion: Timestamp de cuando se ejecutó o ingirió.
    """

    __tablename__ = "procesos"

    id = Column(Integer, primary_key=True, autoincrement=True)
    
    tipo = Column(
        Enum(TipoProcesoEnum, values_callable=lambda obj: [e.value for e in obj]),
        nullable=False,
        default=TipoProcesoEnum.INDIVIDUAL.value,
    )
    
    estado = Column(
        Enum(EstadoProcesoEnum, values_callable=lambda obj: [e.value for e in obj]),
        nullable=False,
        default=EstadoProcesoEnum.COMPLETADO.value,
    )
    
    descripcion = Column(String, nullable=True)
    
    fecha_ejecucion = Column(DateTime, nullable=False, default=datetime.utcnow)

    # Totales y auditoría de reversión (poblados al revertir a REVERTIDO)
    total_capital = Column(Numeric(15, 2), nullable=True)
    total_interes = Column(Numeric(15, 2), nullable=True)
    total_iva = Column(Numeric(15, 2), nullable=True)
    total_general = Column(Numeric(15, 2), nullable=True)
    fecha_cobro_min = Column(Date, nullable=True)
    fecha_cobro_max = Column(Date, nullable=True)
    motivo_reversion = Column(String(500), nullable=True)
    usuario_reversion_id = Column(Integer, ForeignKey("usuarios.id", ondelete="SET NULL"), nullable=True)
    fecha_reversion = Column(DateTime(timezone=True), nullable=True)
    snapshot_json = Column(JSON, nullable=True)

    usuario_reversion = relationship("Usuario", foreign_keys=[usuario_reversion_id])

    # Relación 1:N con Cobranza.
    # MANDATORIO: cascade="all, delete-orphan" garantiza que la eliminación del
    # proceso borre automáticamente las cobranzas asociadas, manteniendo la integridad
    # referencial sin dejar registros huérfanos. Si alguna Cobranza tiene 
    # liquidaciones asociadas, el motor abortará la operación por integridad foránea.
    cobranzas = relationship(
        "Cobranza", 
        back_populates="proceso", 
        cascade="all, delete-orphan"
    )
    liquidaciones = relationship(
        "LiquidacionCuotaCedida",
        back_populates="proceso",
        cascade="all, delete-orphan"
    )

    def __repr__(self):
        return f"<Proceso(id={self.id}, tipo={self.tipo}, estado={self.estado})>"


class TipoCobranzaEnum(str, enum.Enum):
    COMUN = "COMUN"
    ANTICIPO = "ANTICIPO"
    CA = "CANCELACION ANTICIPADA"
    BCA = "BONIFICACION POR CANCELACION ANTICIPADA"
    CNC = "CUOTA NO COMPRADA"
    PENALTY = "PENALTY"
    RECURSO = "RECURSO"
    AJUSTE = "AJUSTE"


class Cobranza(Base):
    """
    =============================================================================
    Model: Cobranza
    =============================================================================
    """

    __tablename__ = "cobranzas"

    id = Column(Integer, primary_key=True, autoincrement=True)
    cuota_id = Column(Integer, ForeignKey("cuotas.id"), nullable=False)
    proceso_id = Column(Integer, ForeignKey("procesos.id"), nullable=True)

    tipo_cobranza = Column(
        Enum(TipoCobranzaEnum, values_callable=lambda obj: [e.value for e in obj]),
        nullable=False,
        default=TipoCobranzaEnum.COMUN.value,
    )

    capital = Column(Numeric(15, 2), nullable=False)
    interes = Column(Numeric(15, 2), nullable=False)
    iva = Column(Numeric(15, 2), nullable=False)
    fecha = Column(Date, nullable=False)

    def default_facturada(context):
        tipo = context.current_parameters.get("tipo_cobranza")
        if tipo is None:
            return False
            
        import enum
        if isinstance(tipo, enum.Enum):
            tipo_val = tipo.value
        else:
            tipo_val = tipo
            
        tipos_no_facturados = [
            TipoCobranzaEnum.COMUN.value,
            TipoCobranzaEnum.ANTICIPO.value,
            TipoCobranzaEnum.CA.value,
            TipoCobranzaEnum.PENALTY.value,
            TipoCobranzaEnum.RECURSO.value
        ]
        
        if tipo_val in tipos_no_facturados:
            cuota_id = context.current_parameters.get("cuota_id")
            if cuota_id is not None and context.connection is not None:
                from sqlalchemy.orm import Session
                from src.database.models.creditos.carteras import Cartera, OperacionCartera, TipoOperacionCartera

                db = Session(bind=context.connection)
                try:
                    result = db.query(Cartera.iva, Cartera.tipo_operacion).join(
                        OperacionCartera, Cartera.id == OperacionCartera.cartera_id
                    ).filter(
                        OperacionCartera.cuota_id == cuota_id
                    ).order_by(
                        OperacionCartera.id.desc()
                    ).limit(1).first()
                    
                    if result is not None:
                        iva, tipo_op = result
                        if tipo_op == TipoOperacionCartera.VENTA:
                            return True if iva is True else False
                        else:
                            return False if iva is True else True
                    else:
                        # Cuota propia (no cedida)
                        if tipo_val == TipoCobranzaEnum.RECURSO.value:
                            return True # Un recurso sin cesión no tiene sentido, por defecto no se factura
                        else:
                            return False # COMUN, ANTICIPO, CA, PENALTY propios -> Se facturan
                finally:
                    db.close()

        return True

    facturada = Column(Boolean, nullable=False, default=default_facturada)
    # Relationships
    cuota = relationship("Cuota", back_populates="cobranzas")
    proceso = relationship("Proceso", back_populates="cobranzas")
    liquidaciones = relationship("LiquidacionCuotaCedida", back_populates="cobranza")
    factura = relationship("Factura", back_populates="cobranza", uselist=False, passive_deletes=True)
    

    @property
    def importe_total(self) -> float:
        return self.capital + self.interes + self.iva

    def __repr__(self):
        return f"<Cobranza(cuota_id={self.cuota_id}, tipo={self.tipo_cobranza}, total={self.importe_total})>"


class TipoLiquidacionEnum(str, enum.Enum):
    PENDIENTE = "PENDIENTE"
    NORMAL = "NORMAL"
    RECURSO = "RECURSO"
    CA = "CANCELACION ANTICIPADA"
    BCA = "BONIFICACION POR CANCELACION ANTICIPADA"
    IP = "INTERESES PERDIDOS"


class LiquidacionCuotaCedida(Base):
    """
    Records payments (rendiciones/liquidaciones) made to the partner that purchased the portfolio.
    Acts as a mirror to Cobranza but for liabilities.
    """

    __tablename__ = "liquidaciones_cuotas"

    id = Column(Integer, primary_key=True, autoincrement=True)
    cuota_id = Column(Integer, ForeignKey("cuotas.id"), nullable=False)
    cartera_id = Column(Integer, ForeignKey("carteras.id"), nullable=False)
    cobranza_id = Column(Integer, ForeignKey("cobranzas.id"), nullable=True)
    proceso_id = Column(Integer, ForeignKey("procesos.id"), nullable=True)

    tipo_liquidacion = Column(
        Enum(TipoLiquidacionEnum, values_callable=lambda obj: [e.value for e in obj]),
        nullable=False,
        default=TipoLiquidacionEnum.NORMAL.value,
    )

    capital = Column(Numeric(15, 2), nullable=False, default=0.0)
    interes = Column(Numeric(15, 2), nullable=False, default=0.0)
    iva = Column(Numeric(15, 2), nullable=False, default=0.0)
    fecha_pago = Column(Date, nullable=True)
    cancelada = Column(Boolean, nullable=False, default=False)

    # Relationships
    cuota = relationship("Cuota", back_populates="liquidaciones")
    cartera = relationship("Cartera", back_populates="liquidaciones")
    cobranza = relationship("Cobranza", back_populates="liquidaciones")
    proceso = relationship("Proceso", back_populates="liquidaciones")

    @property
    def importe_total(self) -> float:
        return self.capital + self.interes + self.iva

    def __repr__(self):
        return f"<Liquidacion(cuota_id={self.cuota_id}, tipo={self.tipo_liquidacion}, total={self.importe_total})>"


def ensure_procesos_schema(engine) -> None:
    """
    Asegura de forma idempotente que la tabla `procesos` cuente con las columnas
    aditivas de totales, auditoría de reversión y `snapshot_json`.
    Nunca modifica el enum de PostgreSQL `estadoprocesoenum`.
    """
    try:
        inspector = inspect(engine)
        if not inspector.has_table("procesos"):
            return

        existing_cols = {col["name"] for col in inspector.get_columns("procesos")}
        dialect = engine.dialect.name
        fecha_rev_def = (
            "TIMESTAMP WITH TIME ZONE NULL"
            if dialect == "postgresql"
            else "DATETIME NULL"
        )

        new_columns_sql = [
            ("total_capital", "NUMERIC(15, 2) NULL"),
            ("total_interes", "NUMERIC(15, 2) NULL"),
            ("total_iva", "NUMERIC(15, 2) NULL"),
            ("total_general", "NUMERIC(15, 2) NULL"),
            ("fecha_cobro_min", "DATE NULL"),
            ("fecha_cobro_max", "DATE NULL"),
            ("motivo_reversion", "VARCHAR(500) NULL"),
            ("usuario_reversion_id", "INTEGER NULL"),
            ("fecha_reversion", fecha_rev_def),
            ("snapshot_json", "JSON NULL"),
        ]

        with engine.begin() as conn:
            for col_name, col_def in new_columns_sql:
                if col_name not in existing_cols:
                    conn.execute(text(f"ALTER TABLE procesos ADD COLUMN {col_name} {col_def}"))
    except Exception as exc:
        print(f"⚠️ Warning al verificar esquema de procesos: {exc}")
