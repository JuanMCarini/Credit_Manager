from pandas import DataFrame, Period, read_sql, to_numeric
from decimal import Decimal
from typing import Union
from datetime import date
from sqlalchemy.orm import Session, joinedload

from src.database import SessionLocal
from src.database.models import SocioComercial, TasaYComision, EstadoComisionEnum, Credito, ESTADOS_PRE_APROBACION
from src.database.models.creditos.perfil_trans import PerfilTransaccional, ReglasPerfilTransaccional, TipoSueldo


def _estimate_pre_approval_cuota(credito: Credito) -> float:
    capital = float(credito.capital or 0.0)
    plazo = int(credito.plazo or 0)
    if capital <= 0 or plazo <= 0:
        return 0.0
    tna = float(credito.tna_c_iva or 0.0)
    tem = tna * 30.0 / 365.0
    if tem <= 0:
        return capital / plazo
    return capital * (tem / (1.0 - (1.0 + tem) ** (-plazo)))


def cuota_afectable(
    cuil: str,
    periodo: Union[Period, date],
    socio: Union[SocioComercial, int],
    db: Session | None = None,
    exclude_credito_id: int | None = None,
) -> tuple[float, float]:
    """
    Calcula la cuota afectable máxima disponible para un cliente y socio comercial dados,
    en un período específico, descontando la cuota estimada de solicitudes en trámite externo
    (CARGANDO, PENDIENTE_ANALISIS, OBSERVADO, ANALIZADO, FIRMADO sin cuotas) para evitar
    exceso de cupo por solicitudes simultáneas.
    """

    own_session = db is None
    if own_session:
        db = SessionLocal()

    socio_id = socio.id if hasattr(socio, 'id') else socio
    
    # Extraemos el date según el tipo de objeto que recibimos en `periodo`
    if hasattr(periodo, 'start_time'):
        periodo_val = periodo.start_time.date()
    elif hasattr(periodo, 'date'):
        periodo_val = periodo.date()
    else:
        periodo_val = periodo

    try:
        regla = db.query(ReglasPerfilTransaccional).filter(ReglasPerfilTransaccional.id_socio_comercial == socio_id).first()
        perfil = db.query(PerfilTransaccional).filter(
            PerfilTransaccional.cuil_cliente == cuil,
            PerfilTransaccional.periodo == periodo_val
        ).first()

        # Validación en caso de que no existan registros para no lanzar excepciones
        if not regla or not perfil:
            return 0.0, 0.0

        base = perfil.ingreso_neto if regla.sueldo_tipo == TipoSueldo.neto else perfil.ingreso_bruto

        base -= perfil.asignacion_familiar if regla.asignacion_familiar else Decimal('0')
        base -= perfil.horas_extras if regla.horas_extras else Decimal('0')
        base -= perfil.vacaciones if regla.vacaciones else Decimal('0')
        base -= perfil.otros if regla.otros else Decimal('0')

        if regla.descuentos_voluntarios:
            base -= perfil.descuentos_voluntarios
            cupo = base * regla.cupo
        else:
            cupo = base * regla.cupo
            cupo -= perfil.descuentos_voluntarios

        cupo_val = float(cupo)
        pre_approval_query = (
            db.query(Credito)
            .options(joinedload(Credito.cuotas))
            .filter(
                Credito.cliente_cuil == cuil,
                Credito.estado.in_(ESTADOS_PRE_APROBACION),
            )
        )
        if exclude_credito_id is not None:
            pre_approval_query = pre_approval_query.filter(Credito.id != exclude_credito_id)
        pre_approval_credits = pre_approval_query.all()
        cuota_comprometida = sum(
            _estimate_pre_approval_cuota(cred)
            for cred in pre_approval_credits
            if not cred.cuotas
        )
        cupo_disponible = max(0.0, cupo_val - cuota_comprometida)

        return float(base), float(cupo_disponible)
    
    finally:
        # Se asegura de cerrar la conexión solo si la función la creó
        if own_session:
            db.close()


def capital_neto_maximo(
    cuil: str,
    periodo: Union[Period, date],
    socio: Union[SocioComercial, int],
    db: Session | None = None,
    exclude_credito_id: int | None = None,
):
    _, cupo = cuota_afectable(cuil, periodo, socio, db=db, exclude_credito_id=exclude_credito_id)

    own_session = db is None
    if own_session:
        db = SessionLocal()
    socio_id = socio.id if hasattr(socio, 'id') else socio
    try:
        tasas = db.query(
            TasaYComision.id,
            TasaYComision.plazo,
            TasaYComision.gracia,
            TasaYComision.tna_c_iva,
            TasaYComision.gasto_1_porcentaje,
            TasaYComision.gasto_2_porcentaje,
            TasaYComision.porcentaje_sellado,
        ).filter(
            TasaYComision.socio_originador_id == socio_id,
            TasaYComision.estado == EstadoComisionEnum.ACTIVA
        )
        df = read_sql(tasas.statement, db.get_bind())
        if df.empty:
            return DataFrame(columns=["id", "plazo", "gracia", "tna_c_iva", "cap_neto_max"])

        for col in ["plazo", "tna_c_iva", "porcentaje_sellado", "gasto_1_porcentaje", "gasto_2_porcentaje"]:
            df[col] = to_numeric(df[col], errors="coerce").fillna(0.0)
        df["gracia"] = to_numeric(df["gracia"], errors="coerce").fillna(2).astype(int)

        df["tem"] = df["tna_c_iva"] * 30 / 365
        # Cuota = Capital_Bruto * factor_cuota
        df["factor_cuota"] = df["tem"] / (1 - (1 + df["tem"]) ** (-df["plazo"]))
        
        # Capital Bruto Max = Cupo / factor_cuota
        df["cap_bruto_max"] = cupo / df["factor_cuota"]
        
        # Capital Neto Max = Capital Bruto Max * (1 - gastos)
        gastos = (
            df["porcentaje_sellado"].clip(lower=0.0)
            + df["gasto_1_porcentaje"].clip(lower=0.0)
            + df["gasto_2_porcentaje"].clip(lower=0.0)
        )
        df["cap_neto_max"] = df["cap_bruto_max"] * (1 - gastos)
        
        df.sort_values(by=["plazo", "gracia"], inplace=True)

        regla = db.query(ReglasPerfilTransaccional).filter(ReglasPerfilTransaccional.id_socio_comercial == socio_id).first()
        if regla:
            df["cap_neto_max"] = df["cap_neto_max"].clip(upper=float(regla.cap_max))
            df = df[df["cap_neto_max"] >= float(regla.cap_min)]

    finally:
        if own_session:
            db.close()

    return df[["id", "plazo", "gracia", "tna_c_iva", "cap_neto_max"]]
