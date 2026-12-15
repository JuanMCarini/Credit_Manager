import { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Download,
  Maximize2,
  Minimize2,
  RotateCcw,
  Search,
  ShieldAlert,
  X,
} from 'lucide-react';
import axiosClient, { downloadFile } from '../api/axiosClient';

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

const formatDateTime = (val) => {
  if (!val || val === '-') return '-';
  const parsed = new Date(val);
  if (Number.isNaN(parsed.getTime())) return String(val);
  return parsed.toLocaleString('es-AR', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
};

const toStatusClass = (val) =>
  `status-badge status-${String(val || '').toLowerCase().replace(/ /g, '-')}`;

const ProcesoDetalleModal = ({
  procesoId,
  mode = 'snapshot',
  onClose,
  onReverted,
}) => {
  const queryClient = useQueryClient();

  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState('');
  const [detalle, setDetalle] = useState(null);

  const [motivo, setMotivo] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [revertResult, setRevertResult] = useState(null);

  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');

  const [searchTerm, setSearchTerm] = useState('');
  const [activeTab, setActiveTab] = useState('items');
  const [isModalMaximized, setIsModalMaximized] = useState(false);

  const fetchDetalle = async () => {
    if (!procesoId) return;
    setLoading(true);
    setFetchError('');
    try {
      const res = await axiosClient.get(`/api/v1/procesos/${procesoId}/detalle`);
      setDetalle(res.data);
    } catch (err) {
      setFetchError(
        err.response?.data?.detail || err.message || 'No se pudo cargar el detalle del proceso.'
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!procesoId) return;
    let active = true;
    setLoading(true);
    setFetchError('');
    setDetalle(null);
    setMotivo('');
    setSubmitError('');
    setRevertResult(null);
    setExportError('');
    setSearchTerm('');
    setActiveTab('items');

    axiosClient
      .get(`/api/v1/procesos/${procesoId}/detalle`)
      .then((res) => {
        if (active) {
          setDetalle(res.data);
        }
      })
      .catch((err) => {
        if (active) {
          setFetchError(
            err.response?.data?.detail || err.message || 'No se pudo cargar el detalle del proceso.'
          );
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [procesoId, mode]);

  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.key === 'Escape' && !submitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [submitting, onClose]);

  const snapshot = useMemo(() => {
    if (revertResult?.snapshot) return revertResult.snapshot;
    return detalle?.snapshot || detalle || {};
  }, [revertResult, detalle]);

  const estado =
    revertResult?.estado ||
    detalle?.estado ||
    snapshot?.estado ||
    (mode === 'snapshot' ? 'REVERTIDO' : 'COMPLETADO');
  const tipo = detalle?.tipo || snapshot?.tipo || '-';
  const descripcion = detalle?.descripcion ?? snapshot?.descripcion ?? '-';
  const fechaEjecucion = detalle?.fecha_ejecucion ?? snapshot?.fecha_ejecucion ?? '-';
  const fechaCobroMin = snapshot?.fecha_cobro_min ?? detalle?.fecha_cobro_min ?? null;
  const fechaCobroMax = snapshot?.fecha_cobro_max ?? detalle?.fecha_cobro_max ?? null;
  const fechaCobroDisplay =
    fechaCobroMin && fechaCobroMax
      ? fechaCobroMin === fechaCobroMax
        ? fechaCobroMin
        : `${fechaCobroMin} al ${fechaCobroMax}`
      : fechaCobroMin || fechaCobroMax || '-';

  const totales = useMemo(
    () => snapshot?.totales || detalle?.totales || {},
    [snapshot, detalle]
  );

  const items = useMemo(
    () => snapshot?.items || detalle?.items || [],
    [snapshot, detalle]
  );
  const penalties = useMemo(
    () => snapshot?.penalties_eliminados || detalle?.penalties_eliminados || [],
    [snapshot, detalle]
  );
  const facturas = useMemo(
    () => snapshot?.facturas_desvinculadas || detalle?.facturas_desvinculadas || [],
    [snapshot, detalle]
  );
  const anticipos = useMemo(
    () => snapshot?.anticipos_revertidos || detalle?.anticipos_revertidos || [],
    [snapshot, detalle]
  );

  const warnings = useMemo(() => {
    if (Array.isArray(revertResult?.warnings) && revertResult.warnings.length > 0) {
      return revertResult.warnings;
    }
    if (Array.isArray(detalle?.warnings) && detalle.warnings.length > 0) {
      return detalle.warnings;
    }
    if (Array.isArray(snapshot?.warnings) && snapshot.warnings.length > 0) {
      return snapshot.warnings;
    }
    return [];
  }, [revertResult, detalle, snapshot]);

  const motivosBloqueo = useMemo(
    () => (Array.isArray(detalle?.motivos_bloqueo) ? detalle.motivos_bloqueo : []),
    [detalle]
  );

  const puedeRevertir = Boolean(detalle?.puede_revertir);
  const auditoria = useMemo(
    () =>
      revertResult?.snapshot?.auditoria_reversion ||
      detalle?.auditoria_reversion ||
      snapshot?.auditoria_reversion ||
      null,
    [revertResult, detalle, snapshot]
  );

  const filteredItems = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    if (!term) return items;
    return items.filter((item) => {
      const fields = [
        item.cobranza_id,
        item.credito_id,
        item.id_externo,
        item.cliente_cuil,
        item.cliente_nombre,
        item.nro_cuota,
        item.tipo_cobranza,
        item.fecha_cobro,
        item.factura_asociada?.comprobante,
      ];
      return fields.some((val) =>
        String(val ?? '')
          .toLowerCase()
          .includes(term)
      );
    });
  }, [items, searchTerm]);

  const filteredTotals = useMemo(
    () =>
      filteredItems.reduce(
        (acc, item) => ({
          capital: acc.capital + Number(item.capital || 0),
          interes: acc.interes + Number(item.interes || 0),
          iva: acc.iva + Number(item.iva || 0),
          total: acc.total + Number(item.total || 0),
        }),
        { capital: 0, interes: 0, iva: 0, total: 0 }
      ),
    [filteredItems]
  );

  const totalAnticiposMonto = useMemo(
    () => anticipos.reduce((acc, a) => acc + Number(a.monto || 0), 0),
    [anticipos]
  );

  const totalFacturasMonto = useMemo(
    () => facturas.reduce((acc, f) => acc + Number(f.importe_total || 0), 0),
    [facturas]
  );

  const totalPenaltiesMonto = useMemo(
    () => penalties.reduce((acc, p) => acc + Number(p.total || 0), 0),
    [penalties]
  );

  const handleExportExcel = async () => {
    if (!procesoId || exporting) return;
    setExporting(true);
    setExportError('');
    try {
      await downloadFile(
        `/api/v1/procesos/${procesoId}/export`,
        {},
        `proceso_${procesoId}_snapshot.xlsx`
      );
    } catch (err) {
      setExportError(
        err.response?.data?.detail || err.message || 'Error al exportar el snapshot a Excel.'
      );
    } finally {
      setExporting(false);
    }
  };

  const handleConfirmReversion = async (e) => {
    e.preventDefault();
    if (loading || submitting || !puedeRevertir || motivo.trim() === '') return;

    setSubmitting(true);
    setSubmitError('');

    try {
      const res = await axiosClient.post(`/api/v1/procesos/${procesoId}/revertir`, {
        motivo: motivo.trim(),
      });

      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['cobranzas'] }),
        queryClient.invalidateQueries({ queryKey: ['procesos_list'] }),
        queryClient.invalidateQueries({ queryKey: ['creditos'] }),
        queryClient.invalidateQueries({ queryKey: ['clientes'] }),
      ]);

      if (onReverted) {
        await onReverted(res.data);
      }

      if (Array.isArray(res.data?.warnings) && res.data.warnings.length > 0) {
        setRevertResult(res.data);
      } else {
        onClose();
      }
    } catch (err) {
      setSubmitError(
        err.response?.data?.detail || err.message || 'No se pudo revertir el proceso.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (!procesoId) return null;

  const isRevertMode = mode === 'revert';
  const showRevertControls = isRevertMode && !revertResult;
  const showAuditPanel =
    Boolean(auditoria) && (mode === 'snapshot' || estado === 'REVERTIDO' || Boolean(revertResult));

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
        padding: isModalMaximized ? 0 : '16px',
      }}
    >
      <div
        className="glass-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="proceso-detalle-modal-title"
        style={{
          width: isModalMaximized ? '100vw' : '95vw',
          maxWidth: isModalMaximized ? '100vw' : '1420px',
          height: isModalMaximized ? '100vh' : '92vh',
          borderRadius: isModalMaximized ? 0 : 'var(--radius-lg)',
          display: 'flex',
          flexDirection: 'column',
          position: 'relative',
          overflow: 'hidden',
          boxShadow: '0 20px 60px rgba(0,0,0,0.6)',
        }}
      >
        {/* Header */}
        <div
          style={{
            padding: '14px 20px',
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
              marginBottom: '8px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
              <h3
                id="proceso-detalle-modal-title"
                style={{ margin: 0, fontFamily: 'var(--font-heading)', fontSize: '1.1rem' }}
              >
                {isRevertMode
                  ? `Revertir Proceso #${procesoId}`
                  : `Snapshot / Detalle del Proceso #${procesoId}`}
              </h3>
              {!loading && !fetchError && (
                <>
                  <span className={toStatusClass(tipo)}>{tipo}</span>
                  <span className={toStatusClass(estado)}>{estado}</span>
                </>
              )}
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
              <button
                type="button"
                className="btn-secondary"
                onClick={handleExportExcel}
                disabled={loading || exporting || submitting || Boolean(fetchError)}
                style={{ padding: '6px 12px', fontSize: '12px' }}
              >
                <Download size={14} />
                {exporting ? 'Exportando...' : 'Exportar Excel (.xlsx)'}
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
                disabled={submitting}
                className="btn-secondary"
                style={{ padding: '6px 10px', borderRadius: '6px' }}
                title="Cerrar"
              >
                <X size={16} />
              </button>
            </div>
          </div>

          {!loading && !fetchError && (
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: '6px 18px',
                fontSize: '12px',
                color: 'var(--text-secondary)',
              }}
            >
              <span>
                ID Lote: <strong style={{ color: 'var(--text-primary)' }}>#{procesoId}</strong>
              </span>
              <span>
                Descripción: <strong style={{ color: 'var(--text-primary)' }}>{descripcion || '-'}</strong>
              </span>
              <span>
                Fecha Ejecución:{' '}
                <strong style={{ color: 'var(--text-primary)' }}>{formatDateTime(fechaEjecucion)}</strong>
              </span>
              <span>
                Fecha de Cobro:{' '}
                <strong style={{ color: 'var(--text-primary)' }}>{fechaCobroDisplay}</strong>
              </span>
            </div>
          )}
        </div>

        {/* Body */}
        <div
          style={{
            flex: 1,
            minHeight: 0,
            overflowY: 'auto',
            padding: '14px 20px',
            display: 'flex',
            flexDirection: 'column',
            gap: '12px',
          }}
        >
          {loading ? (
            <div className="empty-state" style={{ padding: '48px 20px' }}>
              Cargando detalle del proceso #{procesoId}...
            </div>
          ) : fetchError ? (
            <div
              role="alert"
              style={{
                padding: '16px',
                borderRadius: '8px',
                backgroundColor: 'rgba(239, 68, 68, 0.12)',
                border: '1px solid rgba(239, 68, 68, 0.35)',
                color: '#fecaca',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '12px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <AlertCircle size={18} style={{ color: 'var(--error)', flexShrink: 0 }} />
                <span>{fetchError}</span>
              </div>
              <button
                type="button"
                className="btn-secondary"
                onClick={fetchDetalle}
                style={{ flexShrink: 0 }}
              >
                Reintentar
              </button>
            </div>
          ) : (
            <>
              {exportError && (
                <div
                  role="alert"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    padding: '10px 12px',
                    borderRadius: '6px',
                    backgroundColor: 'rgba(239, 68, 68, 0.12)',
                    border: '1px solid rgba(239, 68, 68, 0.35)',
                    color: '#fecaca',
                    fontSize: '12.5px',
                  }}
                >
                  <AlertCircle size={16} style={{ flexShrink: 0, color: 'var(--error)' }} />
                  <span>{exportError}</span>
                </div>
              )}

              {revertResult && (
                <div
                  role="status"
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '6px',
                    padding: '12px 14px',
                    borderRadius: '8px',
                    backgroundColor: 'rgba(16, 185, 129, 0.12)',
                    border: '1px solid rgba(16, 185, 129, 0.35)',
                    color: '#a7f3d0',
                    fontSize: '13px',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 600 }}>
                    <CheckCircle2 size={17} style={{ color: 'var(--accent-secondary)', flexShrink: 0 }} />
                    <span>{revertResult.message || `Proceso #${procesoId} revertido exitosamente.`}</span>
                  </div>
                  <div style={{ fontSize: '12px', color: 'var(--text-secondary)', display: 'flex', flexWrap: 'wrap', gap: '12px' }}>
                    <span>Cobranzas eliminadas: <strong style={{ color: 'var(--text-primary)' }}>{revertResult.cobranzas_eliminadas ?? 0}</strong></span>
                    <span>Penalties eliminados: <strong style={{ color: 'var(--text-primary)' }}>{revertResult.penalties_eliminados ?? 0}</strong></span>
                    <span>Facturas desvinculadas: <strong style={{ color: 'var(--text-primary)' }}>{revertResult.facturas_desvinculadas ?? 0}</strong></span>
                    <span>Anticipos revertidos: <strong style={{ color: 'var(--text-primary)' }}>{revertResult.anticipos_revertidos ?? 0}</strong></span>
                  </div>
                </div>
              )}

              {warnings.length > 0 && (
                <div
                  role="alert"
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: '10px',
                    padding: '10px 14px',
                    borderRadius: '8px',
                    backgroundColor: 'rgba(245, 158, 11, 0.14)',
                    border: '1px solid rgba(245, 158, 11, 0.4)',
                    color: '#fde68a',
                    fontSize: '12.5px',
                  }}
                >
                  <AlertTriangle size={17} style={{ flexShrink: 0, color: 'var(--warning)', marginTop: '2px' }} />
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                    <strong style={{ color: '#fbbf24' }}>Advertencias del Lote</strong>
                    {warnings.map((w, idx) => (
                      <div key={idx}>• {w}</div>
                    ))}
                  </div>
                </div>
              )}

              {showRevertControls && (!puedeRevertir || motivosBloqueo.length > 0) && (
                <div
                  role="alert"
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: '10px',
                    padding: '10px 14px',
                    borderRadius: '8px',
                    backgroundColor: 'rgba(239, 68, 68, 0.14)',
                    border: '1px solid rgba(239, 68, 68, 0.4)',
                    color: '#fecaca',
                    fontSize: '12.5px',
                  }}
                >
                  <ShieldAlert size={17} style={{ flexShrink: 0, color: 'var(--error)', marginTop: '2px' }} />
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                    <strong style={{ color: '#f87171' }}>Reversión Bloqueada</strong>
                    {motivosBloqueo.length > 0 ? (
                      motivosBloqueo.map((m, idx) => <div key={idx}>• {m}</div>)
                    ) : (
                      <div>Este proceso no cumple con las condiciones necesarias para ser revertido.</div>
                    )}
                  </div>
                </div>
              )}

              {/* Auditoría de Reversión (modo snapshot o post-reversión) */}
              {showAuditPanel && (
                <div
                  style={{
                    padding: '10px 14px',
                    borderRadius: '8px',
                    backgroundColor: 'rgba(255, 146, 43, 0.08)',
                    border: '1px solid rgba(255, 146, 43, 0.3)',
                    fontSize: '12.5px',
                  }}
                >
                  <div style={{ fontWeight: 700, color: '#ff922b', marginBottom: '6px' }}>
                    Auditoría de Reversión
                  </div>
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
                      gap: '8px 16px',
                    }}
                  >
                    <div>
                      <span style={{ color: 'var(--text-secondary)' }}>Usuario: </span>
                      <strong>{auditoria.usuario_nombre || auditoria.usuario_id || '-'}</strong>
                    </div>
                    <div>
                      <span style={{ color: 'var(--text-secondary)' }}>Fecha Reversión: </span>
                      <strong>{formatDateTime(auditoria.fecha_reversion)}</strong>
                    </div>
                    <div style={{ gridColumn: '1 / -1' }}>
                      <span style={{ color: 'var(--text-secondary)' }}>Motivo: </span>
                      <strong>{auditoria.motivo || '-'}</strong>
                    </div>
                  </div>
                </div>
              )}

              {/* KPI Totals */}
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))',
                  gap: '8px',
                }}
              >
                <div
                  style={{
                    padding: '8px 10px',
                    borderRadius: '6px',
                    backgroundColor: 'rgba(255,255,255,0.04)',
                    border: '1px solid var(--border-color)',
                  }}
                >
                  <div style={{ fontSize: '10px', color: 'var(--text-secondary)', textTransform: 'uppercase', fontWeight: 600 }}>
                    Capital
                  </div>
                  <div style={{ fontSize: '14px', fontWeight: 700 }}>
                    {formatCurrency(totales.capital)}
                  </div>
                </div>
                <div
                  style={{
                    padding: '8px 10px',
                    borderRadius: '6px',
                    backgroundColor: 'rgba(255,255,255,0.04)',
                    border: '1px solid var(--border-color)',
                  }}
                >
                  <div style={{ fontSize: '10px', color: 'var(--text-secondary)', textTransform: 'uppercase', fontWeight: 600 }}>
                    Interés
                  </div>
                  <div style={{ fontSize: '14px', fontWeight: 700 }}>
                    {formatCurrency(totales.interes)}
                  </div>
                </div>
                <div
                  style={{
                    padding: '8px 10px',
                    borderRadius: '6px',
                    backgroundColor: 'rgba(255,255,255,0.04)',
                    border: '1px solid var(--border-color)',
                  }}
                >
                  <div style={{ fontSize: '10px', color: 'var(--text-secondary)', textTransform: 'uppercase', fontWeight: 600 }}>
                    IVA
                  </div>
                  <div style={{ fontSize: '14px', fontWeight: 700 }}>
                    {formatCurrency(totales.iva)}
                  </div>
                </div>
                <div
                  style={{
                    padding: '8px 10px',
                    borderRadius: '6px',
                    backgroundColor: 'rgba(59, 130, 246, 0.1)',
                    border: '1px solid rgba(59, 130, 246, 0.35)',
                  }}
                >
                  <div style={{ fontSize: '10px', color: 'var(--accent-primary)', textTransform: 'uppercase', fontWeight: 700 }}>
                    Total Lote
                  </div>
                  <div style={{ fontSize: '14px', fontWeight: 700, color: 'var(--accent-primary)' }}>
                    {formatCurrency(totales.total)}
                  </div>
                </div>
                <div
                  style={{
                    padding: '8px 10px',
                    borderRadius: '6px',
                    backgroundColor: 'rgba(255,255,255,0.04)',
                    border: '1px solid var(--border-color)',
                  }}
                >
                  <div style={{ fontSize: '10px', color: 'var(--text-secondary)', textTransform: 'uppercase', fontWeight: 600 }}>
                    Cobranzas / Alcance
                  </div>
                  <div style={{ fontSize: '13px', fontWeight: 700 }}>
                    {totales.cantidad_cobranzas ?? items.length} cob.{' '}
                    <span style={{ fontSize: '11px', fontWeight: 400, color: 'var(--text-secondary)' }}>
                      ({totales.cantidad_cuotas_afectadas ?? 0} cta · {totales.cantidad_creditos_afectados ?? 0} cr · {totales.cantidad_clientes_afectados ?? 0} cli)
                    </span>
                  </div>
                </div>
                <div
                  style={{
                    padding: '8px 10px',
                    borderRadius: '6px',
                    backgroundColor: penalties.length > 0 ? 'rgba(239, 68, 68, 0.08)' : 'rgba(255,255,255,0.04)',
                    border: penalties.length > 0 ? '1px solid rgba(239, 68, 68, 0.25)' : '1px solid var(--border-color)',
                  }}
                >
                  <div style={{ fontSize: '10px', color: penalties.length > 0 ? '#f87171' : 'var(--text-secondary)', textTransform: 'uppercase', fontWeight: 600 }}>
                    Penalties ({totales.cantidad_penalties_eliminados ?? penalties.length})
                  </div>
                  <div style={{ fontSize: '13.5px', fontWeight: 700, color: penalties.length > 0 ? '#f87171' : 'var(--text-primary)' }}>
                    {formatCurrency(totalPenaltiesMonto)}
                  </div>
                </div>
                <div
                  style={{
                    padding: '8px 10px',
                    borderRadius: '6px',
                    backgroundColor: anticipos.length > 0 ? 'rgba(20, 184, 166, 0.08)' : 'rgba(255,255,255,0.04)',
                    border: anticipos.length > 0 ? '1px solid rgba(20, 184, 166, 0.25)' : '1px solid var(--border-color)',
                  }}
                >
                  <div style={{ fontSize: '10px', color: anticipos.length > 0 ? '#2dd4bf' : 'var(--text-secondary)', textTransform: 'uppercase', fontWeight: 600 }}>
                    Anticipos ({anticipos.length})
                  </div>
                  <div style={{ fontSize: '13.5px', fontWeight: 700, color: anticipos.length > 0 ? '#2dd4bf' : 'var(--text-primary)' }}>
                    {formatCurrency(totalAnticiposMonto)}
                  </div>
                </div>
                <div
                  style={{
                    padding: '8px 10px',
                    borderRadius: '6px',
                    backgroundColor: facturas.length > 0 ? 'rgba(59, 130, 246, 0.08)' : 'rgba(255,255,255,0.04)',
                    border: facturas.length > 0 ? '1px solid rgba(59, 130, 246, 0.25)' : '1px solid var(--border-color)',
                  }}
                >
                  <div style={{ fontSize: '10px', color: facturas.length > 0 ? '#60a5fa' : 'var(--text-secondary)', textTransform: 'uppercase', fontWeight: 600 }}>
                    Facturas ARCA ({facturas.length})
                  </div>
                  <div style={{ fontSize: '13.5px', fontWeight: 700, color: facturas.length > 0 ? '#60a5fa' : 'var(--text-primary)' }}>
                    {formatCurrency(totalFacturasMonto)}
                  </div>
                </div>
              </div>

              {/* Tabs + Search */}
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: '8px',
                  flexWrap: 'wrap',
                }}
              >
                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => setActiveTab('items')}
                    style={getTabButtonStyle(activeTab === 'items')}
                  >
                    Detalle del Lote ({items.length})
                  </button>
                  {penalties.length > 0 && (
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => setActiveTab('penalties')}
                      style={getTabButtonStyle(activeTab === 'penalties')}
                    >
                      Penalties ({penalties.length})
                    </button>
                  )}
                  {anticipos.length > 0 && (
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => setActiveTab('anticipos')}
                      style={getTabButtonStyle(activeTab === 'anticipos')}
                    >
                      Anticipos ({anticipos.length})
                    </button>
                  )}
                  {facturas.length > 0 && (
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => setActiveTab('facturas')}
                      style={getTabButtonStyle(activeTab === 'facturas')}
                    >
                      Facturas ARCA ({facturas.length})
                    </button>
                  )}
                </div>

                {activeTab === 'items' && (
                  <div style={{ position: 'relative', width: '260px' }}>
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
                      placeholder="Buscar crédito, CUIL, cliente, cuota..."
                      value={searchTerm}
                      onChange={(e) => setSearchTerm(e.target.value)}
                      style={{ paddingLeft: '28px', height: '30px', fontSize: '12px' }}
                    />
                  </div>
                )}
              </div>

              {/* Tables */}
              {activeTab === 'items' && (
                <div className="table-responsive" style={{ flex: 1, minHeight: '220px' }}>
                  <table className="data-table compact cobranza-preview-table" style={{ width: '100%' }}>
                    <thead>
                      <tr>
                        <th style={{ textAlign: 'left' }}>Cob. ID</th>
                        <th style={{ textAlign: 'left' }}>Crédito</th>
                        <th style={{ textAlign: 'left' }}>Cliente / CUIL</th>
                        <th>Cuota</th>
                        <th>Vencimiento</th>
                        <th>Fecha Cobro</th>
                        <th>Tipo</th>
                        <th style={{ textAlign: 'right' }}>Capital</th>
                        <th style={{ textAlign: 'right' }}>Interés</th>
                        <th style={{ textAlign: 'right' }}>IVA</th>
                        <th style={{ textAlign: 'right' }}>Total</th>
                        <th>Factura ARCA</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredItems.length === 0 ? (
                        <tr>
                          <td colSpan={12} className="empty-state">
                            No hay ítems para mostrar en este lote.
                          </td>
                        </tr>
                      ) : (
                        filteredItems.map((item, idx) => (
                          <tr key={`${item.cobranza_id ?? 'item'}-${idx}`}>
                            <td style={{ textAlign: 'left' }}>#{item.cobranza_id ?? '-'}</td>
                            <td style={{ textAlign: 'left', whiteSpace: 'nowrap' }}>
                              <strong>#{item.credito_id ?? '-'}</strong>
                              {item.id_externo && (
                                <span style={{ color: 'var(--text-secondary)', fontSize: '10.5px', marginLeft: '4px' }}>
                                  ({item.id_externo})
                                </span>
                              )}
                              {item.es_penalty && (
                                <span
                                  className="status-badge status-penalty"
                                  style={{ marginLeft: '6px', fontSize: '9.5px' }}
                                >
                                  PENALTY
                                </span>
                              )}
                            </td>
                            <td style={{ textAlign: 'left' }}>
                              <span style={{ fontWeight: 500 }}>{item.cliente_nombre || '-'}</span>
                              {item.cliente_cuil && (
                                <span style={{ color: 'var(--text-secondary)', fontSize: '10.5px', marginLeft: '4px' }}>
                                  ({item.cliente_cuil})
                                </span>
                              )}
                            </td>
                            <td style={{ textAlign: 'center' }}>{item.nro_cuota ?? '-'}</td>
                            <td style={{ textAlign: 'center', whiteSpace: 'nowrap' }}>
                              {item.fecha_vencimiento || '-'}
                            </td>
                            <td style={{ textAlign: 'center', whiteSpace: 'nowrap' }}>
                              {item.fecha_cobro || '-'}
                            </td>
                            <td style={{ textAlign: 'center', whiteSpace: 'nowrap' }}>
                              <span className={toStatusClass(item.tipo_cobranza)}>
                                {item.tipo_cobranza}
                              </span>
                            </td>
                            <td>{formatCurrency(item.capital)}</td>
                            <td>{formatCurrency(item.interes)}</td>
                            <td>{formatCurrency(item.iva)}</td>
                            <td style={{ fontWeight: 700, color: 'var(--accent-primary)' }}>
                              {formatCurrency(item.total)}
                            </td>
                            <td style={{ textAlign: 'center', whiteSpace: 'nowrap' }}>
                              {item.factura_asociada ? (
                                <span
                                  className={`status-badge ${
                                    item.factura_asociada.anulada_por_nc
                                      ? 'status-completado'
                                      : 'status-fallido'
                                  }`}
                                  title={`CAE: ${item.factura_asociada.cae || '-'}`}
                                >
                                  {item.factura_asociada.comprobante}
                                  {item.factura_asociada.anulada_por_nc ? ' (NC)' : ' (Vigente)'}
                                </span>
                              ) : (
                                '-'
                              )}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                    <tfoot>
                      <tr>
                        <td colSpan={7} style={{ textAlign: 'right' }}>
                          TOTALES ({filteredItems.length} ítems):
                        </td>
                        <td>{formatCurrency(filteredTotals.capital)}</td>
                        <td>{formatCurrency(filteredTotals.interes)}</td>
                        <td>{formatCurrency(filteredTotals.iva)}</td>
                        <td style={{ color: 'var(--accent-primary)' }}>
                          {formatCurrency(filteredTotals.total)}
                        </td>
                        <td></td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              )}

              {activeTab === 'penalties' && penalties.length > 0 && (
                <div className="table-responsive" style={{ flex: 1, minHeight: '200px' }}>
                  <table className="data-table compact cobranza-preview-table" style={{ width: '100%' }}>
                    <thead>
                      <tr>
                        <th style={{ textAlign: 'left' }}>Crédito PENALTY</th>
                        <th style={{ textAlign: 'left' }}>ID Externo</th>
                        <th style={{ textAlign: 'left' }}>CUIL Cliente</th>
                        <th style={{ textAlign: 'right' }}>Capital</th>
                        <th style={{ textAlign: 'right' }}>Interés</th>
                        <th style={{ textAlign: 'right' }}>IVA</th>
                        <th style={{ textAlign: 'right' }}>Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {penalties.map((p, idx) => (
                        <tr key={`${p.credito_id ?? 'pen'}-${idx}`}>
                          <td style={{ textAlign: 'left' }}>#{p.credito_id}</td>
                          <td style={{ textAlign: 'left' }}>{p.id_externo || '-'}</td>
                          <td style={{ textAlign: 'left' }}>{p.cliente_cuil || '-'}</td>
                          <td>{formatCurrency(p.capital)}</td>
                          <td>{formatCurrency(p.interes)}</td>
                          <td>{formatCurrency(p.iva)}</td>
                          <td style={{ fontWeight: 700 }}>{formatCurrency(p.total)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {activeTab === 'anticipos' && anticipos.length > 0 && (
                <div className="table-responsive" style={{ flex: 1, minHeight: '200px' }}>
                  <table className="data-table compact cobranza-preview-table" style={{ width: '100%' }}>
                    <thead>
                      <tr>
                        <th style={{ textAlign: 'left' }}>Anticipo ID</th>
                        <th style={{ textAlign: 'left' }}>Socio Comercial</th>
                        <th>Fecha</th>
                        <th style={{ textAlign: 'right' }}>Monto</th>
                      </tr>
                    </thead>
                    <tbody>
                      {anticipos.map((a, idx) => (
                        <tr key={`${a.anticipo_id ?? 'ant'}-${idx}`}>
                          <td style={{ textAlign: 'left' }}>#{a.anticipo_id}</td>
                          <td style={{ textAlign: 'left' }}>
                            {a.socio_razon_social || `Socio #${a.socio_id}`}
                          </td>
                          <td style={{ textAlign: 'center' }}>{a.fecha || '-'}</td>
                          <td style={{ fontWeight: 700 }}>{formatCurrency(a.monto)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {activeTab === 'facturas' && facturas.length > 0 && (
                <div className="table-responsive" style={{ flex: 1, minHeight: '200px' }}>
                  <table className="data-table compact cobranza-preview-table" style={{ width: '100%' }}>
                    <thead>
                      <tr>
                        <th style={{ textAlign: 'left' }}>Factura ID</th>
                        <th style={{ textAlign: 'left' }}>Comprobante</th>
                        <th style={{ textAlign: 'left' }}>Cobranza Anterior</th>
                        <th style={{ textAlign: 'left' }}>CAE</th>
                        <th style={{ textAlign: 'right' }}>Importe Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {facturas.map((f, idx) => (
                        <tr key={`${f.factura_id ?? 'fac'}-${idx}`}>
                          <td style={{ textAlign: 'left' }}>#{f.factura_id}</td>
                          <td style={{ textAlign: 'left' }}>{f.comprobante || '-'}</td>
                          <td style={{ textAlign: 'left' }}>#{f.cobranza_id_anterior ?? '-'}</td>
                          <td style={{ textAlign: 'left' }}>{f.cae || '-'}</td>
                          <td style={{ fontWeight: 700 }}>{formatCurrency(f.importe_total)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Reversal Form (only in revert mode before completion) */}
              {showRevertControls && (
                <form
                  id="revertir-proceso-form"
                  onSubmit={handleConfirmReversion}
                  style={{
                    padding: '12px 14px',
                    borderRadius: '8px',
                    backgroundColor: 'rgba(255, 255, 255, 0.03)',
                    border: '1px solid var(--border-color)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '10px',
                    flexShrink: 0,
                  }}
                >
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label htmlFor="motivo-reversion">
                      Motivo de Reversión *
                    </label>
                    <textarea
                      id="motivo-reversion"
                      value={motivo}
                      onChange={(e) => {
                        setMotivo(e.target.value);
                        if (submitError) setSubmitError('');
                      }}
                      rows={3}
                      maxLength={500}
                      disabled={submitting || !puedeRevertir}
                      placeholder="Indique el motivo obligatorio por el cual se revierte este proceso..."
                      style={{
                        width: '100%',
                        padding: '8px 12px',
                        borderRadius: '6px',
                        border: '1px solid var(--border-color)',
                        background: 'rgba(0, 0, 0, 0.2)',
                        color: 'var(--text-primary)',
                        resize: 'vertical',
                      }}
                      required
                    />
                  </div>

                  {submitError && (
                    <div
                      role="alert"
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '8px',
                        padding: '8px 12px',
                        borderRadius: '6px',
                        backgroundColor: 'rgba(239, 68, 68, 0.14)',
                        border: '1px solid rgba(239, 68, 68, 0.4)',
                        color: '#fecaca',
                        fontSize: '12.5px',
                      }}
                    >
                      <AlertCircle size={15} style={{ color: 'var(--error)', flexShrink: 0 }} />
                      <span>{submitError}</span>
                    </div>
                  )}
                </form>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'flex-end',
            alignItems: 'center',
            gap: '10px',
            padding: '12px 20px',
            borderTop: '1px solid var(--border-color)',
            flexShrink: 0,
          }}
        >
          <button
            type="button"
            className="btn-secondary"
            onClick={onClose}
            disabled={submitting}
          >
            {showRevertControls ? 'Cancelar' : 'Cerrar'}
          </button>

          {showRevertControls && (
            <button
              type="submit"
              form="revertir-proceso-form"
              className="btn-primary"
              disabled={loading || submitting || !puedeRevertir || motivo.trim() === ''}
              style={{
                width: 'auto',
                backgroundColor:
                  loading || submitting || !puedeRevertir || motivo.trim() === ''
                    ? undefined
                    : 'var(--error)',
              }}
            >
              <RotateCcw size={15} />
              {submitting ? 'Revirtiendo...' : 'Confirmar Reversión'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

export default ProcesoDetalleModal;
