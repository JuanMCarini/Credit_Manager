from sqlalchemy import (
    Boolean,
    Column,
    Integer,
    String,
    ForeignKey,
    Numeric,
    Date,
    DateTime,
    Index,
    JSON,
    inspect,
    text,
    func,
)
from sqlalchemy.orm import relationship
from src.database import Base


TIPOS_COMPROBANTE_ARCA: list[dict] = [
    # Clase A
    {
        "codigo": 1,
        "letra": "A",
        "titulo": "FACTURA",
        "nombre": "Factura A",
        "clase": "Clase A (Responsable Inscripto / Monotributo)",
        "discrimina_iva": True,
        "requiere_cuit": True,
        "es_nota_credito": False,
        "es_nota_debito": False,
        "es_fce": False,
    },
    {
        "codigo": 2,
        "letra": "A",
        "titulo": "NOTA DE DÉBITO",
        "nombre": "Nota de Débito A",
        "clase": "Clase A (Responsable Inscripto / Monotributo)",
        "discrimina_iva": True,
        "requiere_cuit": True,
        "es_nota_credito": False,
        "es_nota_debito": True,
        "es_fce": False,
    },
    {
        "codigo": 3,
        "letra": "A",
        "titulo": "NOTA DE CRÉDITO",
        "nombre": "Nota de Crédito A",
        "clase": "Clase A (Responsable Inscripto / Monotributo)",
        "discrimina_iva": True,
        "requiere_cuit": True,
        "es_nota_credito": True,
        "es_nota_debito": False,
        "es_fce": False,
    },
    {
        "codigo": 4,
        "letra": "A",
        "titulo": "RECIBO",
        "nombre": "Recibo A",
        "clase": "Clase A (Responsable Inscripto / Monotributo)",
        "discrimina_iva": True,
        "requiere_cuit": True,
        "es_nota_credito": False,
        "es_nota_debito": False,
        "es_fce": False,
    },
    # Clase B
    {
        "codigo": 6,
        "letra": "B",
        "titulo": "FACTURA",
        "nombre": "Factura B",
        "clase": "Clase B (Consumidor Final / Exento / No Alcanzado)",
        "discrimina_iva": False,
        "requiere_cuit": False,
        "es_nota_credito": False,
        "es_nota_debito": False,
        "es_fce": False,
    },
    {
        "codigo": 7,
        "letra": "B",
        "titulo": "NOTA DE DÉBITO",
        "nombre": "Nota de Débito B",
        "clase": "Clase B (Consumidor Final / Exento / No Alcanzado)",
        "discrimina_iva": False,
        "requiere_cuit": False,
        "es_nota_credito": False,
        "es_nota_debito": True,
        "es_fce": False,
    },
    {
        "codigo": 8,
        "letra": "B",
        "titulo": "NOTA DE CRÉDITO",
        "nombre": "Nota de Crédito B",
        "clase": "Clase B (Consumidor Final / Exento / No Alcanzado)",
        "discrimina_iva": False,
        "requiere_cuit": False,
        "es_nota_credito": True,
        "es_nota_debito": False,
        "es_fce": False,
    },
    {
        "codigo": 9,
        "letra": "B",
        "titulo": "RECIBO",
        "nombre": "Recibo B",
        "clase": "Clase B (Consumidor Final / Exento / No Alcanzado)",
        "discrimina_iva": False,
        "requiere_cuit": False,
        "es_nota_credito": False,
        "es_nota_debito": False,
        "es_fce": False,
    },
    # Clase C
    {
        "codigo": 11,
        "letra": "C",
        "titulo": "FACTURA",
        "nombre": "Factura C",
        "clase": "Clase C (Operaciones Exentas / Monotributo)",
        "discrimina_iva": False,
        "requiere_cuit": False,
        "es_nota_credito": False,
        "es_nota_debito": False,
        "es_fce": False,
    },
    {
        "codigo": 12,
        "letra": "C",
        "titulo": "NOTA DE DÉBITO",
        "nombre": "Nota de Débito C",
        "clase": "Clase C (Operaciones Exentas / Monotributo)",
        "discrimina_iva": False,
        "requiere_cuit": False,
        "es_nota_credito": False,
        "es_nota_debito": True,
        "es_fce": False,
    },
    {
        "codigo": 13,
        "letra": "C",
        "titulo": "NOTA DE CRÉDITO",
        "nombre": "Nota de Crédito C",
        "clase": "Clase C (Operaciones Exentas / Monotributo)",
        "discrimina_iva": False,
        "requiere_cuit": False,
        "es_nota_credito": True,
        "es_nota_debito": False,
        "es_fce": False,
    },
    {
        "codigo": 15,
        "letra": "C",
        "titulo": "RECIBO",
        "nombre": "Recibo C",
        "clase": "Clase C (Operaciones Exentas / Monotributo)",
        "discrimina_iva": False,
        "requiere_cuit": False,
        "es_nota_credito": False,
        "es_nota_debito": False,
        "es_fce": False,
    },
    # Clase M
    {
        "codigo": 51,
        "letra": "M",
        "titulo": "FACTURA",
        "nombre": "Factura M",
        "clase": "Clase M (Responsable Inscripto con Retención)",
        "discrimina_iva": True,
        "requiere_cuit": True,
        "es_nota_credito": False,
        "es_nota_debito": False,
        "es_fce": False,
    },
    {
        "codigo": 52,
        "letra": "M",
        "titulo": "NOTA DE DÉBITO",
        "nombre": "Nota de Débito M",
        "clase": "Clase M (Responsable Inscripto con Retención)",
        "discrimina_iva": True,
        "requiere_cuit": True,
        "es_nota_credito": False,
        "es_nota_debito": True,
        "es_fce": False,
    },
    {
        "codigo": 53,
        "letra": "M",
        "titulo": "NOTA DE CRÉDITO",
        "nombre": "Nota de Crédito M",
        "clase": "Clase M (Responsable Inscripto con Retención)",
        "discrimina_iva": True,
        "requiere_cuit": True,
        "es_nota_credito": True,
        "es_nota_debito": False,
        "es_fce": False,
    },
    {
        "codigo": 54,
        "letra": "M",
        "titulo": "RECIBO",
        "nombre": "Recibo M",
        "clase": "Clase M (Responsable Inscripto con Retención)",
        "discrimina_iva": True,
        "requiere_cuit": True,
        "es_nota_credito": False,
        "es_nota_debito": False,
        "es_fce": False,
    },
    # Clase E (Exportación)
    {
        "codigo": 19,
        "letra": "E",
        "titulo": "FACTURA DE EXPORTACIÓN",
        "nombre": "Factura E (Exportación)",
        "clase": "Clase E (Exportación)",
        "discrimina_iva": False,
        "requiere_cuit": True,
        "es_nota_credito": False,
        "es_nota_debito": False,
        "es_fce": False,
    },
    {
        "codigo": 20,
        "letra": "E",
        "titulo": "NOTA DE DÉBITO EXPORTACIÓN",
        "nombre": "Nota de Débito E (Exportación)",
        "clase": "Clase E (Exportación)",
        "discrimina_iva": False,
        "requiere_cuit": True,
        "es_nota_credito": False,
        "es_nota_debito": True,
        "es_fce": False,
    },
    {
        "codigo": 21,
        "letra": "E",
        "titulo": "NOTA DE CRÉDITO EXPORTACIÓN",
        "nombre": "Nota de Crédito E (Exportación)",
        "clase": "Clase E (Exportación)",
        "discrimina_iva": False,
        "requiere_cuit": True,
        "es_nota_credito": True,
        "es_nota_debito": False,
        "es_fce": False,
    },
    # FCE MiPyMEs (Ley 27.440)
    {
        "codigo": 201,
        "letra": "A",
        "titulo": "FACTURA DE CRÉDITO MIPYME",
        "nombre": "Factura de Crédito Electrónica MiPyMEs (FCE) A",
        "clase": "FCE MiPyMEs (Ley 27.440)",
        "discrimina_iva": True,
        "requiere_cuit": True,
        "es_nota_credito": False,
        "es_nota_debito": False,
        "es_fce": True,
    },
    {
        "codigo": 202,
        "letra": "A",
        "titulo": "NOTA DE DÉBITO MIPYME",
        "nombre": "Nota de Débito Electrónica MiPyMEs (FCE) A",
        "clase": "FCE MiPyMEs (Ley 27.440)",
        "discrimina_iva": True,
        "requiere_cuit": True,
        "es_nota_credito": False,
        "es_nota_debito": True,
        "es_fce": True,
    },
    {
        "codigo": 203,
        "letra": "A",
        "titulo": "NOTA DE CRÉDITO MIPYME",
        "nombre": "Nota de Crédito Electrónica MiPyMEs (FCE) A",
        "clase": "FCE MiPyMEs (Ley 27.440)",
        "discrimina_iva": True,
        "requiere_cuit": True,
        "es_nota_credito": True,
        "es_nota_debito": False,
        "es_fce": True,
    },
    {
        "codigo": 206,
        "letra": "B",
        "titulo": "FACTURA DE CRÉDITO MIPYME",
        "nombre": "Factura de Crédito Electrónica MiPyMEs (FCE) B",
        "clase": "FCE MiPyMEs (Ley 27.440)",
        "discrimina_iva": False,
        "requiere_cuit": True,
        "es_nota_credito": False,
        "es_nota_debito": False,
        "es_fce": True,
    },
    {
        "codigo": 207,
        "letra": "B",
        "titulo": "NOTA DE DÉBITO MIPYME",
        "nombre": "Nota de Débito Electrónica MiPyMEs (FCE) B",
        "clase": "FCE MiPyMEs (Ley 27.440)",
        "discrimina_iva": False,
        "requiere_cuit": True,
        "es_nota_credito": False,
        "es_nota_debito": True,
        "es_fce": True,
    },
    {
        "codigo": 208,
        "letra": "B",
        "titulo": "NOTA DE CRÉDITO MIPYME",
        "nombre": "Nota de Crédito Electrónica MiPyMEs (FCE) B",
        "clase": "FCE MiPyMEs (Ley 27.440)",
        "discrimina_iva": False,
        "requiere_cuit": True,
        "es_nota_credito": True,
        "es_nota_debito": False,
        "es_fce": True,
    },
    {
        "codigo": 211,
        "letra": "C",
        "titulo": "FACTURA DE CRÉDITO MIPYME",
        "nombre": "Factura de Crédito Electrónica MiPyMEs (FCE) C",
        "clase": "FCE MiPyMEs (Ley 27.440)",
        "discrimina_iva": False,
        "requiere_cuit": True,
        "es_nota_credito": False,
        "es_nota_debito": False,
        "es_fce": True,
    },
    {
        "codigo": 212,
        "letra": "C",
        "titulo": "NOTA DE DÉBITO MIPYME",
        "nombre": "Nota de Débito Electrónica MiPyMEs (FCE) C",
        "clase": "FCE MiPyMEs (Ley 27.440)",
        "discrimina_iva": False,
        "requiere_cuit": True,
        "es_nota_credito": False,
        "es_nota_debito": True,
        "es_fce": True,
    },
    {
        "codigo": 213,
        "letra": "C",
        "titulo": "NOTA DE CRÉDITO MIPYME",
        "nombre": "Nota de Crédito Electrónica MiPyMEs (FCE) C",
        "clase": "FCE MiPyMEs (Ley 27.440)",
        "discrimina_iva": False,
        "requiere_cuit": True,
        "es_nota_credito": True,
        "es_nota_debito": False,
        "es_fce": True,
    },
]

