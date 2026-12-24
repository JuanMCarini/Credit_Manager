from typing import Optional, List
from datetime import date, datetime
from pydantic import BaseModel, ConfigDict
from src.database.models.creditos.creditos import TipoCredito


class TransferenciaCreate(BaseModel):
    cbu: str
    monto: float
    cuit: str
    razon_social: str


class CreditoCreate(BaseModel):
    cliente_cuil: str
    capital: float
    tna_c_iva: float
    plazo: int
    socio_originador_id: Optional[int] = None
    comision_id: Optional[int] = None
    comercializador_id: Optional[int] = None
    fecha_emision: Optional[date] = None
    dia_vencimiento: int = 28
    tipo_credito: TipoCredito = TipoCredito.FRANCES
    id_externo: Optional[str] = None
    transferencias: Optional[List[TransferenciaCreate]] = []


class CreditoRechazoCreate(BaseModel):
    cliente_cuil: str
    motivo: str
    capital: float = 0.0
    tna_c_iva: float = 0.0
    plazo: int = 0
    socio_originador_id: Optional[int] = None
    comision_id: Optional[int] = None
    comercializador_id: Optional[int] = None
    fecha_emision: Optional[date] = None
    dia_vencimiento: int = 28
    tipo_credito: TipoCredito = TipoCredito.FRANCES
    id_externo: Optional[str] = None


class CreditoSolicitudUpdate(BaseModel):
    capital: Optional[float] = None
    tna_c_iva: Optional[float] = None
    plazo: Optional[int] = None
    socio_originador_id: Optional[int] = None
    comision_id: Optional[int] = None
    comercializador_id: Optional[int] = None
    fecha_emision: Optional[date] = None
    dia_vencimiento: Optional[int] = None
    tipo_credito: Optional[TipoCredito] = None
    id_externo: Optional[str] = None
    transferencias: Optional[List[TransferenciaCreate]] = None


class CreditoEstadoUpdate(BaseModel):
    estado: str
    motivo: Optional[str] = None


class CreditoCorrerVencimientos(BaseModel):
    meses: int
    motivo: Optional[str] = None


class HistorialEstadoCreditoOut(BaseModel):
    id: int
    credito_id: int
    estado_anterior: Optional[str] = None
    estado_nuevo: str
    fecha_cambio: datetime
    usuario_id: Optional[int] = None
    usuario_nombre: Optional[str] = None
    usuario_email: Optional[str] = None
    origen: str
    motivo: Optional[str] = None

    model_config = ConfigDict(from_attributes=True)


class DocumentoLegajoOut(BaseModel):
    id: int
    credito_id: int
    nombre_archivo: str
    ruta_archivo: str
    tipo_archivo: str
    fecha_subida: datetime
    transferencia_id: Optional[int] = None
    es_legajo_firmado: bool = False
    orden: Optional[int] = None

    model_config = ConfigDict(from_attributes=True)


class DocumentoLegajoReorderItem(BaseModel):
    id: int
    orden: int


class DocumentoLegajoReorderRequest(BaseModel):
    documentos: List[DocumentoLegajoReorderItem]
