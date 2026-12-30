from sqlalchemy import Column, Integer, String, Boolean, ForeignKey, DateTime, Enum, JSON, Table, inspect, text
from sqlalchemy.orm import relationship
from datetime import datetime, timezone
import enum
import logging

from src.database.connection import Base

class TipoRolEnum(str, enum.Enum):
    ADMINISTRADOR = "Administrador"
    GERENTE = "Gerente"
    AUDITOR = "Auditor / Solo Lectura"
    SOCIO = "Socio / Directorio"
    OPERADOR_COBRANZAS = "Operador de Cobranzas"
    OFICIAL_CREDITO = "Oficial de Crédito"
    OPERADOR_INVERSIONES = "Operador de Inversiones"
    RESPONSABLE_FINANZAS = "Responsable de Finanzas"
    GERENTE_EXTERNO = "Gerente Externo"
    ANALISTA_EXTERNO = "Analista Externo"
    COMERCIALIZADOR = "Comercializador"


class ModoAlcanceExternoEnum(str, enum.Enum):
    PROPIO = "PROPIO"
    SUBGRUPO = "SUBGRUPO"
    TODO_SOCIO = "TODO_SOCIO"


usuarios_socios = Table(
    "usuarios_socios",
    Base.metadata,
    Column("usuario_id", Integer, ForeignKey("usuarios.id", ondelete="CASCADE"), primary_key=True),
    Column("socio_comercial_id", Integer, ForeignKey("socios_comerciales.id", ondelete="CASCADE"), primary_key=True),
)

usuarios_comercializadores_asignados = Table(
    "usuarios_comercializadores_asignados",
    Base.metadata,
    Column("analista_usuario_id", Integer, ForeignKey("usuarios.id", ondelete="CASCADE"), primary_key=True),
    Column("comercializador_usuario_id", Integer, ForeignKey("usuarios.id", ondelete="CASCADE"), primary_key=True),
)

class Rol(Base):
    __tablename__ = "roles"

    id = Column(Integer, primary_key=True, index=True)
    nombre = Column(Enum(TipoRolEnum), unique=True, nullable=False)
    descripcion = Column(String(255), nullable=True)

    usuarios = relationship("Usuario", back_populates="rol")

class Usuario(Base):
    __tablename__ = "usuarios"

    id = Column(Integer, primary_key=True, index=True)
    email = Column(String(255), unique=True, index=True, nullable=False)
    hashed_password = Column(String(255), nullable=False)
    nombre_completo = Column(String(255), nullable=False)
    is_active = Column(Boolean, default=True)
    
    rol_id = Column(Integer, ForeignKey("roles.id"), nullable=False)
    rol = relationship("Rol", back_populates="usuarios")

    supervisor_id = Column(Integer, ForeignKey("usuarios.id", ondelete="SET NULL"), nullable=True, index=True)
    comercializador_id = Column(Integer, ForeignKey("comercializadores.id", ondelete="SET NULL"), nullable=True, index=True)
    modo_alcance = Column(Enum(ModoAlcanceExternoEnum, name="modoalcanceexternoenum"), nullable=True)

    supervisor = relationship("Usuario", remote_side=[id], backref="subordinados", foreign_keys=[supervisor_id])
    comercializador = relationship("Comercializador", foreign_keys=[comercializador_id])
    socios_asignados = relationship("SocioComercial", secondary=usuarios_socios, lazy="selectin")
    comercializadores_asignados = relationship(
        "Usuario",
        secondary=usuarios_comercializadores_asignados,
        primaryjoin=id == usuarios_comercializadores_asignados.c.analista_usuario_id,
        secondaryjoin=id == usuarios_comercializadores_asignados.c.comercializador_usuario_id,
        lazy="selectin",
    )

    logs_auditoria = relationship("RegistroAuditoria", back_populates="usuario")
    repet_audit_logs = relationship("RepetAuditLog", back_populates="usuario")

class RegistroAuditoria(Base):
    __tablename__ = "registros_auditoria"

    id = Column(Integer, primary_key=True, index=True)
    usuario_id = Column(Integer, ForeignKey("usuarios.id"), nullable=True) # Nullable para acciones sin login o fallidas
    timestamp = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False)
    accion = Column(String(255), nullable=False)
    endpoint = Column(String(255), nullable=False)
    metodo = Column(String(10), nullable=False) # POST, PUT, DELETE
    direccion_ip = Column(String(50), nullable=True)
    estado = Column(String(50), nullable=False) # Exito, Fallo
    detalles = Column(JSON, nullable=True) # Para guardar payloads u otra info relevante

    usuario = relationship("Usuario", back_populates="logs_auditoria")