TIPOS_COMPROBANTE_MAP: dict[int, dict] = {
    item["codigo"]: item for item in TIPOS_COMPROBANTE_ARCA
}

CODIGOS_NOTA_CREDITO: set[int] = {
    item["codigo"] for item in TIPOS_COMPROBANTE_ARCA if item["es_nota_credito"]
}

CODIGOS_NOTA_DEBITO: set[int] = {
    item["codigo"] for item in TIPOS_COMPROBANTE_ARCA if item["es_nota_debito"]
}

CODIGOS_FCE_MIPYME: set[int] = {
    item["codigo"] for item in TIPOS_COMPROBANTE_ARCA if item["es_fce"]
}

NC_CODE_BY_FACTURA: dict[int, int] = {
    1: 3,    # Factura A -> NC A
    2: 3,    # ND A -> NC A
    4: 3,    # Recibo A -> NC A
    6: 8,    # Factura B -> NC B
    7: 8,    # ND B -> NC B
    9: 8,    # Recibo B -> NC B
    11: 13,  # Factura C -> NC C
    12: 13,  # ND C -> NC C
    15: 13,  # Recibo C -> NC C
    19: 21,  # Factura E -> NC E
    20: 21,  # ND E -> NC E
    51: 53,  # Factura M -> NC M
    52: 53,  # ND M -> NC M
    54: 53,  # Recibo M -> NC M
    201: 203,  # FCE A -> NC FCE A
    202: 203,  # ND FCE A -> NC FCE A
    206: 208,  # FCE B -> NC FCE B
    207: 208,  # ND FCE B -> NC FCE B
    211: 213,  # FCE C -> NC FCE C
    212: 213,  # ND FCE C -> NC FCE C
}


