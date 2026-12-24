import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import Sidebar from './Sidebar';
import { useEffect, useRef, useCallback, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import useAppStore from '../store/useAppStore';
import { Menu, BookOpen, CheckCircle2, X } from 'lucide-react';
import ChangeMyPasswordModal from './ChangeMyPasswordModal';
import FacturacionBatchModal from './FacturacionBatchModal';
import { useAuthStore } from '../store/useAuthStore';
import { useFacturacionLoteStore } from '../store/useFacturacionLoteStore';
import axiosClient from '../api/axiosClient';
import { ROLES_ARCA_STATUS, getUserRole, hasRole, isExternalUser } from '../utils/roles';

const INACTIVITY_TIME = 30 * 60 * 1000; // 30 minutes
const REFRESH_INTERVAL = 14 * 60 * 1000; // 14 minutes (before backend expiration)
const ACTIVITY_THROTTLE_MS = 1000; // Throttle timer resets for high-frequency events
const ACTIVE_BATCH_POLL_MS = 1500;
const IDLE_BATCH_POLL_MS = 10000;

const MainLayout = () => {
  const queryClient = useQueryClient();
  const { fetchAuxiliares, checkApiStatus, fetchSystemModules } = useAppStore();
  const { user, login, refreshSession, logout } = useAuthStore();
  const {
    activo,
    isLocked,
    summaryLote,
    completionToast,
    pollActiveLote,
    dismissToast,
  } = useFacturacionLoteStore();
  const location = useLocation();
  const navigate = useNavigate();
  const [showPasswordModal, setShowPasswordModal] = useState(false);
  const [isSidebarOpen, setIsSidebarOpen] = useState(true);
  const [arcaAlertData, setArcaAlertData] = useState(null);
  const [downloadingInstructivo, setDownloadingInstructivo] = useState(false);
  const isExternal = isExternalUser(user);
  const isBatchModalOpen = Boolean(isLocked || activo || summaryLote);

  const timeoutRef = useRef(null);
  const intervalRef = useRef(null);
  const lastActivityRef = useRef(0);
  const handleLogoutRef = useRef(null);
  const isBatchModalOpenRef = useRef(isBatchModalOpen);
  const userRef = useRef(user);
  const pathnameRef = useRef(location.pathname);

  useEffect(() => {
    isBatchModalOpenRef.current = isBatchModalOpen;
  }, [isBatchModalOpen]);

  useEffect(() => {
    userRef.current = user;
  }, [user]);

  useEffect(() => {
    pathnameRef.current = location.pathname;
  }, [location.pathname]);

  const handleLogout = useCallback(async (isAuto = false) => {
    const auto = isAuto === true;
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    if (intervalRef.current) clearInterval(intervalRef.current);
    try {
      await axiosClient.post('/api/auth/logout');
    } catch (e) {
      console.error('Logout failed', e);
    }
    useFacturacionLoteStore.getState().resetAll();
    logout();
    queryClient.clear();
    if (auto) {
      alert("Su sesión ha expirado por inactividad. Por favor, vuelva a iniciar sesión.");
    }
    navigate('/login');
  }, [logout, navigate, queryClient]);

  useEffect(() => {
    handleLogoutRef.current = handleLogout;
  }, [handleLogout]);

  const resetInactivityTimer = useCallback((force = false) => {
    if (isBatchModalOpenRef.current) {
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
        timeoutRef.current = null;
      }
      return;
    }
    const now = Date.now();
    if (!force && now - lastActivityRef.current < ACTIVITY_THROTTLE_MS) {
      return;
    }
    lastActivityRef.current = now;
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    timeoutRef.current = setTimeout(() => {
      if (isBatchModalOpenRef.current) return;
      handleLogoutRef.current?.(true);
    }, INACTIVITY_TIME);
  }, []);

  useEffect(() => {
    checkApiStatus();
    fetchAuxiliares();
    fetchSystemModules();

    if (isExternalUser(user) || !hasRole(user, ROLES_ARCA_STATUS)) {
      setArcaAlertData(null);
      return;
    }

    const dismissed = sessionStorage.getItem('arca_cert_alert_dismissed');
    if (dismissed !== 'true') {
      axiosClient
        .get('/api/v1/system/arca/status')
        .then((res) => {
          if (res.data && res.data.alerta_vencimiento === true) {
            setArcaAlertData(res.data);
          }
        })
        .catch(() => {
          // Ignorar errores silenciosamente al verificar estado de certificado
        });
    }
  }, [checkApiStatus, fetchAuxiliares, fetchSystemModules, user?.id]);

  const handleDismissArcaAlert = () => {
    sessionStorage.setItem('arca_cert_alert_dismissed', 'true');
    setArcaAlertData(null);
  };

  const handleGoToArcaConfig = () => {
    sessionStorage.setItem('arca_cert_alert_dismissed', 'true');
    setArcaAlertData(null);
    navigate('/configuracion/arca');
  };

  const handleDownloadInstructivo = async () => {
    setDownloadingInstructivo(true);
    const endpoint = isExternal
      ? '/api/v1/system/instructivo-externo'
      : '/api/v1/system/instructivo';
    const downloadFilename = isExternal
      ? 'Instructivo_Externo_Credit_Manager.pdf'
      : 'Instructivo_Credit_Manager.pdf';
    try {
      const response = await axiosClient.get(endpoint, {
        responseType: 'blob',
      });
      const blob = new Blob([response.data], { type: 'application/pdf' });
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', downloadFilename);
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
    } catch (error) {
      let detail = error.response?.data?.detail;
      if (!detail && error.response?.data instanceof Blob) {
        try {
          const text = await error.response.data.text();
          const parsed = JSON.parse(text);
          detail = parsed?.detail;
        } catch {
          // ignore non-JSON blob error bodies
        }
      }
      alert('Error al descargar el instructivo: ' + (detail || error.message));
    } finally {
      setDownloadingInstructivo(false);
    }
  };

  useEffect(() => {
    const events = ['mousemove', 'keydown', 'click', 'scroll'];
    const onActivity = () => resetInactivityTimer(false);
    events.forEach((event) => window.addEventListener(event, onActivity, { passive: true }));

    resetInactivityTimer(true);

    return () => {
      events.forEach((event) => window.removeEventListener(event, onActivity));
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
    };
  }, [resetInactivityTimer]);

  useEffect(() => {
    if (isBatchModalOpen) {
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
        timeoutRef.current = null;
      }
    } else {
      resetInactivityTimer(true);
    }
  }, [isBatchModalOpen, resetInactivityTimer]);

  const hasUser = Boolean(user);

  useEffect(() => {
    if (!hasUser) return undefined;

    const triggerPoll = () => {
      if (
        typeof document !== 'undefined' &&
        document.visibilityState === 'hidden' &&
        !isLocked &&
        !activo
      ) {
        return;
      }
      pollActiveLote({
        user: userRef.current,
        pathname: pathnameRef.current,
      });
    };

    pollActiveLote({ user: userRef.current, pathname: location.pathname });

    const onVisibilityOrFocus = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return;
      }
      pollActiveLote({
        user: userRef.current,
        pathname: pathnameRef.current,
      });
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityOrFocus);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('focus', onVisibilityOrFocus);
    }

    const pollMs = isLocked || activo ? ACTIVE_BATCH_POLL_MS : IDLE_BATCH_POLL_MS;
    const pollInterval = setInterval(triggerPoll, pollMs);

    return () => {
      clearInterval(pollInterval);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityOrFocus);
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', onVisibilityOrFocus);
      }
    };
  }, [user?.id, hasUser, isLocked, activo, pollActiveLote, location.pathname]);

  useEffect(() => {
    if (!completionToast) return undefined;
    const timer = setTimeout(() => {
      dismissToast();
    }, 6000);
    return () => clearTimeout(timer);
  }, [completionToast, dismissToast]);

  useEffect(() => {
    intervalRef.current = setInterval(async () => {
      try {
        const response = await axiosClient.post('/api/auth/refresh');
        if (response.data && response.data.access_token) {
          if (typeof refreshSession === 'function') {
            refreshSession(response.data.user, response.data.access_token);
          } else {
            login(response.data.user, response.data.access_token);
          }
        }
      } catch (error) {
        console.error("Error refreshing token", error);
        // If refresh fails, let it be (axios interceptor might catch it on next call or we log out)
      }
    }, REFRESH_INTERVAL);

    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
    };
  }, [login, refreshSession]);


  return (
    <div className="app-container">
      {isSidebarOpen && <Sidebar />}
      <main className="main-content">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '24px' }}>
          <div>
            <button className="btn-secondary" onClick={() => setIsSidebarOpen(!isSidebarOpen)} style={{ padding: '8px', display: 'flex', alignItems: 'center', justifyContent: 'center' }} title={isSidebarOpen ? "Ocultar menú" : "Mostrar menú"}>
              <Menu size={20} />
            </button>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '15px' }}>
            {user && (
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', marginRight: '10px' }}>
                <span style={{ fontWeight: '600', color: 'var(--text-primary)' }}>{user.nombre || user.nombre_completo}</span>
                <span style={{ fontSize: '0.8em', color: 'var(--text-secondary)' }}>
                  {typeof user.rol === 'string' ? user.rol : user.rol?.nombre || 'Usuario'}
                </span>
              </div>
            )}
            <button
              type="button"
              className="btn-secondary"
              onClick={handleDownloadInstructivo}
              disabled={downloadingInstructivo}
              title={
                isExternal
                  ? 'Descargar Instructivo para Usuarios Externos (PDF)'
                  : 'Descargar Instructivo (PDF)'
              }
              style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}
            >
              <BookOpen size={16} />
              {downloadingInstructivo
                ? 'Descargando...'
                : isExternal
                  ? 'Instructivo Externo'
                  : 'Instructivo'}
            </button>
            <button className="btn-secondary" onClick={() => setShowPasswordModal(true)}>
              Cambiar Contraseña
            </button>
            <button className="btn-secondary" onClick={() => handleLogout(false)}>
              Cerrar Sesión
            </button>
          </div>
        </div>
        <Outlet />
        <FacturacionBatchModal />
        {completionToast && (
          <div
            role="status"
            data-testid="facturacion-completion-toast"
            style={{
              position: 'fixed',
              bottom: '24px',
              right: '24px',
              zIndex: 9998,
              maxWidth: '420px',
              padding: '14px 16px',
              borderRadius: 'var(--radius-md)',
              background: 'rgba(15, 23, 42, 0.96)',
              border: '1px solid rgba(16, 185, 129, 0.5)',
              boxShadow: '0 12px 32px rgba(0, 0, 0, 0.45)',
              color: '#ecfdf5',
              display: 'flex',
              alignItems: 'center',
              gap: '12px',
              fontSize: '13px',
            }}
          >
            <CheckCircle2 size={18} color="#34d399" style={{ flexShrink: 0 }} />
            <span style={{ flex: 1 }}>{completionToast.message}</span>
            <button
              type="button"
              onClick={dismissToast}
              aria-label="Cerrar aviso"
              style={{
                background: 'transparent',
                border: 'none',
                color: '#94a3b8',
                cursor: 'pointer',
                padding: '2px',
                display: 'inline-flex',
              }}
            >
              <X size={16} />
            </button>
          </div>
        )}
        {showPasswordModal && (
          <ChangeMyPasswordModal 
            onClose={() => setShowPasswordModal(false)} 
            onSuccess={() => setShowPasswordModal(false)} 
          />
        )}
        {arcaAlertData && (
          <div
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 9999,
              backgroundColor: 'rgba(0, 0, 0, 0.72)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '20px',
            }}
          >
            <div
              className="glass-panel"
              style={{
                maxWidth: '480px',
                width: '100%',
                padding: '28px',
                borderRadius: 'var(--radius-lg)',
                border: '1px solid rgba(245, 158, 11, 0.5)',
                boxShadow: '0 20px 50px rgba(0, 0, 0, 0.6)',
              }}
            >
              <h3
                style={{
                  marginTop: 0,
                  marginBottom: '12px',
                  color:
                    arcaAlertData.estado_vigencia === 'VENCIDO'
                      ? '#f87171'
                      : '#fbbf24',
                }}
              >
                {arcaAlertData.estado_vigencia === 'VENCIDO'
                  ? 'Certificado Digital ARCA Vencido'
                  : 'Alerta de Vencimiento de Certificado ARCA'}
              </h3>
              <p
                style={{
                  fontSize: '14px',
                  color: 'var(--text-primary)',
                  lineHeight: '1.5',
                  marginBottom: '12px',
                }}
              >
                {arcaAlertData.estado_vigencia === 'VENCIDO' ? (
                  <>
                    El certificado digital X.509 utilizado para facturación
                    electrónica en ARCA se encuentra <strong>vencido</strong> (
                    {Math.abs(arcaAlertData.dias_restantes ?? 0)} días desde su
                    expiración).
                  </>
                ) : (
                  <>
                    El certificado digital X.509 de ARCA vencerá en{' '}
                    <strong>{arcaAlertData.dias_restantes} días</strong>. Renueve
                    el certificado con anticipación para evitar interrupciones en
                    la emisión de comprobantes electrónicos.
                  </>
                )}
              </p>
              {arcaAlertData.fecha_vencimiento && (
                <p
                  style={{
                    fontSize: '12px',
                    color: 'var(--text-muted)',
                    marginBottom: '20px',
                  }}
                >
                  Fecha de vencimiento:{' '}
                  <strong>
                    {new Date(arcaAlertData.fecha_vencimiento).toLocaleDateString(
                      'es-AR'
                    )}
                  </strong>
                </p>
              )}
              <div
                style={{
                  display: 'flex',
                  gap: '12px',
                  justifyContent: 'flex-end',
                  marginTop: '18px',
                }}
              >
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={handleDismissArcaAlert}
                >
                  Entendido
                </button>
                {getUserRole(user) === 'Administrador' && (
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={handleGoToArcaConfig}
                  >
                    Ir a Configuración ARCA
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
};

export default MainLayout;
