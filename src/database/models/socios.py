import enum
from datetime import date

from sqlalchemy import (
    Boolean,
    Column,
    Date,
    Enum,
    ForeignKey,
    Integer,
    Numeric,
    String,
    UniqueConstraint,
    func,
    inspect,
    text,
)
from sqlalchemy.orm import Session, relationship

from src.database import Base, SessionLocal


class Comercializador(Base):
    __tablename__ = "comercializadores"

    id = Column(Integer, primary_key=True, autoincrement=True)
    nombre = Column(String(150), unique=True, nullable=False)

    creditos = relationship("Credito", back_populates="comercializador")


class SocioComercial(Base):
    """
    =============================================================================
    Model: SocioComercial
    =============================================================================
    """

    __tablename__ = "socios_comerciales"

    id = Column(Integer, primary_key=True, autoincrement=True)
    razon_social = Column(String(150), unique=True, nullable=False)
    cuit = Column(String(11), unique=True, nullable=False)  # Tax ID without dashes
    domicilio_legal = Column(String(200), nullable=True)
    contacto_nombre = Column(String(100), nullable=True)
    mail = Column(String(150), nullable=True)
    telefono = Column(String(50), nullable=True)
    dia_corte = Column(Integer, default=28)
    cbu = Column(String(22), nullable=True)
    nro_cuenta_bancaria = Column(String(50), nullable=True)
    nombre_banco = Column(String(100), nullable=True)
    codigo_descuento = Column(Boolean, default=False, nullable=False)
    capital_neto_maximo = Column(Numeric(15, 2), nullable=True)

    # Relationships
    carteras = relationship("Cartera", back_populates="socio")
    creditos_originados = relationship("Credito", back_populates="socio_originador")
    relaciones = relationship(
        "Relacion", back_populates="socio", cascade="all, delete-orphan"
    )
    comisiones_originadas = relationship(
        "TasaYComision", foreign_keys="[TasaYComision.socio_originador_id]", back_populates="socio_originador"
    )
    comisiones_intermediarias = relationship(
        "TasaYComision", foreign_keys="[TasaYComision.socio_intermediario_id]", back_populates="socio_intermediario"
    )
    gastos_1 = relationship(
        "TasaYComision", foreign_keys="[TasaYComision.gasto_1_socio_id]", back_populates="socio_gasto_1"
    )
    gastos_2 = relationship(
        "TasaYComision", foreign_keys="[TasaYComision.gasto_2_socio_id]", back_populates="socio_gasto_2"
    )
    empleadores = relationship("Empleador", back_populates="socio_comercial")
    politicas_crediticias = relationship("PoliticaCrediticia", 
    back_populates="socio_originador")

    penalties = relationship("Penalty", back_populates="socio_originador", cascade="all, delete-orphan")

    def __repr__(self):
        return (
            f"<SocioComercial(razon_social='{self.razon_social}', cuit='{self.cuit}')>"
        )

    @classmethod
    def create_socio(
        cls, razon_social: str, cuit: str, db: Session | None = None, **kwargs
    ) -> "SocioComercial":
        own_session = db is None
        db = db or SessionLocal()
        try:
            cuit_str = str(cuit).strip()
            rs_str = str(razon_social).strip()

            if "cbu" in kwargs and kwargs["cbu"]:
                kwargs["cbu"] = "".join(filter(str.isdigit, str(kwargs["cbu"])))
                if len(kwargs["cbu"]) > 22:
                    kwargs["cbu"] = kwargs["cbu"][:22]

            existe = (
                db.query(cls)
                .filter((cls.cuit == cuit_str) | (cls.razon_social == rs_str))
                .first()
            )

            if existe:
                raise ValueError(
                    f"A Socio Comercial is already registered with CUIT '{cuit_str}' "
                    f"or Razón Social '{rs_str}'."
                )

            try:
                nuevo_socio = cls(razon_social=rs_str, cuit=cuit_str, **kwargs)
                db.add(nuevo_socio)
                db.commit()
                db.refresh(nuevo_socio)
                return nuevo_socio
            except Exception as e:
                db.rollback()
                raise RuntimeError(f"Failed to register the new socio comercial: {e}")
        finally:
            if own_session:
                db.close()

    @classmethod
    def update_socio(
        cls, socio_id: int, db: Session | None = None, **kwargs
    ) -> "SocioComercial":
        own_session = db is None
        db = db or SessionLocal()
        try:
            socio = db.query(cls).filter_by(id=socio_id).first()
            if not socio:
                raise ValueError(f"No Socio Comercial was found with ID {socio_id}.")

            if "cbu" in kwargs and kwargs["cbu"]:
                kwargs["cbu"] = "".join(filter(str.isdigit, str(kwargs["cbu"])))
                if len(kwargs["cbu"]) > 22:
                    kwargs["cbu"] = kwargs["cbu"][:22]

            try:
                for key, value in kwargs.items():
                    if hasattr(socio, key) and key != "id":
                        setattr(socio, key, value)
                db.commit()
                db.refresh(socio)
                return socio
            except Exception as e:
                db.rollback()
                raise RuntimeError(f"Failed to update socio comercial data: {e}")
        finally:
            if own_session:
                db.close()