def get_info_tipo_comprobante(codigo: int) -> dict:
    return TIPOS_COMPROBANTE_MAP.get(
        int(codigo),
        {
            "codigo": int(codigo),
            "letra": "B" if int(codigo) in (6, 7, 8, 9) else "C",
            "titulo": "COMPROBANTE",
            "nombre": f"Comprobante {codigo}",
            "clase": "Otros",
            "discrimina_iva": False,
            "requiere_cuit": False,
            "es_nota_credito": False,
            "es_nota_debito": False,
            "es_fce": False,
        },
    )


class Factura(Base):
    """
    =============================================================================
    Model: Factura
    =============================================================================
    Guarda los comprobantes electrónicos emitidos en ARCA (ex AFIP),
    tanto aquellos originados masivamente por cobranzas de cuotas (`origen='COBRANZA'`)
    como las emisiones individuales desde el módulo de Finanzas (`origen='FINANZAS'`).
    """
    __tablename__ = "facturas"
    __table_args__ = (
        Index("ix_facturas_pv_tipo_nro", "punto_venta", "tipo_comprobante", "nro_comprobante"),
        Index("ix_facturas_fecha_emision", "fecha_emision"),
    )

    id = Column(Integer, primary_key=True, autoincrement=True)
    cobranza_id = Column(Integer, ForeignKey("cobranzas.id"), nullable=True, unique=True)
    cobranza_id_origen = Column(Integer, nullable=True, index=True)
    origen = Column(String(30), nullable=False, default="COBRANZA")

    punto_venta = Column(Integer, nullable=False, default=1)
    tipo_comprobante = Column(Integer, nullable=False)  # ej. 1 (Fact A), 6 (Fact B), 3 (NC A), 11 (Fact C), etc.
    nro_comprobante = Column(Integer, nullable=False)

    fecha_emision = Column(Date, nullable=False)
    concepto_arca = Column(Integer, nullable=False, default=2)  # 1: Productos, 2: Servicios, 3: Productos y Servicios
    fecha_servicio_desde = Column(Date, nullable=True)
    fecha_servicio_hasta = Column(Date, nullable=True)
    fecha_vencimiento_pago = Column(Date, nullable=True)

    # Datos del Receptor
    tipo_doc_receptor = Column(String(15), nullable=True, default="CUIT")
    cuit_cliente = Column(String(20), nullable=True)
    razon_social_receptor = Column(String(200), nullable=True)
    domicilio_receptor = Column(String(255), nullable=True)
    condicion_iva_receptor = Column(String(60), nullable=True)
    provincia_id = Column(Integer, ForeignKey("provincias.id"), nullable=True)

    # Comprobante asociado (para Notas de Crédito / Débito) y FCE
    comprobante_asociado_id = Column(Integer, ForeignKey("facturas.id"), nullable=True)
    comprobante_asociado_str = Column(String(100), nullable=True)
    cbu_emisor = Column(String(22), nullable=True)

    # Desglose de Importes e Impuestos
    importe_no_gravado = Column(Numeric(15, 2), nullable=False, default=0.0)
    importe_exento = Column(Numeric(15, 2), nullable=False, default=0.0)
    neto_gravado_0 = Column(Numeric(15, 2), nullable=False, default=0.0)
    neto_gravado_21 = Column(Numeric(15, 2), nullable=False, default=0.0)
    neto_gravado_105 = Column(Numeric(15, 2), nullable=False, default=0.0)
    neto_gravado_27 = Column(Numeric(15, 2), nullable=False, default=0.0)
    iva_21 = Column(Numeric(15, 2), nullable=False, default=0.0)
    iva_105 = Column(Numeric(15, 2), nullable=False, default=0.0)
    iva_27 = Column(Numeric(15, 2), nullable=False, default=0.0)
    percepcion_iva = Column(Numeric(15, 2), nullable=False, default=0.0)
    percepcion_iibb = Column(Numeric(15, 2), nullable=False, default=0.0)
    otros_impuestos = Column(Numeric(15, 2), nullable=False, default=0.0)
    importe_total = Column(Numeric(15, 2), nullable=False)

    cae = Column(String(50), nullable=True)
    vencimiento_cae = Column(Date, nullable=True)
    condicion_iva_receptor_id = Column(Integer, nullable=True)
    estado_arca = Column(String(30), nullable=True, default="MOCK")

    items_detalle = Column(JSON, nullable=True)
    observaciones = Column(String(500), nullable=True)

    # Audit
    creado_en = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)

    # Relationships
    cobranza = relationship("Cobranza", back_populates="factura")
    provincia = relationship("Provincia")
    comprobante_asociado = relationship("Factura", remote_side=[id])

    def __repr__(self):
        return f"<Factura(pv={self.punto_venta}, tipo={self.tipo_comprobante}, comp={self.nro_comprobante}, cae={self.cae})>"


