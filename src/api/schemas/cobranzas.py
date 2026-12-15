from typing import Any, Dict, List, Optional
from datetime import date
from pydantic import BaseModel, ConfigDict, Field


class CobranzaIndividual(BaseModel):
    identificador: str
    id_val: str
    monto: float
    fecha_pago: Optional[date] = None
    fecha_corte: Optional[date] = None
    anticipada: bool = False
    tipo_cobranza: Optional[str] = None


class CobranzaRecurso(BaseModel):
    identificador: str
    id_val: str
    monto: float
    fecha_pago: Optional[date] = None


class CobranzaMasiva(BaseModel):
    identificador: str
    id_val: str
    cuotas: List[int]
    monto_total: float
    fecha_pago: Optional[date] = None


class ProcesoUpdate(BaseModel):
    estado: Optional[str] = None
    descripcion: Optional[str] = None


class ProcesoRevertirRequest(BaseModel):
    motivo: str = Field(..., min_length=1, max_length=500)


class ProcesoRevertirResponse(BaseModel):
    status: str
    message: str
    proceso_id: int
    estado: str
    cobranzas_eliminadas: int
    penalties_eliminados: int
    facturas_desvinculadas: int
    anticipos_revertidos: int
    warnings: List[str] = []
    snapshot: Dict[str, Any]


class ProcesoDetalleResponse(BaseModel):
    proceso_id: int
    tipo: str
    estado: str
    descripcion: str
    fecha_ejecucion: Optional[str] = None
    puede_revertir: bool
    motivos_bloqueo: List[str] = []
    warnings: List[str] = []
    snapshot: Dict[str, Any]


class CobranzaResponse(BaseModel):
    ID: int
    Proceso_ID: Optional[str] = None
    Fecha_Emision: str
    Credito_ID: Optional[str] = None
    Cliente_CUIL: Optional[str] = None
    Cuota_Nro: str
    Fecha_Vencimiento: str
    Tipo: str
    Capital: float
    Interes: float
    IVA: float
    Total: float

    model_config = ConfigDict(
        populate_by_name=True,
        alias_generator=lambda string: string.replace("_", " "),
    )


class CobranzaListResponse(BaseModel):
    items: List[CobranzaResponse]
    total: int
    available_tipos: List[str] = []
    available_vto_dates: List[str] = []
    available_pago_dates: List[str] = []
    available_credito_ids: List[str] = []
    available_proceso_ids: List[str] = []
    global_totals: Optional[Dict[str, float]] = None


class CobranzaPreviewTipoResumen(BaseModel):
    cantidad: int
    capital: float
    interes: float
    iva: float
    total: float


class CobranzaPreviewFila(BaseModel):
    cuota_id: Optional[int] = None
    credito_id: Optional[int] = None
    credito_origen_id: Optional[int] = None
    id_externo: Optional[str] = None
    cliente_cuil: Optional[str] = None
    cliente_nombre: Optional[str] = None
    identificador_origen: Optional[str] = None
    nro_cuota: int
    fecha_vencimiento: Optional[str] = None
    fecha_pago: str
    tipo_cobranza: str
    capital: float
    interes: float
    iva: float
    total: float
    saldo_anterior_cuota: float
    saldo_restante_cuota: float
    estado_anterior_cuota: str
    estado_resultante_cuota: str
    es_penalty_nuevo: bool = False
    es_ajuste_redondeo: bool = False
    es_bonificacion_ca: bool = False


class CobranzaPreviewError(BaseModel):
    identificador_val: str
    monto: float
    motivo: str


class CobranzaPreviewVencimientoRecurso(BaseModel):
    fecha_vencimiento: str
    cantidad_cuotas: int
    capital: float
    interes: float
    iva: float
    total: float


class CobranzaPreviewProximoVencimiento(BaseModel):
    fecha_vencimiento: str
    total_requerido: float
    faltante: float


class CobranzaPreviewRecursoInfo(BaseModel):
    socio_id: Optional[int] = None
    socio_razon_social: Optional[str] = None
    socio_cuit: Optional[str] = None
    cartera_nombre: Optional[str] = None
    anticipos_previos: float
    monto_ingresado: float
    monto_disponible: float
    total_aplicado_cuotas: float
    sobrante: float
    anticipos_actualizado: float
    vencimientos_cubiertos: List[CobranzaPreviewVencimientoRecurso] = []
    proximo_vencimiento_no_cubierto: Optional[CobranzaPreviewProximoVencimiento] = None


class CobranzaPreviewResumen(BaseModel):
    monto_ingresado: float
    total_capital: float
    total_interes: float
    total_iva: float
    total_cobranzas: float
    cantidad_filas: int
    cantidad_cuotas_afectadas: int
    cantidad_creditos_afectados: int
    cantidad_clientes_afectados: int
    cuotas_a_cancelar: int
    cuotas_pago_parcial: int
    cantidad_penalties_nuevos: int = 0
    monto_penalties_nuevos: float = 0.0
    cantidad_ajustes_redondeo: int = 0
    monto_ajustes_redondeo: float = 0.0
    cantidad_bonificaciones_ca: int = 0
    monto_bonificaciones_ca: float = 0.0
    por_tipo: Dict[str, CobranzaPreviewTipoResumen] = {}


class CobranzaPreviewResponse(BaseModel):
    modalidad: str
    puede_confirmar: bool
    parametros: Dict[str, Any]
    resumen: CobranzaPreviewResumen
    recurso_info: Optional[CobranzaPreviewRecursoInfo] = None
    filas: List[CobranzaPreviewFila] = []
    errores: List[CobranzaPreviewError] = []
    advertencias: List[str] = []
