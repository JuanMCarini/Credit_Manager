import { useEffect, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Loader2,
  Lock,
  XCircle,
} from 'lucide-react';
import { useFacturacionLoteStore } from '../store/useFacturacionLoteStore';
import { useAuthStore } from '../store/useAuthStore';
import { isExternalUser } from '../utils/roles';

const ENV_LABELS = {
  produccion: 'Producción',
  homologacion: 'Homologación',
  mock: 'Mock',
};

const ENV_STYLES = {
  produccion: {
    bg: 'rgba(239, 68, 68, 0.16)',
    color: '#fca5a5',
    border: '1px solid rgba(239, 68, 68, 0.45)',
  },
  homologacion: {
    bg: 'rgba(59, 130, 246, 0.16)',
    color: '#93c5fd',
    border: '1px solid rgba(59, 130, 246, 0.45)',
  },
  mock: {
    bg: 'rgba(245, 158, 11, 0.16)',
    color: '#fcd34d',
    border: '1px solid rgba(245, 158, 11, 0.45)',
  },
};

const formatCount = (value) => {
  const num = Number(value ?? 0);
  return Number.isFinite(num) ? num.toLocaleString('es-AR') : '0';
};

const escapeCsvField = (val) => {
  const str = String(val ?? '');
  return `"${str.replace(/"/g, '""')}"`;
};