def ensure_facturas_schema(engine) -> None:
    """
    Asegura de forma idempotente que la tabla `facturas` existente cuente con las
    columnas requeridas para la emisión individual de ARCA en Finanzas y que
    `cobranza_id` permita NULL.
    """
    try:
        inspector = inspect(engine)
        if not inspector.has_table("facturas"):
            return

        existing_cols = {col["name"]: col for col in inspector.get_columns("facturas")}
        dialect = engine.dialect.name

        new_columns_sql = [
            ("cobranza_id_origen", "INTEGER NULL"),
            ("origen", "VARCHAR(30) NOT NULL DEFAULT 'COBRANZA'"),
            ("concepto_arca", "INTEGER NOT NULL DEFAULT 2"),
            ("fecha_servicio_desde", "DATE NULL"),
            ("fecha_servicio_hasta", "DATE NULL"),
            ("fecha_vencimiento_pago", "DATE NULL"),
            ("tipo_doc_receptor", "VARCHAR(15) NULL DEFAULT 'CUIT'"),
            ("razon_social_receptor", "VARCHAR(200) NULL"),
            ("domicilio_receptor", "VARCHAR(255) NULL"),
            ("condicion_iva_receptor", "VARCHAR(60) NULL"),
            ("provincia_id", "INTEGER NULL"),
            ("comprobante_asociado_id", "INTEGER NULL"),
            ("comprobante_asociado_str", "VARCHAR(100) NULL"),
            ("cbu_emisor", "VARCHAR(22) NULL"),
            ("importe_no_gravado", "NUMERIC(15, 2) NOT NULL DEFAULT 0.00"),
            ("importe_exento", "NUMERIC(15, 2) NOT NULL DEFAULT 0.00"),
            ("neto_gravado_0", "NUMERIC(15, 2) NOT NULL DEFAULT 0.00"),
            ("neto_gravado_21", "NUMERIC(15, 2) NOT NULL DEFAULT 0.00"),
            ("neto_gravado_105", "NUMERIC(15, 2) NOT NULL DEFAULT 0.00"),
            ("neto_gravado_27", "NUMERIC(15, 2) NOT NULL DEFAULT 0.00"),
            ("iva_21", "NUMERIC(15, 2) NOT NULL DEFAULT 0.00"),
            ("iva_105", "NUMERIC(15, 2) NOT NULL DEFAULT 0.00"),
            ("iva_27", "NUMERIC(15, 2) NOT NULL DEFAULT 0.00"),
            ("percepcion_iva", "NUMERIC(15, 2) NOT NULL DEFAULT 0.00"),
            ("percepcion_iibb", "NUMERIC(15, 2) NOT NULL DEFAULT 0.00"),
            ("otros_impuestos", "NUMERIC(15, 2) NOT NULL DEFAULT 0.00"),
            ("condicion_iva_receptor_id", "INTEGER NULL"),
            ("estado_arca", "VARCHAR(30) NULL DEFAULT 'MOCK'"),
            ("items_detalle", "JSON NULL"),
            ("observaciones", "VARCHAR(500) NULL"),
        ]

        with engine.begin() as conn:
            if dialect == "postgresql":
                cob_col = existing_cols.get("cobranza_id")
                if cob_col and not cob_col.get("nullable", True):
                    conn.execute(text("ALTER TABLE facturas ALTER COLUMN cobranza_id DROP NOT NULL"))

            for col_name, col_def in new_columns_sql:
                if col_name not in existing_cols:
                    conn.execute(text(f"ALTER TABLE facturas ADD COLUMN {col_name} {col_def}"))

            conn.execute(
                text(
                    "CREATE INDEX IF NOT EXISTS ix_facturas_pv_tipo_nro "
                    "ON facturas (punto_venta, tipo_comprobante, nro_comprobante)"
                )
            )
            conn.execute(
                text(
                    "CREATE INDEX IF NOT EXISTS ix_facturas_fecha_emision "
                    "ON facturas (fecha_emision)"
                )
            )
            conn.execute(
                text(
                    "CREATE INDEX IF NOT EXISTS ix_facturas_cobranza_id_origen "
                    "ON facturas (cobranza_id_origen)"
                )
            )
            conn.execute(
                text(
                    "UPDATE facturas SET cobranza_id_origen = cobranza_id "
                    "WHERE cobranza_id IS NOT NULL AND cobranza_id_origen IS NULL"
                )
            )
    except Exception as exc:
        print(f"⚠️ Warning al verificar esquema de facturas: {exc}")


