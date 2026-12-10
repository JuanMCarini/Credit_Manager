import { parseLocalDate } from './dates.js';

/**
 * Redondea un monto monetario a 2 decimales y evita -0 / ruido de punto flotante.
 */
export const roundMoney = (val) => {
  const num = Number(val || 0);
  if (!Number.isFinite(num) || Math.abs(num) < 0.005) return 0;
  return Number(num.toFixed(2));
};

/**
 * Retorna el signo multiplicador (+1 / -1) según el tipo de movimiento de deuda.
 */
export const getMontoMultiplier = (tipo) => {
  switch (tipo) {
    case 'Suscripción':
      return 1;
    case 'Renovación suscripción':
      return 1;
    case 'Rescate':
      return -1;
    case 'Renovación rescate':
      return -1;
    case 'Vencimiento':
      return -1;
    case 'Retiro de intereses':
      return -1;
    default:
      return 1;
  }
};

/**
 * Formatea la lista de titulares de una cuenta o movimiento para exportación.
 */
export const formatTitulares = (titulares, emptyFallback = '') => {
  if (Array.isArray(titulares) && titulares.length > 0) {
    return titulares
      .map((t) => `${t.inversor_razon_social} (CUIT: ${t.inversor_cuit})`)
      .join(' | ');
  }
  return emptyFallback;
};

export const INVERSORES_EXPORT_COLUMNS = [
  { key: 'id', label: 'ID' },
  { key: 'cuit', label: 'CUIT' },
  { key: 'razon_social', label: 'Razón Social' },
  { key: 'domicilio_legal', label: 'Domicilio Legal' },
  { key: 'mail', label: 'Email' },
  { key: 'telefono', label: 'Teléfono' },
  { key: 'nombre_banco', label: 'Banco' },
  { key: 'nro_cuenta_bancaria', label: 'Nro. Cuenta Bancaria' },
  { key: 'cbu', label: 'CBU' },
  { key: 'activo', label: 'Estado', format: (val) => (val ? 'Activo' : 'Inactivo') },
];

export const CUENTAS_COMITENTES_EXPORT_COLUMNS = [
  { key: 'id', label: 'ID Interno' },
  { key: 'id_externo', label: 'ID Externo' },
  { key: 'conjunta', label: 'Tipo', format: (val) => (val ? 'Conjunta' : 'Indistinta') },
  {
    key: 'titulares',
    label: 'Titulares (Inversores)',
    format: (val) => formatTitulares(val, 'Sin titulares asignados'),
  },
  {
    key: 'created_at',
    label: 'Fecha de Alta',
    format: (val) => (val ? new Date(val) : ''),
  },
];

export const SERIES_DEUDA_EXPORT_COLUMNS = [
  { key: 'id', label: 'ID' },
  { key: 'name', label: 'Nombre' },
  { key: 'fecha_suscripcion', label: 'Fecha de Susc.' },
  {
    key: 'computedTnaPct',
    label: 'TNA (%)',
    format: (_, row) => Number(((row.tna || 0) * 100).toFixed(2)),
  },
  { key: 'plazo', label: 'Plazo (días)' },
  { key: 'fecha_vencimiento', label: 'Fecha Venc.' },
  { key: 'computedCapital', label: 'Capital', format: (val) => roundMoney(val) },
  { key: 'computedInteres', label: 'Interés', format: (val) => roundMoney(val) },
  { key: 'computedTotal', label: 'Total', format: (val) => roundMoney(val) },
  { key: 'computedInteresMensual', label: 'Int. Mensual', format: (val) => roundMoney(val) },
  { key: 'computedInteresDevengado', label: 'Int. Devengado', format: (val) => roundMoney(val) },
  { key: 'computedInteresADevengar', label: 'Int. a Devengar', format: (val) => roundMoney(val) },
  { key: 'computedCapitalMasDevengado', label: 'Cap. + Int. Dev.', format: (val) => roundMoney(val) },
  {
    key: 'comision',
    label: 'Comisión',
    format: (val, row) => (val ? (row.comisiones?.length > 0 ? `Sí (${row.comisiones.length})` : 'Sí') : 'No'),
  },
];

export const MOVIMIENTOS_DEUDA_EXPORT_COLUMNS = [
  { key: 'id', label: 'ID' },
  {
    key: 'fecha',
    label: 'Fecha',
    format: (val) => (val ? parseLocalDate(val) : ''),
  },
  {
    key: 'cuenta',
    label: 'Cuenta (Externa)',
    format: (_, m) =>
      m.cuenta_externo
        ? `${m.cuenta_externo} (ID ${m.id_cuenta_comitente})`
        : `ID ${m.id_cuenta_comitente}`,
  },
  {
    key: 'titulares',
    label: 'Inversores',
    format: (val) => formatTitulares(val, ''),
  },
  {
    key: 'serie',
    label: 'Serie',
    format: (_, m) =>
      m.tipo_movimiento === 'Renovación rescate' && m.id_serie_destino
        ? `${m.serie_name || `ID ${m.id_serie}`} -> ${m.serie_destino_name || `ID ${m.id_serie_destino}`}`
        : m.serie_name || `ID ${m.id_serie}`,
  },
  { key: 'tipo_movimiento', label: 'Tipo de Movimiento' },
  {
    key: 'monto',
    label: 'Monto',
    format: (val, m) => roundMoney(Number(val || 0) * getMontoMultiplier(m.tipo_movimiento)),
  },
  { key: 'observaciones', label: 'Observaciones' },
];