class AnticiposSinAplicar(Base):
    __tablename__ = "anticipos_socios"

    id = Column(Integer, primary_key=True, autoincrement=True)
    fecha = Column(Date, nullable=False)
    socio_id = Column(Integer, ForeignKey("socios_comerciales.id"), nullable=False)
    monto = Column(Numeric(15, 2), nullable=False)
    proceso_id = Column(Integer, ForeignKey("procesos.id", ondelete="SET NULL"), nullable=True, index=True)

    proceso = relationship("Proceso")


class Relacion(Base):
    """
    =============================================================================
    Model: Relacion
    =============================================================================
    """

    __tablename__ = "relaciones"

    id = Column(Integer, primary_key=True, autoincrement=True)
    socio_id = Column(Integer, ForeignKey("socios_comerciales.id"), nullable=False)
    tabla = Column(String, nullable=False)
    id_local = Column(Integer, nullable=False)
    id_foraneo = Column(String, nullable=False)

    socio = relationship("SocioComercial", back_populates="relaciones")

    __table_args__ = (
        UniqueConstraint("socio_id", "tabla", "id_foraneo", name="uq_socio_tabla_foraneo"),
    )

    @classmethod
    def add_single_mapping(
        cls,
        socio_id: int,
        tabla: str,
        id_local: int,
        id_foraneo: str | int,
        db: Session | None = None,
        update_if_exists: bool = False,
    ) -> "Relacion":
        session = db if db else SessionLocal()
        id_foraneo_str = str(id_foraneo).strip()

        try:
            existe = (
                session.query(cls)
                .filter_by(socio_id=socio_id, tabla=tabla, id_foraneo=id_foraneo_str)
                .first()
            )
            if existe:
                if update_if_exists and existe.id_local != int(id_local):
                    existe.id_local = int(id_local)
                    session.commit()
                    session.refresh(existe)
                return existe

            nueva_relacion = cls(
                socio_id=socio_id,
                tabla=tabla,
                id_local=int(id_local),
                id_foraneo=id_foraneo_str,
            )
            session.add(nueva_relacion)
            session.commit()
            session.refresh(nueva_relacion)
            return nueva_relacion

        except Exception as e:
            session.rollback()
            raise RuntimeError(f"Error saving the individual relationship: {e}")
        finally:
            if not db:
                session.close()

    @classmethod
    def get_external_mapping_cache(
        cls, socio_id: int, entidad: str, db: Session | None = None
    ) -> dict:
        session = db if db else SessionLocal()
        try:
            mapeos = (
                session.query(cls.id_foraneo, cls.id_local)
                .filter(cls.socio_id == socio_id, cls.tabla == entidad)
                .all()
            )
            return {m.id_foraneo: m.id_local for m in mapeos}
        finally:
            if not db:
                session.close()


class EstadoComisionEnum(enum.Enum):
    ACTIVA = "ACTIVA"
    INACTIVA = "INACTIVA"
    SEMIACTIVA = "SEMI ACTIVA"