def ensure_auth_schema(engine) -> None:
    """
    Asegura de forma idempotente la extensión de enums (`tiporolenum`,
    `modoalcanceexternoenum`), columnas/índices en `usuarios` y tablas N:M
    de acceso externo tanto en PostgreSQL como en SQLite.
    """
    try:
        is_pg = engine.dialect.name == "postgresql"

        if is_pg:
            with engine.connect().execution_options(isolation_level="AUTOCOMMIT") as conn:
                has_rol_enum = conn.execute(
                    text(
                        "SELECT 1 FROM pg_type "
                        "WHERE typname = 'tiporolenum' AND pg_type_is_visible(oid)"
                    )
                ).scalar()
                if has_rol_enum:
                    enum_res = conn.execute(
                        text(
                            "SELECT e.enumlabel "
                            "FROM pg_enum e "
                            "JOIN pg_type t ON e.enumtypid = t.oid "
                            "WHERE t.typname = 'tiporolenum' AND pg_type_is_visible(t.oid)"
                        )
                    )
                    if hasattr(enum_res, "scalars"):
                        existing_labels = set(enum_res.scalars().all())
                    else:
                        existing_labels = {
                            row[0] if not isinstance(row, str) else row
                            for row in enum_res.fetchall()
                        }

                    new_roles = (
                        TipoRolEnum.SOCIO,
                        TipoRolEnum.GERENTE_EXTERNO,
                        TipoRolEnum.ANALISTA_EXTERNO,
                        TipoRolEnum.COMERCIALIZADOR,
                    )
                    uses_values = bool(existing_labels & {r.value for r in TipoRolEnum}) and not bool(
                        existing_labels & {r.name for r in TipoRolEnum}
                    )
                    if uses_values:
                        labels_to_add = [r.value for r in new_roles if r.value not in existing_labels]
                    else:
                        labels_to_add = [r.name for r in new_roles if r.name not in existing_labels]

                    for label in labels_to_add:
                        conn.execute(
                            text(f"ALTER TYPE tiporolenum ADD VALUE IF NOT EXISTS '{label}'")
                        )

                has_modo_enum = conn.execute(
                    text(
                        "SELECT 1 FROM pg_type "
                        "WHERE typname = 'modoalcanceexternoenum' AND pg_type_is_visible(oid)"
                    )
                ).scalar()
                if not has_modo_enum:
                    conn.execute(
                        text(
                            "CREATE TYPE modoalcanceexternoenum AS ENUM ('PROPIO', 'SUBGRUPO', 'TODO_SOCIO')"
                        )
                    )
                else:
                    for val in ("PROPIO", "SUBGRUPO", "TODO_SOCIO"):
                        conn.execute(
                            text(
                                f"ALTER TYPE modoalcanceexternoenum ADD VALUE IF NOT EXISTS '{val}'"
                            )
                        )
                if callable(getattr(conn, "in_transaction", None)) and conn.in_transaction():
                    conn.commit()

        inspector = inspect(engine)
        if inspector.has_table("usuarios"):
            existing_cols = {col["name"] for col in inspector.get_columns("usuarios")}
            with engine.begin() as conn:
                if "supervisor_id" not in existing_cols:
                    if is_pg:
                        conn.execute(
                            text(
                                "ALTER TABLE usuarios ADD COLUMN supervisor_id INTEGER NULL "
                                "REFERENCES usuarios(id) ON DELETE SET NULL"
                            )
                        )
                    else:
                        conn.execute(
                            text("ALTER TABLE usuarios ADD COLUMN supervisor_id INTEGER NULL")
                        )

                if "comercializador_id" not in existing_cols:
                    if is_pg and inspector.has_table("comercializadores"):
                        conn.execute(
                            text(
                                "ALTER TABLE usuarios ADD COLUMN comercializador_id INTEGER NULL "
                                "REFERENCES comercializadores(id) ON DELETE SET NULL"
                            )
                        )
                    else:
                        conn.execute(
                            text("ALTER TABLE usuarios ADD COLUMN comercializador_id INTEGER NULL")
                        )

                if "modo_alcance" not in existing_cols:
                    if is_pg:
                        conn.execute(
                            text(
                                "ALTER TABLE usuarios ADD COLUMN modo_alcance modoalcanceexternoenum NULL"
                            )
                        )
                    else:
                        conn.execute(
                            text("ALTER TABLE usuarios ADD COLUMN modo_alcance VARCHAR(50) NULL")
                        )

                conn.execute(
                    text(
                        "CREATE INDEX IF NOT EXISTS ix_usuarios_supervisor_id "
                        "ON usuarios (supervisor_id)"
                    )
                )
                conn.execute(
                    text(
                        "CREATE INDEX IF NOT EXISTS ix_usuarios_comercializador_id "
                        "ON usuarios (comercializador_id)"
                    )
                )

        tables_to_create = []
        if (
            not inspector.has_table("usuarios_socios")
            and inspector.has_table("usuarios")
            and inspector.has_table("socios_comerciales")
        ):
            tables_to_create.append(usuarios_socios)
        if (
            not inspector.has_table("usuarios_comercializadores_asignados")
            and inspector.has_table("usuarios")
        ):
            tables_to_create.append(usuarios_comercializadores_asignados)
        if tables_to_create:
            Base.metadata.create_all(bind=engine, tables=tables_to_create, checkfirst=True)
    except Exception as exc:
        logging.warning(f"Warning al verificar esquema de auth: {exc}")
        print(f"⚠️ Warning al verificar esquema de auth: {exc}")
