from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator, model_validator
from typing import List, Optional
from datetime import datetime

from src.database.models.auth import ModoAlcanceExternoEnum


def validate_password_strength(v: str) -> str:
    if not v or len(v) < 10:
        raise ValueError("La contraseña debe tener al menos 10 caracteres.")
    if len(v) > 128:
        raise ValueError("La contraseña no puede superar los 128 caracteres.")
    if not any(c.isupper() for c in v):
        raise ValueError("La contraseña debe contener al menos una letra mayúscula.")
    if not any(c.islower() for c in v):
        raise ValueError("La contraseña debe contener al menos una letra minúscula.")
    if not any(c.isdigit() or not c.isalnum() for c in v):
        raise ValueError("La contraseña debe contener al menos un número o carácter especial.")
    return v


class UsuarioBase(BaseModel):
    email: EmailStr
    nombre_completo: str
    is_active: bool = True


class SocioResumen(BaseModel):
    id: int
    razon_social: str
    cuit: Optional[str] = None

    model_config = ConfigDict(from_attributes=True)


class ComercializadorResumen(BaseModel):
    id: int
    nombre: str

    model_config = ConfigDict(from_attributes=True)


class UsuarioResumen(BaseModel):
    id: int
    nombre_completo: str
    email: EmailStr
    rol_nombre: Optional[str] = None

    model_config = ConfigDict(from_attributes=True)


class UsuarioCreate(UsuarioBase):
    password: str
    rol_id: int
    supervisor_id: Optional[int] = None
    modo_alcance: Optional[ModoAlcanceExternoEnum] = None
    comercializador_id: Optional[int] = None
    crear_comercializador_auto: bool = True
    socio_ids: List[int] = Field(default_factory=list)
    comercializadores_asignados_ids: List[int] = Field(default_factory=list)

    @field_validator("password")
    @classmethod
    def check_password(cls, v: str) -> str:
        return validate_password_strength(v)


class UsuarioUpdate(BaseModel):
    email: Optional[EmailStr] = None
    nombre_completo: Optional[str] = None
    rol_id: Optional[int] = None
    is_active: Optional[bool] = None
    supervisor_id: Optional[int] = None
    modo_alcance: Optional[ModoAlcanceExternoEnum] = None
    comercializador_id: Optional[int] = None
    crear_comercializador_auto: Optional[bool] = None
    socio_ids: Optional[List[int]] = None
    comercializadores_asignados_ids: Optional[List[int]] = None


class UsuarioPasswordUpdate(BaseModel):
    password: str

    @field_validator("password")
    @classmethod
    def check_password(cls, v: str) -> str:
        return validate_password_strength(v)


class UsuarioMyPasswordUpdate(BaseModel):
    current_password: str
    new_password: str

    @field_validator("new_password")
    @classmethod
    def check_new_password(cls, v: str) -> str:
        return validate_password_strength(v)

    @model_validator(mode="after")
    def check_different_password(self) -> "UsuarioMyPasswordUpdate":
        if self.current_password == self.new_password:
            raise ValueError("La nueva contraseña no puede ser igual a la contraseña actual.")
        return self


class RolResponse(BaseModel):
    id: int
    nombre: str
    descripcion: Optional[str] = None

    model_config = ConfigDict(from_attributes=True)


class UsuarioResponse(UsuarioBase):
    id: int
    rol: RolResponse
    supervisor_id: Optional[int] = None
    supervisor: Optional[UsuarioResumen] = None
    modo_alcance: Optional[ModoAlcanceExternoEnum] = None
    comercializador_id: Optional[int] = None
    comercializador: Optional[ComercializadorResumen] = None
    socios_asignados: List[SocioResumen] = Field(default_factory=list)
    comercializadores_asignados: List[UsuarioResumen] = Field(default_factory=list)
    es_externo: bool = False

    model_config = ConfigDict(from_attributes=True)


class OrganigramaNodeResponse(BaseModel):
    id: int
    nombre_completo: str
    email: str
    rol: str
    is_active: bool
    supervisor_id: Optional[int] = None
    modo_alcance: Optional[str] = None
    comercializador_id: Optional[int] = None
    comercializador_nombre: Optional[str] = None
    socios: List[SocioResumen] = Field(default_factory=list)
    comercializadores_asignados: List[UsuarioResumen] = Field(default_factory=list)
    es_compartido: bool = False
    analistas_compartidos: List[UsuarioResumen] = Field(default_factory=list)
    hijos: List["OrganigramaNodeResponse"] = Field(default_factory=list)


OrganigramaNodeResponse.model_rebuild()


class OrganigramaResponse(BaseModel):
    roots: List[OrganigramaNodeResponse] = Field(default_factory=list)
    nodes: List[OrganigramaNodeResponse] = Field(default_factory=list)
    socios: List[SocioResumen] = Field(default_factory=list)


class RegistroAuditoriaResponse(BaseModel):
    id: int
    timestamp: datetime
    accion: str
    endpoint: str
    metodo: str
    direccion_ip: Optional[str] = None
    estado: str

    model_config = ConfigDict(from_attributes=True)