class TasaYComision(Base):
    """
    =============================================================================
    Model: TasaYComision
    =============================================================================
    """

    __tablename__ = "tasas_y_comisiones"

    id = Column(Integer, primary_key=True, autoincrement=True)
    fecha = Column(Date, nullable=False)
    estado = Column(Enum(EstadoComisionEnum, values_callable=lambda obj: [e.value for e in obj]), nullable=False, default=EstadoComisionEnum.ACTIVA.value)

    socio_originador_id = Column(Integer, ForeignKey("socios_comerciales.id"), nullable=False)
    socio_intermediario_id = Column(Integer, ForeignKey("socios_comerciales.id"), nullable=False)

    plazo = Column(Integer, nullable=False, default=12)
    gracia = Column(Integer, nullable=False, default=2)
    tna_c_iva = Column(Numeric(15, 6), nullable=False, default=0.0)

    colocacion_originador = Column(Numeric(15, 6), nullable=False, default=0.0)
    colocacion_intermediario = Column(Numeric(15, 6), nullable=False, default=0.0)

    cobranza_originador = Column(Numeric(15, 6), nullable=False, default=0.0)
    cobranza_intermediario = Column(Numeric(15, 6), nullable=False, default=0.0)

    colocacion_propia = Column(Numeric(15, 6), nullable=False, default=0.0)

    gasto_1_porcentaje = Column(Numeric(15, 6), nullable=True, default=0.0)
    gasto_1_socio_id = Column(Integer, ForeignKey("socios_comerciales.id"), nullable=True)

    gasto_2_porcentaje = Column(Numeric(15, 6), nullable=True, default=0.0)
    gasto_2_socio_id = Column(Integer, ForeignKey("socios_comerciales.id"), nullable=True)

    porcentaje_sellado = Column(Numeric(15, 6), nullable=True, default=0.0)

    multiplicador_punitorio = Column(Numeric(15, 6), nullable=False, default=1.0)

    socio_originador = relationship("SocioComercial", foreign_keys=[socio_originador_id], back_populates="comisiones_originadas")
    socio_intermediario = relationship("SocioComercial", foreign_keys=[socio_intermediario_id], back_populates="comisiones_intermediarias")
    socio_gasto_1 = relationship("SocioComercial", foreign_keys=[gasto_1_socio_id], back_populates="gastos_1")
    socio_gasto_2 = relationship("SocioComercial", foreign_keys=[gasto_2_socio_id], back_populates="gastos_2")
    creditos = relationship("Credito", back_populates="comision")


class PoliticaCrediticia(Base):
    __tablename__ = "politicas_crediticias"

    id = Column(Integer, primary_key=True, autoincrement=True)
    fecha = Column(Date, nullable=False, server_default=func.now(), onupdate=func.now())
    socio_originador_id = Column(Integer, ForeignKey("socios_comerciales.id"), nullable=True)

    edad_minima_hombre = Column(Integer, nullable=False)
    edad_maxima_hombre = Column(Integer, nullable=False)
    edad_minima_mujer = Column(Integer, nullable=False)
    edad_maxima_mujer = Column(Integer, nullable=False)
    edad_maxima_jubilado = Column(Integer, nullable=False)
    antiguedad_empleado = Column(Integer, nullable=False)

    socio_originador = relationship("SocioComercial", foreign_keys=[socio_originador_id], back_populates="politicas_crediticias")


def ensure_tasas_comisiones_schema(engine) -> None:
    """Asegura de forma idempotente que la tabla `tasas_y_comisiones` cuente con la columna `gracia` y porcentajes de gastos no negativos."""
    try:
        inspector = inspect(engine)
        if not inspector.has_table("tasas_y_comisiones"):
            return
        existing_cols = {col["name"] for col in inspector.get_columns("tasas_y_comisiones")}
        with engine.begin() as conn:
            if "gracia" not in existing_cols:
                conn.execute(
                    text("ALTER TABLE tasas_y_comisiones ADD COLUMN gracia INTEGER NOT NULL DEFAULT 2")
                )
            conn.execute(
                text(
                    "UPDATE tasas_y_comisiones "
                    "SET gasto_1_porcentaje = CASE WHEN gasto_1_porcentaje < 0 THEN 0 ELSE gasto_1_porcentaje END, "
                    "    gasto_2_porcentaje = CASE WHEN gasto_2_porcentaje < 0 THEN 0 ELSE gasto_2_porcentaje END, "
                    "    porcentaje_sellado = CASE WHEN porcentaje_sellado < 0 THEN 0 ELSE porcentaje_sellado END "
                    "WHERE gasto_1_porcentaje < 0 OR gasto_2_porcentaje < 0 OR porcentaje_sellado < 0"
                )
            )
    except Exception as exc:
        print(f"⚠️ Warning al verificar esquema de tasas_y_comisiones: {exc}")


def ensure_socios_anticipos_schema(engine) -> None:
    """Asegura de forma idempotente que la tabla `anticipos_socios` cuente con la columna `proceso_id`."""
    try:
        inspector = inspect(engine)
        if not inspector.has_table("anticipos_socios"):
            return
        existing_cols = {col["name"] for col in inspector.get_columns("anticipos_socios")}
        with engine.begin() as conn:
            if "proceso_id" not in existing_cols:
                conn.execute(
                    text("ALTER TABLE anticipos_socios ADD COLUMN proceso_id INTEGER NULL")
                )
            conn.execute(
                text(
                    "CREATE INDEX IF NOT EXISTS ix_anticipos_socios_proceso_id "
                    "ON anticipos_socios (proceso_id)"
                )
            )
    except Exception as exc:
        print(f"⚠️ Warning al verificar esquema de anticipos_socios: {exc}")