class LoteFacturacion(Base):
    """
    Lote persistente de facturación masiva de cobranzas en segundo plano.
    `activo_lock` = 1 mientras está activo (PENDIENTE/PROCESANDO) y NULL al finalizar
    para garantizar exclusión mutua atómica entre workers mediante índice UNIQUE.
    """
    __tablename__ = "lotes_facturacion"

    id = Column(Integer, primary_key=True, autoincrement=True)
    tipo_lote = Column(String(30), nullable=False, default="EMISION", index=True)
    motivo = Column(String(500), nullable=True)
    proceso_origen_id = Column(
        Integer, ForeignKey("procesos.id", ondelete="SET NULL"), nullable=True, index=True
    )
    lote_origen_id = Column(
        Integer, ForeignKey("lotes_facturacion.id", ondelete="SET NULL"), nullable=True, index=True
    )
    estado = Column(String(30), nullable=False, index=True, default="PENDIENTE")
    activo_lock = Column(Integer, nullable=True, unique=True)

    iniciado_por_usuario_id = Column(
        Integer, ForeignKey("usuarios.id", ondelete="SET NULL"), nullable=True, index=True
    )
    iniciado_por_nombre = Column(String(255), nullable=False)
    cancelado_por_usuario_id = Column(
        Integer, ForeignKey("usuarios.id", ondelete="SET NULL"), nullable=True
    )
    cancelado_por_nombre = Column(String(255), nullable=True)
    cancelacion_solicitada = Column(Boolean, nullable=False, default=False)

    environment = Column(String(30), nullable=False, default="mock")
    punto_venta = Column(Integer, nullable=False, default=1)
    tipo_comprobante = Column(Integer, nullable=False, default=6)
    fecha_emision = Column(Date, nullable=True)

    total_items = Column(Integer, nullable=False, default=0)
    procesadas = Column(Integer, nullable=False, default=0)
    emitidas_count = Column(Integer, nullable=False, default=0)
    fallidas_count = Column(Integer, nullable=False, default=0)
    canceladas_pendientes_count = Column(Integer, nullable=False, default=0)
    lote_abortado = Column(Boolean, nullable=False, default=False)
    motivo_aborto = Column(String(1000), nullable=True)

    worker_id = Column(String(100), nullable=True)
    attempt = Column(Integer, nullable=False, default=0)
    heartbeat_at = Column(DateTime(timezone=True), nullable=False)
    creado_en = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    iniciado_en = Column(DateTime(timezone=True), nullable=True)
    finalizado_en = Column(DateTime(timezone=True), nullable=True)

    items = relationship(
        "LoteFacturacionItem",
        back_populates="lote",
        cascade="all, delete-orphan",
        order_by="LoteFacturacionItem.orden",
    )
    iniciado_por = relationship("Usuario", foreign_keys=[iniciado_por_usuario_id])
    proceso_origen = relationship("Proceso", foreign_keys=[proceso_origen_id])
    lote_origen = relationship("LoteFacturacion", remote_side=[id], foreign_keys=[lote_origen_id])


