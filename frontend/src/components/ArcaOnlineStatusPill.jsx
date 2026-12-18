import React from 'react';
import { RefreshCw, AlertTriangle } from 'lucide-react';

const ENV_LABELS = {
  produccion: 'Producción',
  homologacion: 'Homologación',
  mock: 'Mock',
};

/**
 * Indicador visual de conectividad y entorno ARCA en tiempo real (En Línea / Caído / Mock)
 * con botón integrado para re-verificar manualmente.
 */
export const ArcaOnlineStatusPill = ({
  environment = 'mock',
  arcaOnline = null,
  checking = false,
  detalle = '',
  servidores = null,
  fetchFailed = false,
  onRefresh,
}) => {
  const env = String(environment || 'mock').toLowerCase();
  const isReal = env === 'produccion' || env === 'homologacion';
  const envLabel = ENV_LABELS[env] || env.toUpperCase();

  const isCheckingInitial = checking && arcaOnline === null && !fetchFailed;
  const isOffline = !isCheckingInitial && (fetchFailed || (isReal && arcaOnline === false));
  const isMock = !isCheckingInitial && !isOffline && env === 'mock';

  let bg = 'rgba(16, 185, 129, 0.16)';
  let color = '#34d399';
  let border = '1px solid rgba(16, 185, 129, 0.45)';
  let dotColor = '#10b981';
  let text = `ARCA En Línea · ${envLabel}`;

  if (isCheckingInitial) {
    bg = 'rgba(148, 163, 184, 0.15)';
    color = '#94a3b8';
    border = '1px solid rgba(148, 163, 184, 0.4)';
    dotColor = '#94a3b8';
    text = 'Verificando ARCA...';
  } else if (isOffline) {
    bg = 'rgba(239, 68, 68, 0.16)';
    color = '#f87171';
    border = '1px solid rgba(239, 68, 68, 0.5)';
    dotColor = '#ef4444';
    text = isReal ? `ARCA Caído · ${envLabel}` : 'ARCA Sin Conexión';
  } else if (isMock) {
    bg = 'rgba(245, 158, 11, 0.15)';
    color = '#fbbf24';
    border = '1px solid rgba(245, 158, 11, 0.45)';
    dotColor = '#f59e0b';
    text = 'ARCA Mock (Simulación)';
  }

  const serversSummary = servidores
    ? `AppServer: ${servidores.AppServer || '-'} | DbServer: ${servidores.DbServer || '-'} | AuthServer: ${servidores.AuthServer || '-'}`
    : '';
  const tooltipParts = [detalle, serversSummary, 'Clic en actualizar para verificar el estado de ARCA'].filter(Boolean);

  return (
    <div
      data-testid="arca-online-status-pill"
      aria-live="polite"
      title={tooltipParts.join(' — ')}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '8px',
        padding: '6px 12px',
        borderRadius: '999px',
        fontSize: '12px',
        fontWeight: 700,
        backgroundColor: bg,
        color,
        border,
        whiteSpace: 'nowrap',
      }}
    >
      <span
        aria-hidden="true"
        style={{
          width: '9px',
          height: '9px',
          borderRadius: '999px',
          backgroundColor: dotColor,
          boxShadow: isOffline || (!isCheckingInitial && !isMock) ? `0 0 8px ${dotColor}` : 'none',
          flexShrink: 0,
        }}
      />
      <span>{text}</span>
      {onRefresh && (
        <button
          type="button"
          onClick={onRefresh}
          disabled={checking}
          aria-label="Actualizar estado de conexión ARCA"
          title="Actualizar estado de conexión ARCA"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: 'transparent',
            border: 'none',
            color: 'inherit',
            cursor: checking ? 'wait' : 'pointer',
            padding: '2px',
            borderRadius: '999px',
            opacity: checking ? 0.6 : 0.9,
          }}
        >
          <RefreshCw
            size={13}
            style={checking ? { animation: 'spin 1s linear infinite' } : undefined}
          />
        </button>
      )}
    </div>
  );
};

/**
 * Banner de alerta cuando ARCA se encuentra caído o inaccesible para evitar emitir comprobantes.
 */
export const ArcaOfflineWarningBanner = ({
  visible = false,
  environment = 'produccion',
  detalle = '',
  checking = false,
  onRetry,
}) => {
  if (!visible) return null;

  const env = String(environment || 'produccion').toLowerCase();
  const envLabel = ENV_LABELS[env] || env.toUpperCase();

  return (
    <div
      role="alert"
      style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: '12px',
        padding: '12px 16px',
        marginBottom: '18px',
        borderRadius: 'var(--radius-md)',
        border: '1px solid rgba(239, 68, 68, 0.45)',
        backgroundColor: 'rgba(239, 68, 68, 0.10)',
        color: '#fecaca',
        fontSize: '13px',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flex: '1 1 320px' }}>
        <AlertTriangle size={18} color="#f87171" style={{ flexShrink: 0 }} />
        <div>
          <strong style={{ color: '#f87171' }}>
            ARCA no se encuentra disponible en este momento ({envLabel}).
          </strong>{' '}
          <span>
            La emisión de comprobantes está temporalmente bloqueada para evitar errores o desincronización fiscal.
          </span>
          {detalle ? (
            <div style={{ fontSize: '12px', color: '#fca5a5', marginTop: '2px' }}>
              Detalle: {detalle}
            </div>
          ) : null}
        </div>
      </div>
      {onRetry && (
        <button
          type="button"
          className="btn-secondary"
          onClick={onRetry}
          disabled={checking}
          style={{
            height: '34px',
            padding: '0 12px',
            fontSize: '12px',
            fontWeight: 600,
            borderColor: 'rgba(248, 113, 113, 0.5)',
            color: '#fecaca',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px',
          }}
        >
          <RefreshCw size={13} />
          {checking ? 'Verificando...' : 'Reintentar conexión'}
        </button>
      )}
    </div>
  );
};
