import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FilterX,
  Maximize2,
  Minimize2,
  Search,
  X,
} from 'lucide-react';
import ExportExcelButton from './ExportExcelButton';

const formatCurrency = (val) => {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return '$ 0,00';
  const num = Number(val);
  if (Math.abs(num) < 0.005) return '$ 0,00';
  return new Intl.NumberFormat('es-AR', {
    style: 'currency',
    currency: 'ARS',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(num);
};

const toStatusClass = (val) =>
  `status-badge status-${String(val || '').toLowerCase().replace(/ /g, '-')}`;

const SHORT_TIPO_LABELS = {
  'BONIFICACION POR CANCELACION ANTICIPADA': 'BONIF. CA',
  'CANCELACION ANTICIPADA': 'CANCEL. ANT.',
  'CUOTA NO COMPRADA': 'NO COMPRADA',
};

const SHORT_ESTADO_LABELS = {
  PENDIENTE: 'PEND.',
  MOROSA: 'MOR.',
  CANCELADA: 'CANC.',
  INCOBRABLE: 'INCOB.',
  'NO COMPRADA': 'NO COMP.',
  'NUEVO PENALTY': 'NUEVO',
};

const shortTipoLabel = (tipo) => SHORT_TIPO_LABELS[tipo] || tipo;
const shortEstadoLabel = (est) => SHORT_ESTADO_LABELS[est] || est;

const getInitialTab = (data) => {
  if (!data) return 'detalle';
  if (data.modalidad === 'MASIVA' && data.errores?.length > 0) return 'errores';
  if (data.modalidad === 'RECURSO' && data.recurso_info?.vencimientos_cubiertos?.length > 0) {
    return 'vencimientos';
  }
  return 'detalle';
};

const MODAL_TITLES = {
  INDIVIDUAL: 'Vista Previa: Cobranza Individual',
  MASIVA: 'Vista Previa: Cobranza Masiva por Lote',
  RECURSO: 'Vista Previa: Cobranza con Recurso',
};

const mapRowsForExcel = (rows, modalidad) =>
  rows.map((f) => ({
    ...(modalidad === 'MASIVA'
      ? { 'Identificador Origen': f.identificador_origen || '-' }
      : {}),
    'ID Crédito': f.credito_id || (f.credito_origen_id ? `PEN (${f.credito_origen_id})` : '-'),
    'ID Externo': f.id_externo || '-',
    'CUIL Cliente': f.cliente_cuil || '-',
    'Nombre Cliente': f.cliente_nombre || '-',
    'Nro. Cuota': f.nro_cuota,
    'Fecha Vencimiento': f.fecha_vencimiento || '-',
    'Fecha Cobro': f.fecha_pago || '-',
    'Tipo Cobranza': f.tipo_cobranza,
    Capital: f.capital,
    Interés: f.interes,
    IVA: f.iva,
    Total: f.total,
    'Saldo Anterior': f.saldo_anterior_cuota,
    'Saldo Restante': f.saldo_restante_cuota,
    'Estado Anterior': f.estado_anterior_cuota,
    'Estado Resultante': f.estado_resultante_cuota,
  }));

const CobranzaPreviewModal = ({
  previewData,
  onConfirm,
  onBack,
  onClose,
  isLoadingConfirm = false,
  confirmError = '',
}) => {
  const [isModalMaximized, setIsModalMaximized] = useState(false);
  const [showSummary, setShowSummary] = useState(true);
  const [activeTab, setActiveTab] = useState(() => getInitialTab(previewData));
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedTipo, setSelectedTipo] = useState('TODOS');

  useEffect(() => {
    setActiveTab(getInitialTab(previewData));
    setSearchTerm('');
    setSelectedTipo('TODOS');
    setShowSummary(true);
  }, [previewData]);

  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.key === 'Escape' && !isLoadingConfirm) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isLoadingConfirm, onClose]);

  const modalidad = previewData?.modalidad || 'INDIVIDUAL';
  const parametros = previewData?.parametros || {};
  const resumen = useMemo(() => previewData?.resumen || {}, [previewData]);
  const recursoInfo = previewData?.recurso_info || null;
  const filas = useMemo(() => previewData?.filas || [], [previewData]);
  const errores = useMemo(() => previewData?.errores || [], [previewData]);
  const advertencias = useMemo(() => previewData?.advertencias || [], [previewData]);
  const porTipoEntries = useMemo(
    () => Object.entries(resumen?.por_tipo || {}),
    [resumen]
  );

  const singleClientInfo = useMemo(() => {
    if (modalidad !== 'INDIVIDUAL' || (resumen.cantidad_clientes_afectados || 0) > 1) {
      return null;
    }
    const firstWithClient = filas.find((f) => f.cliente_nombre || f.cliente_cuil);
    if (!firstWithClient) return null;
    return {
      nombre: firstWithClient.cliente_nombre,
      cuil: firstWithClient.cliente_cuil,
    };
  }, [filas, modalidad, resumen.cantidad_clientes_afectados]);

  const showClientColumn = !singleClientInfo;
  const baseColsBeforeAmounts =
    4 + (modalidad === 'MASIVA' ? 1 : 0) + (showClientColumn ? 1 : 0);

  const tiposDisponibles = useMemo(
    () => Array.from(new Set(filas.map((f) => f.tipo_cobranza).filter(Boolean))),
    [filas]
  );

  const filteredFilas = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    return filas.filter((f) => {
      if (selectedTipo !== 'TODOS' && f.tipo_cobranza !== selectedTipo) {
        return false;
      }
      if (!term) return true;
      const fields = [
        f.credito_id,
        f.credito_origen_id,
        f.id_externo,
        f.cliente_cuil,
        f.cliente_nombre,
        f.identificador_origen,
        f.tipo_cobranza,
        f.nro_cuota,
      ];
      return fields.some((val) =>
        String(val || '')
          .toLowerCase()
          .includes(term)
      );
    });
  }, [filas, searchTerm, selectedTipo]);

  const filteredTotals = useMemo(
    () =>
      filteredFilas.reduce(
        (acc, f) => ({
          capital: acc.capital + Number(f.capital || 0),
          interes: acc.interes + Number(f.interes || 0),
          iva: acc.iva + Number(f.iva || 0),
          total: acc.total + Number(f.total || 0),
        }),
        { capital: 0, interes: 0, iva: 0, total: 0 }
      ),
    [filteredFilas]
  );

  const exportAllData = useMemo(
    () => mapRowsForExcel(filas, modalidad),
    [filas, modalidad]
  );
  const exportFilteredData = useMemo(
    () => mapRowsForExcel(filteredFilas, modalidad),
    [filteredFilas, modalidad]
  );

  const exportErroresData = useMemo(
    () =>
      errores.map((err) => ({
        Identificador: err.identificador_val,
        Monto: err.monto,
        'Motivo del Error': err.motivo,
      })),
    [errores]
  );

  const exportVencimientosData = useMemo(
    () =>
      (recursoInfo?.vencimientos_cubiertos || []).map((v) => ({
        'Fecha Vencimiento': v.fecha_vencimiento,
        'Cantidad Cuotas': v.cantidad_cuotas,
        Capital: v.capital,
        Interés: v.interes,
        IVA: v.iva,
        Total: v.total,
      })),
    [recursoInfo]
  );

  if (!previewData) return null;

  const getTabButtonStyle = (isActive) =>
    isActive
      ? {
          padding: '6px 12px',
          fontSize: '12px',
          background: 'var(--accent-primary)',
          borderColor: 'var(--accent-primary)',
          color: '#fff',
        }
      : {
          padding: '6px 12px',
          fontSize: '12px',
        };

  return (
    <div
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        backgroundColor: 'rgba(0,0,0,0.75)',
        backdropFilter: 'blur(6px)',
        zIndex: 1100,
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'center',
        padding: isModalMaximized ? 0 : '12px',
      }}
    >
      <div
        className="glass-panel"
        style={{
          width: isModalMaximized ? '100vw' : '96vw',
          maxWidth: isModalMaximized ? '100vw' : '1560px',
          height: isModalMaximized ? '100vh' : '94vh',
          borderRadius: isModalMaximized ? 0 : 'var(--radius-lg)',
          display: 'flex',
          flexDirection: 'column',
          position: 'relative',
          overflow: 'hidden',
          boxShadow: '0 20px 60px rgba(0,0,0,0.6)',
        }}
      >
        {/* Header compacto */}
        <div
          style={{
            padding: '10px 20px',
            borderBottom: '1px solid var(--border-color)',
            flexShrink: 0,
          }}
        >
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '12px',
              marginBottom: '6px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
              <h3 style={{ margin: 0, fontFamily: 'var(--font-heading)', fontSize: '1.05rem' }}>
                {MODAL_TITLES[modalidad] || 'Vista Previa de Cobranza'}
              </h3>
              <span
                style={{
                  backgroundColor: 'rgba(59, 130, 246, 0.15)',
                  color: 'var(--accent-primary)',
                  border: '1px solid rgba(59, 130, 246, 0.3)',
                  padding: '2px 9px',
                  borderRadius: '12px',
                  fontSize: '11px',
                  fontWeight: '600',
                }}
              >
                Verificación Previa (Sin Impactar en BD)
              </span>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
              <button
                type="button"
                onClick={() => setShowSummary((prev) => !prev)}
                className="btn-secondary"
                style={{ padding: '5px 10px', borderRadius: '6px', fontSize: '12px' }}
                title={showSummary ? 'Ocultar resumen superior' : 'Mostrar resumen superior'}
              >
                {showSummary ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                {showSummary ? 'Ocultar resumen' : 'Mostrar resumen'}
              </button>
              <button
                type="button"
                onClick={() => setIsModalMaximized((prev) => !prev)}
                className="btn-secondary"
                style={{ padding: '6px 10px', borderRadius: '6px' }}
                title={isModalMaximized ? 'Restaurar ventana' : 'Pantalla completa'}
              >
                {isModalMaximized ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
              </button>
              <button
                type="button"
                onClick={onClose}
                disabled={isLoadingConfirm}
                className="btn-secondary"
                style={{ padding: '6px 10px', borderRadius: '6px' }}
                title="Cerrar"
              >
                <X size={16} />
              </button>
            </div>
          </div>

          {/* Banda compacta de metadatos */}
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: '4px 14px',
              fontSize: '11.5px',
              color: 'var(--text-secondary)',
            }}
          >
            <span>
              Identificador: <strong style={{ color: 'var(--text-primary)' }}>{parametros.identificador || '-'}</strong>
            </span>
            {modalidad === 'MASIVA' ? (
              <span>
                Archivo: <strong style={{ color: 'var(--text-primary)' }}>{parametros.filename || '-'}</strong>{' '}
                <span>
                  (Col. {parametros.id_column || 'A'} / {parametros.amount_column || 'B'})
                </span>
              </span>
            ) : (
              <span>
                Valor: <strong style={{ color: 'var(--text-primary)' }}>{parametros.id_val || '-'}</strong>
              </span>
            )}
            {singleClientInfo && (
              <span>
                Cliente:{' '}
                <strong style={{ color: 'var(--text-primary)' }}>
                  {singleClientInfo.nombre || '-'}
                  {singleClientInfo.cuil ? ` (${singleClientInfo.cuil})` : ''}
                </strong>
              </span>
            )}
            <span>
              Cobro: <strong style={{ color: 'var(--text-primary)' }}>{parametros.fecha_pago || '-'}</strong>
            </span>
            {parametros.fecha_corte && (
              <span>
                Corte/Vto: <strong style={{ color: 'var(--text-primary)' }}>{parametros.fecha_corte}</strong>
              </span>
            )}
            <span>
              Tipo:{' '}
              <strong style={{ color: 'var(--text-primary)' }}>
                {parametros.tipo_cobranza || (parametros.anticipada ? 'CANCELACION ANTICIPADA' : 'COMUN')}
              </strong>
            </span>
          </div>
        </div>

        {/* Cuerpo principal con scroll seguro en pantallas pequeñas */}
        <div
          style={{
            flex: 1,
            minHeight: 0,
            overflowY: 'auto',
            padding: '10px 20px',
            display: 'flex',
            flexDirection: 'column',
            gap: '8px',
          }}
        >
          {/* Resumen colapsable (banners, KPIs y bloque recurso) */}
          {showSummary && (
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: '6px',
                flexShrink: 0,
              }}
            >
              {errores.length > 0 && (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    padding: '6px 10px',
                    borderRadius: '6px',
                    backgroundColor: 'rgba(239, 68, 68, 0.12)',
                    border: '1px solid rgba(239, 68, 68, 0.35)',
                    color: '#fca5a5',
                    fontSize: '11.5px',
                  }}
                >
                  <AlertCircle size={15} style={{ flexShrink: 0, color: 'var(--error)' }} />
                  <span>
                    <strong>{errores.length} fila(s) con error:</strong> confirmación bloqueada hasta
                    corregir los registros en <strong>Errores / Problemas</strong>.
                  </span>
                </div>
              )}

              {advertencias.length > 0 && (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    padding: '6px 10px',
                    borderRadius: '6px',
                    backgroundColor: 'rgba(245, 158, 11, 0.12)',
                    border: '1px solid rgba(245, 158, 11, 0.3)',
                    color: '#fde68a',
                    fontSize: '11.5px',
                  }}
                >
                  <AlertTriangle size={15} style={{ flexShrink: 0, color: 'var(--warning)' }} />
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '2px 12px' }}>
                    {advertencias.map((adv, i) => (
                      <span key={i}>• {adv}</span>
                    ))}
                  </div>
                </div>
              )}

              {confirmError && (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    padding: '6px 10px',
                    borderRadius: '6px',
                    backgroundColor: 'rgba(239, 68, 68, 0.15)',
                    border: '1px solid rgba(239, 68, 68, 0.4)',
                    color: '#fecaca',
                    fontSize: '11.5px',
                  }}
                >
                  <AlertCircle size={15} style={{ flexShrink: 0, color: 'var(--error)' }} />
                  <span>
                    <strong>Error al confirmar:</strong> {confirmError}
                  </span>
                </div>
              )}

              {/* Strip KPI en 1 fila compacta */}
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(115px, 1fr))',
                  gap: '6px',
                }}
              >
                <div
                  style={{
                    padding: '5px 9px',
                    borderRadius: '6px',
                    backgroundColor: 'rgba(255,255,255,0.04)',
                    border: '1px solid var(--border-color)',
                  }}
                >
                  <div style={{ fontSize: '9.5px', color: 'var(--text-secondary)', textTransform: 'uppercase', fontWeight: '600' }}>
                    Ingresado
                  </div>
                  <div style={{ fontSize: '13.5px', fontWeight: '700' }}>
                    {formatCurrency(resumen.monto_ingresado)}
                  </div>
                </div>

                <div
                  style={{
                    padding: '5px 9px',
                    borderRadius: '6px',
                    backgroundColor: 'rgba(255,255,255,0.04)',
                    border: '1px solid var(--border-color)',
                  }}
                >
                  <div style={{ fontSize: '9.5px', color: 'var(--text-secondary)', textTransform: 'uppercase', fontWeight: '600' }}>
                    Capital
                  </div>
                  <div style={{ fontSize: '13.5px', fontWeight: '700' }}>
                    {formatCurrency(resumen.total_capital)}
                  </div>
                </div>

                <div
                  style={{
                    padding: '5px 9px',
                    borderRadius: '6px',
                    backgroundColor: 'rgba(255,255,255,0.04)',
                    border: '1px solid var(--border-color)',
                  }}
                >
                  <div style={{ fontSize: '9.5px', color: 'var(--text-secondary)', textTransform: 'uppercase', fontWeight: '600' }}>
                    Interés
                  </div>
                  <div style={{ fontSize: '13.5px', fontWeight: '700' }}>
                    {formatCurrency(resumen.total_interes)}
                  </div>
                </div>

                <div
                  style={{
                    padding: '5px 9px',
                    borderRadius: '6px',
                    backgroundColor: 'rgba(255,255,255,0.04)',
                    border: '1px solid var(--border-color)',
                  }}
                >
                  <div style={{ fontSize: '9.5px', color: 'var(--text-secondary)', textTransform: 'uppercase', fontWeight: '600' }}>
                    IVA
                  </div>
                  <div style={{ fontSize: '13.5px', fontWeight: '700' }}>
                    {formatCurrency(resumen.total_iva)}
                  </div>
                </div>

                <div
                  style={{
                    padding: '5px 9px',
                    borderRadius: '6px',
                    backgroundColor: 'rgba(59, 130, 246, 0.1)',
                    border: '1px solid rgba(59, 130, 246, 0.35)',
                  }}
                >
                  <div style={{ fontSize: '9.5px', color: 'var(--accent-primary)', textTransform: 'uppercase', fontWeight: '700' }}>
                    Total Cobranzas
                  </div>
                  <div style={{ fontSize: '13.5px', fontWeight: '700', color: 'var(--accent-primary)' }}>
                    {formatCurrency(resumen.total_cobranzas)}
                  </div>
                </div>

                <div
                  style={{
                    padding: '5px 9px',
                    borderRadius: '6px',
                    backgroundColor: 'rgba(255,255,255,0.04)',
                    border: '1px solid var(--border-color)',
                  }}
                >
                  <div style={{ fontSize: '9.5px', color: 'var(--text-secondary)', textTransform: 'uppercase', fontWeight: '600' }}>
                    Alcance
                  </div>
                  <div style={{ fontSize: '12.5px', fontWeight: '700', whiteSpace: 'nowrap' }}>
                    {resumen.cantidad_cuotas_afectadas || 0} ctas{' '}
                    <span style={{ fontSize: '10.5px', fontWeight: '400', color: 'var(--text-secondary)' }}>
                      ({resumen.cuotas_a_cancelar || 0}c/{resumen.cuotas_pago_parcial || 0}p ·{' '}
                      {resumen.cantidad_creditos_afectados || 0} cr)
                    </span>
                  </div>
                </div>

                {(resumen.cantidad_penalties_nuevos || 0) > 0 && (
                  <div
                    style={{
                      padding: '5px 9px',
                      borderRadius: '6px',
                      backgroundColor: 'rgba(239, 68, 68, 0.08)',
                      border: '1px solid rgba(239, 68, 68, 0.25)',
                    }}
                  >
                    <div style={{ fontSize: '9.5px', color: '#f87171', textTransform: 'uppercase', fontWeight: '600' }}>
                      Penalties ({resumen.cantidad_penalties_nuevos})
                    </div>
                    <div style={{ fontSize: '13.5px', fontWeight: '700', color: '#f87171' }}>
                      {formatCurrency(resumen.monto_penalties_nuevos)}
                    </div>
                  </div>
                )}

                {(resumen.cantidad_bonificaciones_ca || 0) > 0 && (
                  <div
                    style={{
                      padding: '5px 9px',
                      borderRadius: '6px',
                      backgroundColor: 'rgba(245, 158, 11, 0.08)',
                      border: '1px solid rgba(245, 158, 11, 0.25)',
                    }}
                  >
                    <div style={{ fontSize: '9.5px', color: '#fbbf24', textTransform: 'uppercase', fontWeight: '600' }}>
                      Bonif. CA ({resumen.cantidad_bonificaciones_ca})
                    </div>
                    <div style={{ fontSize: '13.5px', fontWeight: '700', color: '#fbbf24' }}>
                      {formatCurrency(resumen.monto_bonificaciones_ca)}
                    </div>
                  </div>
                )}

                {(resumen.cantidad_ajustes_redondeo || 0) > 0 && (
                  <div
                    style={{
                      padding: '5px 9px',
                      borderRadius: '6px',
                      backgroundColor: 'rgba(249, 115, 22, 0.08)',
                      border: '1px solid rgba(249, 115, 22, 0.25)',
                    }}
                  >
                    <div style={{ fontSize: '9.5px', color: '#fb923c', textTransform: 'uppercase', fontWeight: '600' }}>
                      Ajustes ({resumen.cantidad_ajustes_redondeo})
                    </div>
                    <div style={{ fontSize: '13.5px', fontWeight: '700', color: '#fb923c' }}>
                      {formatCurrency(resumen.monto_ajustes_redondeo)}
                    </div>
                  </div>
                )}
              </div>

              {/* Bloque financiero de anticipos para RECURSO */}
              {modalidad === 'RECURSO' && recursoInfo && (
                <div
                  style={{
                    padding: '6px 10px',
                    borderRadius: '6px',
                    backgroundColor: 'rgba(20, 184, 166, 0.08)',
                    border: '1px solid rgba(20, 184, 166, 0.25)',
                    fontSize: '11.5px',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      justifyContent: 'space-between',
                      gap: '4px 12px',
                    }}
                  >
                    <span>
                      Socio:{' '}
                      <strong>
                        {recursoInfo.socio_razon_social || '-'} ({recursoInfo.socio_cuit || '-'})
                      </strong>
                      {recursoInfo.cartera_nombre && (
                        <>
                          {' '}
                          | Cartera: <strong>{recursoInfo.cartera_nombre}</strong>
                        </>
                      )}
                    </span>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 12px' }}>
                      <span>
                        Ant. Previos: <strong>{formatCurrency(recursoInfo.anticipos_previos)}</strong>
                      </span>
                      <span>
                        Pool: <strong>{formatCurrency(recursoInfo.monto_disponible)}</strong>
                      </span>
                      <span>
                        Aplicado: <strong>{formatCurrency(recursoInfo.total_aplicado_cuotas)}</strong>
                      </span>
                      <span>
                        {recursoInfo.sobrante < 0 ? 'Consumo Ant.:' : 'Excedente:'}{' '}
                        <strong
                          style={{
                            color:
                              recursoInfo.sobrante < 0
                                ? 'var(--warning)'
                                : 'var(--accent-secondary)',
                          }}
                        >
                          {formatCurrency(Math.abs(recursoInfo.sobrante))}
                        </strong>
                      </span>
                      <span>
                        Nuevo Saldo Ant.:{' '}
                        <strong style={{ color: 'var(--accent-primary)' }}>
                          {formatCurrency(recursoInfo.anticipos_actualizado)}
                        </strong>
                      </span>
                    </div>
                  </div>
                  {recursoInfo.proximo_vencimiento_no_cubierto && (
                    <div style={{ color: 'var(--text-secondary)', fontSize: '11px', marginTop: '2px' }}>
                      Próx. vto pendiente:{' '}
                      <strong>{recursoInfo.proximo_vencimiento_no_cubierto.fecha_vencimiento}</strong> —
                      Req:{' '}
                      <strong>
                        {formatCurrency(recursoInfo.proximo_vencimiento_no_cubierto.total_requerido)}
                      </strong>{' '}
                      | Faltante tras saldo:{' '}
                      <strong style={{ color: 'var(--warning)' }}>
                        {formatCurrency(recursoInfo.proximo_vencimiento_no_cubierto.faltante)}
                      </strong>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Sección de Pestañas + Toolbar + Tabla con altura mínima garantizada */}
          <div
            style={{
              flex: '1 1 320px',
              minHeight: '320px',
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
            }}
          >
            {/* Fila unificada de pestañas y herramientas de detalle */}
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '8px',
                flexWrap: 'wrap',
                marginBottom: '6px',
                flexShrink: 0,
              }}
            >
              <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setActiveTab('detalle')}
                  style={getTabButtonStyle(activeTab === 'detalle')}
                >
                  Detalle de Cuotas ({filas.length})
                </button>

                {porTipoEntries.length > 0 && (
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => setActiveTab('tipos')}
                    style={getTabButtonStyle(activeTab === 'tipos')}
                  >
                    Resumen por Tipo ({porTipoEntries.length})
                  </button>
                )}

                {modalidad === 'RECURSO' && recursoInfo && (
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => setActiveTab('vencimientos')}
                    style={getTabButtonStyle(activeTab === 'vencimientos')}
                  >
                    Por Vencimiento ({recursoInfo.vencimientos_cubiertos?.length || 0})
                  </button>
                )}

                {modalidad === 'MASIVA' && errores.length > 0 && (
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => setActiveTab('errores')}
                    style={{
                      ...getTabButtonStyle(activeTab === 'errores'),
                      ...(activeTab !== 'errores'
                        ? { color: '#f87171', borderColor: 'rgba(239, 68, 68, 0.45)' }
                        : {}),
                    }}
                  >
                    Errores / Problemas ({errores.length})
                  </button>
                )}
              </div>

              {activeTab === 'detalle' && (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    flexWrap: 'wrap',
                    justifyContent: 'flex-end',
                  }}
                >
                  <div style={{ position: 'relative', width: '200px' }}>
                    <Search
                      size={13}
                      style={{
                        position: 'absolute',
                        left: '9px',
                        top: '50%',
                        transform: 'translateY(-50%)',
                        color: 'var(--text-muted)',
                      }}
                    />
                    <input
                      type="text"
                      placeholder="Buscar crédito, cuota..."
                      value={searchTerm}
                      onChange={(e) => setSearchTerm(e.target.value)}
                      style={{ paddingLeft: '28px', height: '30px', fontSize: '12px' }}
                    />
                  </div>

                  {tiposDisponibles.length > 1 && (
                    <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="btn-secondary"
                        onClick={() => setSelectedTipo('TODOS')}
                        style={{
                          padding: '4px 9px',
                          fontSize: '11px',
                          ...(selectedTipo === 'TODOS'
                            ? {
                                background: 'var(--accent-primary)',
                                borderColor: 'var(--accent-primary)',
                                color: '#fff',
                              }
                            : {}),
                        }}
                      >
                        Todos ({filas.length})
                      </button>
                      {tiposDisponibles.map((t) => (
                        <button
                          key={t}
                          type="button"
                          className="btn-secondary"
                          title={t}
                          onClick={() => setSelectedTipo(t)}
                          style={{
                            padding: '4px 9px',
                            fontSize: '11px',
                            ...(selectedTipo === t
                              ? {
                                  background: 'var(--accent-primary)',
                                  borderColor: 'var(--accent-primary)',
                                  color: '#fff',
                                }
                              : {}),
                          }}
                        >
                          {shortTipoLabel(t)}
                        </button>
                      ))}
                    </div>
                  )}

                  {(searchTerm || selectedTipo !== 'TODOS') && (
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => {
                        setSearchTerm('');
                        setSelectedTipo('TODOS');
                      }}
                      style={{ padding: '4px 9px', fontSize: '11px' }}
                    >
                      <FilterX size={13} /> Limpiar
                    </button>
                  )}

                  <ExportExcelButton
                    data={exportAllData}
                    filteredData={exportFilteredData}
                    filename={`preview_cobranza_${modalidad.toLowerCase()}`}
                  />
                </div>
              )}

              {activeTab === 'vencimientos' && recursoInfo && (
                <ExportExcelButton
                  data={exportVencimientosData}
                  filteredData={exportVencimientosData}
                  filename="preview_recurso_vencimientos"
                />
              )}

              {activeTab === 'errores' && modalidad === 'MASIVA' && (
                <ExportExcelButton
                  data={exportErroresData}
                  filteredData={exportErroresData}
                  filename="preview_cobranza_masiva_errores"
                />
              )}
            </div>

            {/* Contenido de la pestaña activa */}
            {activeTab === 'detalle' && (
              <div
                className="table-responsive"
                style={{ flex: 1, minHeight: '250px', maxHeight: 'none' }}
              >
                <table
                  className="data-table compact cobranza-preview-table"
                  style={{ width: '100%' }}
                >
                  <thead>
                    <tr>
                      {modalidad === 'MASIVA' && <th style={{ textAlign: 'left' }}>Ident.</th>}
                      <th style={{ textAlign: 'left' }}>Crédito</th>
                      {showClientColumn && <th style={{ textAlign: 'left' }}>Cliente / CUIL</th>}
                      <th>Cuota</th>
                      <th>Vencimiento</th>
                      <th>Tipo</th>
                      <th style={{ textAlign: 'right' }}>Capital</th>
                      <th style={{ textAlign: 'right' }}>Interés</th>
                      <th style={{ textAlign: 'right' }}>IVA</th>
                      <th style={{ textAlign: 'right' }}>Total</th>
                      <th style={{ textAlign: 'right' }}>Saldo Ant.</th>
                      <th style={{ textAlign: 'right' }}>Saldo Rest.</th>
                      <th>Estado</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredFilas.length === 0 ? (
                      <tr>
                        <td colSpan={baseColsBeforeAmounts + 7} className="empty-state">
                          No hay cobranzas simuladas para mostrar con los filtros actuales.
                        </td>
                      </tr>
                    ) : (
                      filteredFilas.map((f, idx) => (
                        <tr key={`${f.cuota_id || 'pen'}-${idx}`}>
                          {modalidad === 'MASIVA' && (
                            <td style={{ textAlign: 'left', fontWeight: '600', whiteSpace: 'nowrap' }}>
                              {f.identificador_origen || '-'}
                            </td>
                          )}
                          <td style={{ textAlign: 'left', whiteSpace: 'nowrap' }}>
                            {f.credito_id ? (
                              <>
                                <strong>#{f.credito_id}</strong>
                                {f.id_externo && (
                                  <span style={{ color: 'var(--text-secondary)', fontSize: '10.5px', marginLeft: '4px' }}>
                                    ({f.id_externo})
                                  </span>
                                )}
                              </>
                            ) : (
                              <span>
                                <strong>{f.id_externo || 'PEN'}</strong>
                                {f.credito_origen_id && (
                                  <span style={{ color: 'var(--text-secondary)', fontSize: '10.5px', marginLeft: '4px' }}>
                                    (#{f.credito_origen_id})
                                  </span>
                                )}
                              </span>
                            )}
                          </td>
                          {showClientColumn && (
                            <td
                              style={{
                                textAlign: 'left',
                                maxWidth: '170px',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                              }}
                              title={`${f.cliente_nombre || '-'}${f.cliente_cuil ? ` (${f.cliente_cuil})` : ''}`}
                            >
                              <span style={{ fontWeight: '500' }}>{f.cliente_nombre || '-'}</span>
                              {f.cliente_cuil && (
                                <span style={{ color: 'var(--text-secondary)', fontSize: '10.5px', marginLeft: '4px' }}>
                                  ({f.cliente_cuil})
                                </span>
                              )}
                            </td>
                          )}
                          <td style={{ textAlign: 'center' }}>{f.nro_cuota}</td>
                          <td style={{ textAlign: 'center', whiteSpace: 'nowrap' }}>
                            {f.fecha_vencimiento || '-'}
                          </td>
                          <td style={{ textAlign: 'center', whiteSpace: 'nowrap' }}>
                            <span
                              className={toStatusClass(f.tipo_cobranza)}
                              title={f.tipo_cobranza}
                            >
                              {shortTipoLabel(f.tipo_cobranza)}
                            </span>
                          </td>
                          <td>{formatCurrency(f.capital)}</td>
                          <td>{formatCurrency(f.interes)}</td>
                          <td>{formatCurrency(f.iva)}</td>
                          <td style={{ fontWeight: '700', color: 'var(--accent-primary)' }}>
                            {formatCurrency(f.total)}
                          </td>
                          <td>{formatCurrency(f.saldo_anterior_cuota)}</td>
                          <td>{formatCurrency(f.saldo_restante_cuota)}</td>
                          <td
                            style={{ textAlign: 'center', whiteSpace: 'nowrap' }}
                            title={`${f.estado_anterior_cuota} → ${f.estado_resultante_cuota}`}
                          >
                            <span style={{ fontSize: '10.5px', color: 'var(--text-secondary)' }}>
                              {shortEstadoLabel(f.estado_anterior_cuota)} →{' '}
                            </span>
                            <span className={toStatusClass(f.estado_resultante_cuota)}>
                              {f.estado_resultante_cuota}
                            </span>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td colSpan={baseColsBeforeAmounts} style={{ textAlign: 'right' }}>
                        TOTALES ({filteredFilas.length} filas):
                      </td>
                      <td>{formatCurrency(filteredTotals.capital)}</td>
                      <td>{formatCurrency(filteredTotals.interes)}</td>
                      <td>{formatCurrency(filteredTotals.iva)}</td>
                      <td style={{ color: 'var(--accent-primary)' }}>
                        {formatCurrency(filteredTotals.total)}
                      </td>
                      <td colSpan={3}></td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}

            {activeTab === 'tipos' && (
              <div
                className="table-responsive"
                style={{ flex: 1, minHeight: '250px', maxHeight: 'none' }}
              >
                <table
                  className="data-table compact cobranza-preview-table"
                  style={{ width: '100%' }}
                >
                  <thead>
                    <tr>
                      <th style={{ textAlign: 'left' }}>Tipo de Cobranza</th>
                      <th style={{ textAlign: 'center' }}>Filas</th>
                      <th style={{ textAlign: 'right' }}>Capital</th>
                      <th style={{ textAlign: 'right' }}>Interés</th>
                      <th style={{ textAlign: 'right' }}>IVA</th>
                      <th style={{ textAlign: 'right' }}>Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {porTipoEntries.map(([tipo, vals]) => (
                      <tr key={tipo}>
                        <td style={{ textAlign: 'left' }}>
                          <span className={toStatusClass(tipo)}>{tipo}</span>
                        </td>
                        <td style={{ textAlign: 'center' }}>{vals.cantidad}</td>
                        <td>{formatCurrency(vals.capital)}</td>
                        <td>{formatCurrency(vals.interes)}</td>
                        <td>{formatCurrency(vals.iva)}</td>
                        <td style={{ fontWeight: '700', color: 'var(--accent-primary)' }}>
                          {formatCurrency(vals.total)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td style={{ textAlign: 'right' }}>TOTAL GENERAL:</td>
                      <td style={{ textAlign: 'center' }}>{resumen.cantidad_filas || 0}</td>
                      <td>{formatCurrency(resumen.total_capital)}</td>
                      <td>{formatCurrency(resumen.total_interes)}</td>
                      <td>{formatCurrency(resumen.total_iva)}</td>
                      <td style={{ color: 'var(--accent-primary)' }}>
                        {formatCurrency(resumen.total_cobranzas)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}

            {activeTab === 'vencimientos' && recursoInfo && (
              <div
                className="table-responsive"
                style={{ flex: 1, minHeight: '250px', maxHeight: 'none' }}
              >
                <table
                  className="data-table compact cobranza-preview-table"
                  style={{ width: '100%' }}
                >
                  <thead>
                    <tr>
                      <th style={{ textAlign: 'left' }}>Fecha de Vencimiento</th>
                      <th style={{ textAlign: 'center' }}>Cuotas Cubiertas</th>
                      <th style={{ textAlign: 'right' }}>Capital</th>
                      <th style={{ textAlign: 'right' }}>Interés</th>
                      <th style={{ textAlign: 'right' }}>IVA</th>
                      <th style={{ textAlign: 'right' }}>Total Cubierto</th>
                    </tr>
                  </thead>
                  <tbody>
                    {recursoInfo.vencimientos_cubiertos?.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="empty-state">
                          No se cubrió ningún vencimiento completo con el monto disponible.
                        </td>
                      </tr>
                    ) : (
                      recursoInfo.vencimientos_cubiertos.map((v, i) => (
                        <tr key={i}>
                          <td style={{ textAlign: 'left', fontWeight: '600' }}>
                            {v.fecha_vencimiento}
                          </td>
                          <td style={{ textAlign: 'center' }}>{v.cantidad_cuotas}</td>
                          <td>{formatCurrency(v.capital)}</td>
                          <td>{formatCurrency(v.interes)}</td>
                          <td>{formatCurrency(v.iva)}</td>
                          <td style={{ fontWeight: '700', color: 'var(--accent-primary)' }}>
                            {formatCurrency(v.total)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td style={{ textAlign: 'right' }}>TOTAL APLICADO:</td>
                      <td style={{ textAlign: 'center' }}>{resumen.cantidad_cuotas_afectadas || 0}</td>
                      <td>{formatCurrency(resumen.total_capital)}</td>
                      <td>{formatCurrency(resumen.total_interes)}</td>
                      <td>{formatCurrency(resumen.total_iva)}</td>
                      <td style={{ color: 'var(--accent-primary)' }}>
                        {formatCurrency(recursoInfo.total_aplicado_cuotas)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}

            {activeTab === 'errores' && modalidad === 'MASIVA' && (
              <div
                className="table-responsive"
                style={{ flex: 1, minHeight: '250px', maxHeight: 'none' }}
              >
                <table
                  className="data-table compact cobranza-preview-table"
                  style={{ width: '100%' }}
                >
                  <thead>
                    <tr>
                      <th style={{ textAlign: 'left' }}>Identificador</th>
                      <th style={{ textAlign: 'right' }}>Monto</th>
                      <th style={{ textAlign: 'left' }}>Motivo del Error</th>
                    </tr>
                  </thead>
                  <tbody>
                    {errores.map((err, i) => (
                      <tr key={i}>
                        <td style={{ textAlign: 'left', fontWeight: '600' }}>
                          {err.identificador_val}
                        </td>
                        <td>{formatCurrency(err.monto)}</td>
                        <td style={{ textAlign: 'left', color: '#fca5a5' }}>{err.motivo}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        {/* Footer compacto */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '12px',
            padding: '10px 20px',
            borderTop: '1px solid var(--border-color)',
            flexShrink: 0,
          }}
        >
          <button
            type="button"
            className="btn-secondary"
            onClick={onBack}
            disabled={isLoadingConfirm}
          >
            <ArrowLeft size={16} /> Volver a Modificar
          </button>

          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <button
              type="button"
              className="btn-secondary"
              onClick={onClose}
              disabled={isLoadingConfirm}
            >
              Cancelar
            </button>
            <button
              type="button"
              className="btn-primary"
              style={{ width: 'auto' }}
              onClick={onConfirm}
              disabled={!previewData.puede_confirmar || isLoadingConfirm}
            >
              <CheckCircle2 size={16} />
              {isLoadingConfirm
                ? 'Impactando en base de datos...'
                : 'Confirmar e Impactar Cobranza'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default CobranzaPreviewModal;