class LoteFacturacionItem(Base):
    __tablename__ = "lotes_facturacion_items"
    __table_args__ = (
        Index("ix_lotes_facturacion_items_lote_estado_orden", "lote_id", "estado", "orden"),
    )

    id = Column(Integer, primary_key=True, autoincrement=True)
    lote_id = Column(
        Integer, ForeignKey("lotes_facturacion.id", ondelete="CASCADE"), nullable=False, index=True
    )
    orden = Column(Integer, nullable=False)
    cobranza_id = Column(
        Integer, ForeignKey("cobranzas.id", ondelete="SET NULL"), nullable=True, index=True
    )
    estado = Column(String(20), nullable=False, default="PENDIENTE", index=True)
    factura_id = Column(
        Integer, ForeignKey("facturas.id", ondelete="SET NULL"), nullable=True
    )
    factura_origen_id = Column(
        Integer, ForeignKey("facturas.id", ondelete="SET NULL"), nullable=True, index=True
    )
    error_mensaje = Column(String(1000), nullable=True)
    procesado_en = Column(DateTime(timezone=True), nullable=True)

    lote = relationship("LoteFacturacion", back_populates="items")
    cobranza = relationship("Cobranza")
    factura = relationship("Factura", foreign_keys=[factura_id])
    factura_origen = relationship("Factura", foreign_keys=[factura_origen_id])