const FacturacionBatchModal = () => {
  const user = useAuthStore((s) => s.user);
  const {
    activo,
    isLocked,
    lote,
    summaryLote,
    isCancelling,
    cancelError,
    requestCancel,
    dismissSummary,
  } = useFacturacionLoteStore();

  const [confirmingCancel, setConfirmingCancel] = useState(false);

  const isOpen = Boolean(isLocked || activo || summaryLote);

  useEffect(() => {
    setConfirmingCancel(false);
  }, [lote?.id, summaryLote?.id, isOpen]);

  useEffect(() => {
    if (!isOpen || typeof window === 'undefined') return undefined;

    const handleCaptureKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        if (typeof event.stopImmediatePropagation === 'function') {
          event.stopImmediatePropagation();
        }
      }
    };

    window.addEventListener('keydown', handleCaptureKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleCaptureKeyDown, true);
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const isSummary = Boolean(summaryLote) && !isExternalUser(user) && summaryLote?.es_externo !== true;
  const isExternal =
    !isSummary && (isExternalUser(user) || lote?.es_externo === true || summaryLote?.es_externo === true);
  const isAnulacion =
    !isExternal &&
    (lote?.tipo_lote === 'ANULACION_NC' || summaryLote?.tipo_lote === 'ANULACION_NC');

  const handleConfirmCancel = async () => {
    if (!lote?.id || isCancelling) return;
    try {
      await requestCancel(lote.id);
      setConfirmingCancel(false);
    } catch {
      // cancelError state in store handles display
    }
  };

  const handleExportExcel = () => {
    const errores = Array.isArray(summaryLote?.errores)
      ? summaryLote.errores
      : [];
    if (errores.length === 0) return;

    const useAnulacionCols =
      isAnulacion || errores.some((err) => err?.comprobante_original);

    const rows = useAnulacionCols
      ? errores.map((err) => ({
          'Comprobante Original': err.comprobante_original || '-',
          'ID Cobranza': err.cobranza_id ?? '-',
          Error: err.error,
        }))
      : errores.map((err) => ({
          'ID Cobranza': err.cobranza_id,
          Error: err.error,
        }));
    const worksheet = XLSX.utils.json_to_sheet(rows);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Errores');
    const filename = useAnulacionCols
      ? `errores_anulacion_lote_${summaryLote.id || 'resumen'}.xlsx`
      : `errores_facturacion_lote_${summaryLote.id || 'resumen'}.xlsx`;
    XLSX.writeFile(workbook, filename);
  };

  const handleExportCsv = () => {
    const errores = Array.isArray(summaryLote?.errores)
      ? summaryLote.errores
      : [];
    if (errores.length === 0) return;

    const useAnulacionCols =
      isAnulacion || errores.some((err) => err?.comprobante_original);

    const header = useAnulacionCols
      ? '"Comprobante Original","ID Cobranza","Error"'
      : '"ID Cobranza","Error"';
    const lines = useAnulacionCols
      ? errores.map(
          (err) =>
            `${escapeCsvField(err.comprobante_original || '-')},${escapeCsvField(err.cobranza_id ?? '-')},${escapeCsvField(err.error)}`
        )
      : errores.map(
          (err) => `${escapeCsvField(err.cobranza_id)},${escapeCsvField(err.error)}`
        );
    const csvContent = `\uFEFF${[header, ...lines].join('\r\n')}`;
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute(
      'download',
      useAnulacionCols
        ? `errores_anulacion_lote_${summaryLote.id || 'resumen'}.csv`
        : `errores_facturacion_lote_${summaryLote.id || 'resumen'}.csv`
    );
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.URL.revokeObjectURL(url);
  };

  const renderSummaryView = () => {
    const estado = String(summaryLote.estado || '').toUpperCase();
    const errores = Array.isArray(summaryLote.errores)
      ? summaryLote.errores
      : [];
    const envKey = String(summaryLote.environment || 'mock').toLowerCase();
    const envLabel = ENV_LABELS[envKey] || envKey.toUpperCase();
    const envStyle = ENV_STYLES[envKey] || ENV_STYLES.mock;
    const useAnulacionErrs =
      isAnulacion || errores.some((err) => err?.comprobante_original);

    let title = isAnulacion
      ? 'Anulación Masiva Completada'
      : 'Facturación Masiva Completada';
    let StatusIcon = CheckCircle2;
    let accentColor = '#34d399';

    if (estado === 'COMPLETADO_CON_ERRORES') {
      title = isAnulacion
        ? 'Anulación Completada con Errores'
        : 'Facturación Completada con Errores';
      StatusIcon = AlertTriangle;
      accentColor = '#fbbf24';
    } else if (estado === 'CANCELADO') {
      title = isAnulacion
        ? 'Anulación Masiva Cancelada'
        : 'Facturación Masiva Cancelada';
      StatusIcon = Ban;
      accentColor = '#93c5fd';
    } else if (estado === 'ABORTADO_ARCA') {
      title = isAnulacion
        ? 'Anulación Detenida por Error de ARCA'
        : 'Facturación Detenida por Error de ARCA';
      StatusIcon = XCircle;
      accentColor = '#f87171';
    }

    return (
      <div>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
            gap: '12px',
            marginBottom: '16px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <StatusIcon size={24} color={accentColor} />
            <div>
              <h3
                id="facturacion-batch-modal-title"
                style={{ margin: 0, fontSize: '20px', color: 'var(--text-primary)' }}
              >
                {title}
              </h3>
              <p
                style={{
                  margin: '4px 0 0',
                  fontSize: '13px',
                  color: 'var(--text-secondary)',
                }}
              >
                Lote #{summaryLote.id} · Iniciado por:{' '}
                <strong>{summaryLote.iniciado_por_nombre || '-'}</strong>
              </p>
              {isAnulacion && summaryLote.motivo && (
                <p
                  style={{
                    margin: '4px 0 0',
                    fontSize: '12px',
                    color: 'var(--text-muted)',
                  }}
                >
                  Motivo: <strong>{summaryLote.motivo}</strong>
                </p>
              )}
            </div>
          </div>
          <span
            style={{
              padding: '4px 10px',
              borderRadius: '999px',
              fontSize: '12px',
              fontWeight: 700,
              backgroundColor: envStyle.bg,
              color: envStyle.color,
              border: envStyle.border,
              whiteSpace: 'nowrap',
            }}
          >
            {envLabel}
          </span>
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
            gap: '12px',
            marginBottom: '18px',
          }}
        >
          <div
            style={{
              padding: '12px 14px',
              borderRadius: 'var(--radius-md)',
              background: 'rgba(16, 185, 129, 0.12)',
              border: '1px solid rgba(16, 185, 129, 0.35)',
            }}
          >
            <div style={{ fontSize: '12px', color: '#6ee7b7' }}>
              {isAnulacion ? 'NCs Emitidas' : 'Emitidas'}
            </div>
            <div
              data-testid="summary-emitidas-count"
              style={{ fontSize: '22px', fontWeight: 700, color: '#34d399' }}
            >
              {formatCount(summaryLote.emitidas_count)}
            </div>
          </div>

          <div
            style={{
              padding: '12px 14px',
              borderRadius: 'var(--radius-md)',
              background: 'rgba(239, 68, 68, 0.12)',
              border: '1px solid rgba(239, 68, 68, 0.35)',
            }}
          >
            <div style={{ fontSize: '12px', color: '#fca5a5' }}>Fallidas</div>
            <div
              data-testid="summary-fallidas-count"
              style={{ fontSize: '22px', fontWeight: 700, color: '#f87171' }}
            >
              {formatCount(summaryLote.fallidas_count)}
            </div>
          </div>

          <div
            style={{
              padding: '12px 14px',
              borderRadius: 'var(--radius-md)',
              background: 'rgba(148, 163, 184, 0.12)',
              border: '1px solid rgba(148, 163, 184, 0.35)',
            }}
          >
            <div style={{ fontSize: '12px', color: '#cbd5e1' }}>
              Canceladas / Pendientes
            </div>
            <div
              data-testid="summary-canceladas-count"
              style={{ fontSize: '22px', fontWeight: 700, color: '#e2e8f0' }}
            >
              {formatCount(summaryLote.canceladas_pendientes_count)}
            </div>
          </div>
        </div>

        {summaryLote.motivo_aborto && (
          <div
            role="alert"
            style={{
              padding: '12px 14px',
              borderRadius: 'var(--radius-md)',
              background: 'rgba(239, 68, 68, 0.14)',
              border: '1px solid rgba(239, 68, 68, 0.45)',
              color: '#fecaca',
              fontSize: '13px',
              marginBottom: '16px',
              lineHeight: 1.5,
            }}
          >
            <strong style={{ color: '#f87171' }}>Motivo de detención:</strong>{' '}
            {summaryLote.motivo_aborto}
          </div>
        )}

        {errores.length > 0 && (
          <div style={{ marginBottom: '18px' }}>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: '8px',
                marginBottom: '8px',
              }}
            >
              <strong style={{ fontSize: '13px', color: 'var(--text-primary)' }}>
                Detalle de errores ({errores.length})
              </strong>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={handleExportExcel}
                  style={{ fontSize: '12px', padding: '6px 10px' }}
                >
                  <FileSpreadsheet size={14} />
                  Exportar Errores (Excel)
                </button>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={handleExportCsv}
                  style={{ fontSize: '12px', padding: '6px 10px' }}
                >
                  <Download size={14} />
                  Exportar Errores (CSV)
                </button>
              </div>
            </div>
            <div
              data-testid="batch-errors-list"
              style={{
                maxHeight: '240px',
                overflowY: 'auto',
                borderRadius: 'var(--radius-md)',
                border: '1px solid var(--border-color)',
                background: 'rgba(0, 0, 0, 0.35)',
                padding: '10px 12px',
              }}
            >
              <ul
                style={{
                  margin: 0,
                  paddingLeft: '18px',
                  fontSize: '13px',
                  color: '#fecaca',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '6px',
                }}
              >
                {errores.map((err, idx) => (
                  <li key={`${err.cobranza_id ?? 'nc'}-${err.comprobante_original ?? idx}-${idx}`}>
                    {useAnulacionErrs ? (
                      <>
                        <strong>
                          Comprobante {err.comprobante_original || '-'} (Cobranza #{err.cobranza_id ?? '-'}):
                        </strong>{' '}
                        {err.error}
                      </>
                    ) : (
                      <>
                        <strong>Cobranza #{err.cobranza_id}:</strong> {err.error}
                      </>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button
            type="button"
            className="btn-primary"
            style={{ width: 'auto', minWidth: '130px' }}
            onClick={dismissSummary}
          >
            Cerrar
          </button>
        </div>
      </div>
    );
  };

  const renderLoadingView = () => (
    <div style={{ textAlign: 'center', padding: '12px 6px' }}>
      <div
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          width: '48px',
          height: '48px',
          borderRadius: '999px',
          background: 'rgba(59, 130, 246, 0.15)',
          color: '#60a5fa',
          marginBottom: '14px',
        }}
      >
        <Loader2 size={24} className="animate-spin" />
      </div>
      <h3
        id="facturacion-batch-modal-title"
        style={{ margin: '0 0 8px', fontSize: '19px', color: 'var(--text-primary)' }}
      >
        Sincronizando estado de facturación en curso...
      </h3>
      <p style={{ margin: 0, fontSize: '14px', color: 'var(--text-secondary)' }}>
        La aplicación permanecerá temporalmente bloqueada hasta verificar el estado del proceso.
      </p>
    </div>
  );

  const renderExternalActiveView = () => (
    <div style={{ textAlign: 'center', padding: '12px 6px' }}>
      <div
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          width: '50px',
          height: '50px',
          borderRadius: '999px',
          background: 'rgba(59, 130, 246, 0.15)',
          color: '#60a5fa',
          marginBottom: '14px',
        }}
      >
        <Lock size={24} />
      </div>
      <h3
        id="facturacion-batch-modal-title"
        style={{ margin: '0 0 10px', fontSize: '20px', color: 'var(--text-primary)' }}
      >
        Proceso de Facturación en Curso
      </h3>
      <p
        style={{
          margin: 0,
          fontSize: '14px',
          color: 'var(--text-secondary)',
          lineHeight: 1.6,
        }}
      >
        La aplicación permanecerá temporalmente bloqueada hasta que el proceso finalice.
      </p>
    </div>
  );

  const renderInternalActiveView = () => {
    const envKey = String(lote.environment || 'mock').toLowerCase();
    const envLabel = ENV_LABELS[envKey] || envKey.toUpperCase();
    const envStyle = ENV_STYLES[envKey] || ENV_STYLES.mock;
    const porcentaje = Math.min(100, Math.max(0, Number(lote.porcentaje ?? 0)));
    const procesadasStr = formatCount(lote.procesadas);
    const totalStr = formatCount(lote.total_items);
    const emitidasStr = formatCount(lote.emitidas_count);
    const fallidasStr = formatCount(lote.fallidas_count);

    return (
      <div>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
            gap: '12px',
            marginBottom: '14px',
          }}
        >
          <div>
            <h3
              id="facturacion-batch-modal-title"
              style={{
                margin: 0,
                fontSize: '20px',
                color: 'var(--text-primary)',
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
              }}
            >
              <Loader2 size={20} color="#60a5fa" />
              {isAnulacion
                ? 'Anulación Masiva con Notas de Crédito en Curso'
                : 'Facturación Masiva en Curso'}
            </h3>
            <p
              style={{
                margin: '6px 0 0',
                fontSize: '13px',
                color: 'var(--text-secondary)',
              }}
            >
              Iniciado por: <strong>{lote.iniciado_por_nombre || '-'}</strong>
            </p>
            {isAnulacion && lote.motivo && (
              <p
                style={{
                  margin: '4px 0 0',
                  fontSize: '12px',
                  color: 'var(--text-muted)',
                }}
              >
                Motivo: <strong>{lote.motivo}</strong>
              </p>
            )}
          </div>
          <span
            data-testid="batch-env-pill"
            style={{
              padding: '4px 10px',
              borderRadius: '999px',
              fontSize: '12px',
              fontWeight: 700,
              backgroundColor: envStyle.bg,
              color: envStyle.color,
              border: envStyle.border,
              whiteSpace: 'nowrap',
            }}
          >
            {envLabel}
          </span>
        </div>

        <p
          style={{
            margin: '0 0 14px',
            fontSize: '13px',
            color: 'var(--text-muted)',
          }}
        >
          La aplicación permanecerá temporalmente bloqueada para todos los usuarios hasta que finalice el lote.
        </p>

        <div
          role="progressbar"
          aria-valuenow={porcentaje}
          aria-valuemin={0}
          aria-valuemax={100}
          style={{
            width: '100%',
            height: '14px',
            borderRadius: '999px',
            backgroundColor: 'rgba(255, 255, 255, 0.08)',
            border: '1px solid var(--border-color)',
            overflow: 'hidden',
            marginBottom: '10px',
          }}
        >
          <div
            data-testid="batch-progress-fill"
            style={{
              width: `${porcentaje}%`,
              height: '100%',
              background: 'linear-gradient(90deg, #3b82f6, #10b981)',
              transition: 'width 0.3s ease',
            }}
          />
        </div>

        <div
          data-testid="batch-progress-text"
          style={{
            fontSize: '15px',
            fontWeight: 600,
            color: 'var(--text-primary)',
            marginBottom: '14px',
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          {`${procesadasStr} / ${totalStr} ${isAnulacion ? 'comprobantes' : 'facturas'} - ${porcentaje}%`}
        </div>

        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', marginBottom: '18px' }}>
          <span
            style={{
              padding: '4px 10px',
              borderRadius: 'var(--radius-sm)',
              fontSize: '12px',
              fontWeight: 600,
              background: 'rgba(16, 185, 129, 0.14)',
              color: '#34d399',
              border: '1px solid rgba(16, 185, 129, 0.35)',
            }}
          >
            {isAnulacion ? 'NCs Emitidas' : 'Emitidas'}: {emitidasStr}
          </span>
          <span
            style={{
              padding: '4px 10px',
              borderRadius: 'var(--radius-sm)',
              fontSize: '12px',
              fontWeight: 600,
              background: 'rgba(239, 68, 68, 0.14)',
              color: '#f87171',
              border: '1px solid rgba(239, 68, 68, 0.35)',
            }}
          >
            Fallidas: {fallidasStr}
          </span>
        </div>

        {lote.puede_cancelar === true && (
          <div
            style={{
              borderTop: '1px solid var(--border-color)',
              paddingTop: '14px',
            }}
          >
            {lote.cancelacion_solicitada ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <button
                  type="button"
                  className="btn-secondary"
                  disabled
                  style={{
                    alignSelf: 'flex-start',
                    borderColor: 'rgba(245, 158, 11, 0.4)',
                    color: '#fcd34d',
                  }}
                >
                  Cancelando lote...
                </button>
                <span style={{ fontSize: '12px', color: '#fcd34d' }}>
                  {isAnulacion
                    ? 'Cancelación solicitada: deteniendo los comprobantes pendientes entre emisión y emisión.'
                    : 'Cancelación solicitada: deteniendo las cobranzas pendientes entre comprobante y comprobante.'}
                </span>
              </div>
            ) : confirmingCancel ? (
              <div
                data-testid="cancel-inline-confirmation"
                style={{
                  padding: '12px 14px',
                  borderRadius: 'var(--radius-md)',
                  background: 'rgba(239, 68, 68, 0.1)',
                  border: '1px solid rgba(239, 68, 68, 0.4)',
                }}
              >
                <p
                  style={{
                    margin: '0 0 12px',
                    fontSize: '13px',
                    color: '#fecaca',
                    lineHeight: 1.5,
                  }}
                >
                  {isAnulacion
                    ? '¿Confirmás detener la anulación masiva? Las Notas de Crédito ya autorizadas en ARCA quedarán firmes y se detendrán las pendientes.'
                    : '¿Confirmás detener la facturación masiva? Las facturas ya autorizadas en ARCA quedarán firmes y se detendrán las pendientes.'}
                </p>
                <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn-primary"
                    disabled={isCancelling}
                    onClick={handleConfirmCancel}
                    style={{
                      width: 'auto',
                      backgroundColor: '#dc2626',
                      padding: '8px 14px',
                      fontSize: '13px',
                    }}
                  >
                    {isCancelling ? 'Cancelando...' : 'Confirmar Cancelación'}
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={isCancelling}
                    onClick={() => setConfirmingCancel(false)}
                    style={{ padding: '8px 14px', fontSize: '13px' }}
                  >
                    Volver
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setConfirmingCancel(true)}
                style={{
                  borderColor: 'rgba(239, 68, 68, 0.45)',
                  color: '#fca5a5',
                }}
              >
                <Ban size={15} />
                {isAnulacion ? 'Cancelar Anulación' : 'Cancelar Facturación'}
              </button>
            )}

            {cancelError && (
              <div
                role="alert"
                style={{
                  marginTop: '10px',
                  fontSize: '12px',
                  color: '#f87171',
                }}
              >
                {cancelError}
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="facturacion-batch-modal-title"
      data-testid="facturacion-batch-overlay"
      onClick={(e) => e.stopPropagation()}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 10000,
        backgroundColor: 'rgba(5, 8, 15, 0.82)',
        backdropFilter: 'blur(6px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '20px',
      }}
    >
      <div
        className="glass-panel"
        onClick={(e) => e.stopPropagation()}
        style={{
          maxWidth: isSummary ? '680px' : '540px',
          width: '100%',
          padding: '28px',
          borderRadius: 'var(--radius-lg)',
          border: '1px solid var(--border-highlight)',
          boxShadow: '0 24px 60px rgba(0, 0, 0, 0.7)',
          backgroundColor: 'rgba(15, 23, 42, 0.96)',
        }}
      >
        {isSummary
          ? renderSummaryView()
          : !lote && !summaryLote
            ? renderLoadingView()
            : isExternal
              ? renderExternalActiveView()
              : renderInternalActiveView()}
      </div>
    </div>
  );
};

export default FacturacionBatchModal;