def ensure_lotes_facturacion_schema(engine) -> None:
    """
    Asegura de forma idempotente la creación y migración de las tablas e índices
    para lotes de facturación masiva en segundo plano tanto en PostgreSQL como en SQLite.
    """
    try:
        inspector = inspect(engine)
        dialect = engine.dialect.name
        had_lotes = inspector.has_table("lotes_facturacion")
        had_items = inspector.has_table("lotes_facturacion_items")

        tables_to_create = []
        if not had_lotes:
            tables_to_create.append(LoteFacturacion.__table__)
        if not had_items:
            tables_to_create.append(LoteFacturacionItem.__table__)
        if tables_to_create:
            Base.metadata.create_all(bind=engine, tables=tables_to_create, checkfirst=True)

        if had_lotes:
            existing_lote_cols = {
                col["name"]: col for col in inspector.get_columns("lotes_facturacion")
            }
            if dialect == "postgresql":
                lote_columns_sql = [
                    ("tipo_lote", "VARCHAR(30) NOT NULL DEFAULT 'EMISION'"),
                    ("motivo", "VARCHAR(500) NULL"),
                    (
                        "proceso_origen_id",
                        "INTEGER NULL REFERENCES procesos(id) ON DELETE SET NULL",
                    ),
                    (
                        "lote_origen_id",
                        "INTEGER NULL REFERENCES lotes_facturacion(id) ON DELETE SET NULL",
                    ),
                ]
            else:
                lote_columns_sql = [
                    ("tipo_lote", "VARCHAR(30) NOT NULL DEFAULT 'EMISION'"),
                    ("motivo", "VARCHAR(500) NULL"),
                    ("proceso_origen_id", "INTEGER NULL"),
                    ("lote_origen_id", "INTEGER NULL"),
                ]
            missing_lote_cols = [
                (col_name, col_def)
                for col_name, col_def in lote_columns_sql
                if col_name not in existing_lote_cols
            ]
            if missing_lote_cols:
                with engine.begin() as conn:
                    for col_name, col_def in missing_lote_cols:
                        conn.execute(
                            text(f"ALTER TABLE lotes_facturacion ADD COLUMN {col_name} {col_def}")
                        )

        if had_items:
            existing_item_cols = {
                col["name"]: col for col in inspector.get_columns("lotes_facturacion_items")
            }
            cob_col = existing_item_cols.get("cobranza_id")
            if dialect == "postgresql":
                with engine.begin() as conn:
                    if cob_col is not None and not cob_col.get("nullable", True):
                        conn.execute(
                            text(
                                "ALTER TABLE lotes_facturacion_items "
                                "ALTER COLUMN cobranza_id DROP NOT NULL"
                            )
                        )
                    if "factura_origen_id" not in existing_item_cols:
                        conn.execute(
                            text(
                                "ALTER TABLE lotes_facturacion_items "
                                "ADD COLUMN factura_origen_id INTEGER NULL "
                                "REFERENCES facturas(id) ON DELETE SET NULL"
                            )
                        )
            elif dialect == "sqlite":
                needs_rebuild = cob_col is not None and not cob_col.get("nullable", True)
                if needs_rebuild:
                    with engine.connect().execution_options(
                        isolation_level="AUTOCOMMIT"
                    ) as raw_conn:
                        fk_was_on = bool(
                            raw_conn.execute(text("PRAGMA foreign_keys")).scalar()
                        )
                        if fk_was_on:
                            raw_conn.execute(text("PRAGMA foreign_keys = OFF"))
                        try:
                            raw_conn.execute(text("BEGIN IMMEDIATE"))
                            try:
                                raw_conn.execute(
                                    text("DROP TABLE IF EXISTS lotes_facturacion_items__new")
                                )
                                raw_conn.execute(
                                    text(
                                        "CREATE TABLE lotes_facturacion_items__new ("
                                        "id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT, "
                                        "lote_id INTEGER NOT NULL, "
                                        "orden INTEGER NOT NULL, "
                                        "cobranza_id INTEGER NULL, "
                                        "estado VARCHAR(20) NOT NULL DEFAULT 'PENDIENTE', "
                                        "factura_id INTEGER NULL, "
                                        "factura_origen_id INTEGER NULL, "
                                        "error_mensaje VARCHAR(1000) NULL, "
                                        "procesado_en DATETIME NULL, "
                                        "FOREIGN KEY(lote_id) REFERENCES lotes_facturacion(id) ON DELETE CASCADE, "
                                        "FOREIGN KEY(cobranza_id) REFERENCES cobranzas(id) ON DELETE SET NULL, "
                                        "FOREIGN KEY(factura_id) REFERENCES facturas(id) ON DELETE SET NULL, "
                                        "FOREIGN KEY(factura_origen_id) REFERENCES facturas(id) ON DELETE SET NULL"
                                        ")"
                                    )
                                )
                                factura_origen_select = (
                                    "factura_origen_id"
                                    if "factura_origen_id" in existing_item_cols
                                    else "NULL"
                                )
                                raw_conn.execute(
                                    text(
                                        "INSERT INTO lotes_facturacion_items__new ("
                                        "id, lote_id, orden, cobranza_id, estado, factura_id, "
                                        "factura_origen_id, error_mensaje, procesado_en"
                                        ") "
                                        "SELECT "
                                        "id, lote_id, orden, cobranza_id, estado, factura_id, "
                                        f"{factura_origen_select}, error_mensaje, procesado_en "
                                        "FROM lotes_facturacion_items"
                                    )
                                )
                                raw_conn.execute(text("DROP TABLE lotes_facturacion_items"))
                                raw_conn.execute(
                                    text(
                                        "ALTER TABLE lotes_facturacion_items__new "
                                        "RENAME TO lotes_facturacion_items"
                                    )
                                )
                                raw_conn.execute(text("COMMIT"))
                            except Exception:
                                raw_conn.execute(text("ROLLBACK"))
                                raise
                        finally:
                            if fk_was_on:
                                raw_conn.execute(text("PRAGMA foreign_keys = ON"))
                elif "factura_origen_id" not in existing_item_cols:
                    with engine.begin() as conn:
                        conn.execute(
                            text(
                                "ALTER TABLE lotes_facturacion_items "
                                "ADD COLUMN factura_origen_id INTEGER NULL"
                            )
                        )
            else:
                if "factura_origen_id" not in existing_item_cols:
                    with engine.begin() as conn:
                        conn.execute(
                            text(
                                "ALTER TABLE lotes_facturacion_items "
                                "ADD COLUMN factura_origen_id INTEGER NULL"
                            )
                        )

        with engine.begin() as conn:
            conn.execute(
                text(
                    "CREATE INDEX IF NOT EXISTS ix_lotes_facturacion_estado "
                    "ON lotes_facturacion (estado)"
                )
            )
            conn.execute(
                text(
                    "CREATE INDEX IF NOT EXISTS ix_lotes_facturacion_iniciado_por_usuario_id "
                    "ON lotes_facturacion (iniciado_por_usuario_id)"
                )
            )
            conn.execute(
                text(
                    "CREATE INDEX IF NOT EXISTS ix_lotes_facturacion_tipo_lote "
                    "ON lotes_facturacion (tipo_lote)"
                )
            )
            conn.execute(
                text(
                    "CREATE INDEX IF NOT EXISTS ix_lotes_facturacion_proceso_origen_id "
                    "ON lotes_facturacion (proceso_origen_id)"
                )
            )
            conn.execute(
                text(
                    "CREATE INDEX IF NOT EXISTS ix_lotes_facturacion_lote_origen_id "
                    "ON lotes_facturacion (lote_origen_id)"
                )
            )
            conn.execute(
                text(
                    "CREATE UNIQUE INDEX IF NOT EXISTS uq_lotes_facturacion_activo_lock "
                    "ON lotes_facturacion (activo_lock)"
                )
            )
            conn.execute(
                text(
                    "CREATE INDEX IF NOT EXISTS ix_lotes_facturacion_items_lote_id "
                    "ON lotes_facturacion_items (lote_id)"
                )
            )
            conn.execute(
                text(
                    "CREATE INDEX IF NOT EXISTS ix_lotes_facturacion_items_cobranza_id "
                    "ON lotes_facturacion_items (cobranza_id)"
                )
            )
            conn.execute(
                text(
                    "CREATE INDEX IF NOT EXISTS ix_lotes_facturacion_items_estado "
                    "ON lotes_facturacion_items (estado)"
                )
            )
            conn.execute(
                text(
                    "CREATE INDEX IF NOT EXISTS ix_lotes_facturacion_items_lote_estado_orden "
                    "ON lotes_facturacion_items (lote_id, estado, orden)"
                )
            )
            conn.execute(
                text(
                    "CREATE INDEX IF NOT EXISTS ix_lotes_facturacion_items_factura_origen_id "
                    "ON lotes_facturacion_items (factura_origen_id)"
                )
            )
    except Exception as exc:
        print(f"⚠️ Warning al verificar esquema de lotes_facturacion: {exc}")

