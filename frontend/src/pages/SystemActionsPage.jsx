import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import axiosClient from '../api/axiosClient';
import useAppStore from '../store/useAppStore';
import { useAuthStore } from '../store/useAuthStore';

const SystemActionsPage = () => {
  const [loading, setLoading] = useState(false);
  const [logoFile, setLogoFile] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [faviconFile, setFaviconFile] = useState(null);
  const [uploadingFavicon, setUploadingFavicon] = useState(false);
  const [moduleSaving, setModuleSaving] = useState(false);
  const [feedbackMsg, setFeedbackMsg] = useState(null);

  const [companyInfo, setCompanyInfo] = useState(null);
  const [loadingCompany, setLoadingCompany] = useState(false);
  const [companyError, setCompanyError] = useState(null);
  const [logoPreviewError, setLogoPreviewError] = useState(false);
  const [faviconPreviewError, setFaviconPreviewError] = useState(false);

  const { systemModules, updateSystemModules } = useAppStore();
  const { user } = useAuthStore();
  const navigate = useNavigate();
  const isAdmin = user?.rol === 'Administrador' || user?.rol?.nombre === 'Administrador';

  useEffect(() => {
    if (isAdmin) return;
    let cancelled = false;
    const fetchCompany = async () => {
      setLoadingCompany(true);
      setCompanyError(null);
      try {
        const res = await axiosClient.get('/api/v1/system/company');
        if (!cancelled) {
          setCompanyInfo(res.data || {});
        }
      } catch (err) {
        if (!cancelled) {
          setCompanyError(
            err.response?.data?.detail ||
              'No se pudieron cargar los datos de la empresa.'
          );
        }
      } finally {
        if (!cancelled) {
          setLoadingCompany(false);
        }
      }
    };
    fetchCompany();
    return () => {
      cancelled = true;
    };
  }, [isAdmin]);

  const handleSyncStates = async () => {
    if (!window.confirm("¿Está seguro que desea ejecutar la sincronización global de estados? Esto recalculará saldos y estados de todas las carteras.")) {
      return;
    }
    
    setLoading(true);
    try {
      await axiosClient.post('/api/v1/system/sync-states');
      alert("Sincronización ejecutada con éxito.");
    } catch (error) {
      alert("Error al sincronizar estados: " + error.message);
    } finally {
      setLoading(false);
    }
  };

  const handleLogoChange = (e) => {
    if (e.target.files && e.target.files[0]) {
      setLogoFile(e.target.files[0]);
    }
  };

  const handleLogoUpload = async () => {
    if (!logoFile) return;
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append('file', logoFile);
      await axiosClient.post('/api/v1/system/logo', formData, {
        headers: { 'Content-Type': 'multipart/form-data' }
      });
      alert("Logo actualizado con éxito.");
      setLogoFile(null);
      window.location.reload();
    } catch (error) {
      alert("Error al subir el logo: " + (error.response?.data?.detail || error.message));
    } finally {
      setUploading(false);
    }
  };

  const handleFaviconChange = (e) => {
    if (e.target.files && e.target.files[0]) {
      setFaviconFile(e.target.files[0]);
    }
  };

  const handleFaviconUpload = async () => {
    if (!faviconFile) return;
    setUploadingFavicon(true);
    try {
      const formData = new FormData();
      formData.append('file', faviconFile);
      await axiosClient.post('/api/v1/system/favicon', formData, {
        headers: { 'Content-Type': 'multipart/form-data' }
      });
      alert("Favicon actualizado con éxito.");
      setFaviconFile(null);
      
      // Actualizar inmediatamente el favicon en el documento
      const t = Date.now();
      const linkPng = document.getElementById('app-favicon') || document.querySelector("link[rel~='icon']");
      if (linkPng) {
        linkPng.href = `/api/v1/system/favicon?v=${t}`;
      }
      setTimeout(() => {
        window.location.reload();
      }, 300);
    } catch (error) {
      alert("Error al subir el favicon: " + (error.response?.data?.detail || error.message));
    } finally {
      setUploadingFavicon(false);
    }
  };

  const handleToggleModule = async (key) => {
    const currentStatus = systemModules[key] !== false;
    const newStatus = !currentStatus;
    const updated = {
      ...systemModules,
      [key]: newStatus
    };

    setModuleSaving(true);
    setFeedbackMsg(null);
    try {
      await updateSystemModules(updated);
      setFeedbackMsg({ type: 'success', text: `Sección "${getModuleTitle(key)}" ${newStatus ? 'habilitada' : 'deshabilitada'} correctamente.` });
      setTimeout(() => setFeedbackMsg(null), 4000);
    } catch (error) {
      setFeedbackMsg({ type: 'error', text: `Error al actualizar la sección: ${error.response?.data?.detail || error.message}` });
    } finally {
      setModuleSaving(false);
    }
  };

  const getModuleTitle = (key) => {
    switch (key) {
      case 'creditos': return 'Cartera de Créditos';
      case 'cheques': return 'Cartera de Cheques';
      case 'inversores': return 'Inversores';
      case 'finanzas': return 'Finanzas';
      default: return key;
    }
  };

  const modulesList = [
    {
      key: 'creditos',
      title: 'CARTERA DE CRÉDITOS',
      icon: '💳',
      description: 'Acceso a Dashboard de Cartera, Clientes, Créditos, Cobranzas, Facturación, Gestión de Carteras y Reportes.'
    },
    {
      key: 'cheques',
      title: 'CARTERA DE CHEQUES',
      icon: '📑',
      description: 'Acceso al módulo de operación, ingreso y negociación de cheques de pago diferido.'
    },
    {
      key: 'inversores',
      title: 'INVERSORES',
      icon: '👥',
      description: 'Acceso a la cartera de Inversores, Cuentas Comitentes, Series de Deuda y Movimientos de Deuda.'
    },
    {
      key: 'finanzas',
      title: 'FINANZAS',
      icon: '📈',
      description: 'Acceso a Liquidación de Comisiones, Bancos y Cuentas, Comprobantes, Posición de IVA y Posición de IIBB.'
    }
  ];

  const enabledModules = modulesList.filter((mod) => systemModules?.[mod.key] !== false);
  const disabledModules = modulesList.filter((mod) => systemModules?.[mod.key] === false);

  if (!isAdmin) {
    return (
      <section className="tab-content active" style={{ animation: 'fadeIn 0.4s ease' }}>
        <header className="section-header" style={{ marginBottom: '20px' }}>
          <h2>Información del Sistema</h2>
          <p>Vista informativa de solo lectura sobre secciones activas, datos de la empresa y branding.</p>
        </header>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '20px' }}>
          {/* Secciones del Sistema: Habilitadas / Deshabilitadas */}
          <div className="glass-panel" style={{ gridColumn: '1 / -1', padding: '24px', borderRadius: 'var(--radius-lg)' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '16px', flexWrap: 'wrap', gap: '10px' }}>
              <div>
                <h3 style={{ margin: 0 }}>Secciones del Sistema</h3>
                <p style={{ fontSize: '14px', color: 'var(--text-muted)', margin: '4px 0 0 0' }}>
                  Estado actual de los módulos configurados en la plataforma.
                </p>
              </div>
              <span
                style={{
                  fontSize: '11px',
                  fontWeight: '700',
                  textTransform: 'uppercase',
                  padding: '4px 10px',
                  borderRadius: '6px',
                  background: 'rgba(148, 163, 184, 0.15)',
                  color: '#cbd5e1',
                  border: '1px solid rgba(148, 163, 184, 0.3)',
                }}
              >
                Solo Lectura
              </span>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '20px' }}>
              <div>
                <h4 style={{ margin: '0 0 12px 0', color: '#34d399', fontSize: '14px', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                  Habilitadas ({enabledModules.length})
                </h4>
                {enabledModules.length === 0 ? (
                  <p style={{ fontSize: '13px', color: 'var(--text-muted)', margin: 0 }}>
                    No hay secciones habilitadas.
                  </p>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    {enabledModules.map((mod) => (
                      <div
                        key={mod.key}
                        style={{
                          padding: '14px 16px',
                          borderRadius: 'var(--radius-md)',
                          background: 'rgba(255, 255, 255, 0.03)',
                          border: '1px solid rgba(16, 185, 129, 0.25)',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
                          <span style={{ fontWeight: '700', fontSize: '14px', color: 'var(--text-primary)' }}>
                            {mod.icon} {mod.title}
                          </span>
                          <span style={{
                            fontSize: '11px',
                            fontWeight: '700',
                            textTransform: 'uppercase',
                            padding: '2px 8px',
                            borderRadius: '6px',
                            backgroundColor: 'rgba(16, 185, 129, 0.15)',
                            color: '#34d399',
                            border: '1px solid rgba(16, 185, 129, 0.3)',
                          }}>
                            Habilitado
                          </span>
                        </div>
                        <p style={{ fontSize: '12px', color: 'var(--text-muted)', margin: 0, lineHeight: '1.4' }}>
                          {mod.description}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <h4 style={{ margin: '0 0 12px 0', color: '#f87171', fontSize: '14px', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                  Deshabilitadas ({disabledModules.length})
                </h4>
                {disabledModules.length === 0 ? (
                  <p style={{ fontSize: '13px', color: 'var(--text-muted)', margin: 0 }}>
                    No hay secciones deshabilitadas.
                  </p>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    {disabledModules.map((mod) => (
                      <div
                        key={mod.key}
                        style={{
                          padding: '14px 16px',
                          borderRadius: 'var(--radius-md)',
                          background: 'rgba(0, 0, 0, 0.2)',
                          border: '1px solid rgba(239, 68, 68, 0.2)',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
                          <span style={{ fontWeight: '700', fontSize: '14px', color: 'var(--text-primary)' }}>
                            {mod.icon} {mod.title}
                          </span>
                          <span style={{
                            fontSize: '11px',
                            fontWeight: '700',
                            textTransform: 'uppercase',
                            padding: '2px 8px',
                            borderRadius: '6px',
                            backgroundColor: 'rgba(239, 68, 68, 0.15)',
                            color: '#f87171',
                            border: '1px solid rgba(239, 68, 68, 0.3)',
                          }}>
                            Deshabilitado
                          </span>
                        </div>
                        <p style={{ fontSize: '12px', color: 'var(--text-muted)', margin: 0, lineHeight: '1.4' }}>
                          {mod.description}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Datos de la Empresa */}
          <div className="glass-panel" style={{ padding: '24px', borderRadius: 'var(--radius-lg)' }}>
            <h3 style={{ marginTop: 0, marginBottom: '14px' }}>Datos de la Empresa</h3>
            {loadingCompany ? (
              <p style={{ fontSize: '14px', color: 'var(--text-muted)', margin: 0 }}>
                Cargando datos de la empresa...
              </p>
            ) : companyError ? (
              <p style={{ fontSize: '14px', color: '#f87171', margin: 0 }}>
                {companyError}
              </p>
            ) : (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '12px' }}>
                <div>
                  <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Razón Social</div>
                  <div style={{ fontSize: '14px', fontWeight: '600', marginTop: '2px' }}>{companyInfo?.razon_social || '—'}</div>
                </div>
                <div>
                  <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>CUIT</div>
                  <div style={{ fontSize: '14px', fontWeight: '600', marginTop: '2px' }}>{companyInfo?.cuit || '—'}</div>
                </div>
                <div>
                  <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Domicilio</div>
                  <div style={{ fontSize: '14px', fontWeight: '600', marginTop: '2px' }}>{companyInfo?.domicilio || '—'}</div>
                </div>
                <div>
                  <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Email de Contacto</div>
                  <div style={{ fontSize: '14px', fontWeight: '600', marginTop: '2px' }}>{companyInfo?.email_contacto || '—'}</div>
                </div>
                <div>
                  <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Teléfono</div>
                  <div style={{ fontSize: '14px', fontWeight: '600', marginTop: '2px' }}>{companyInfo?.telefono || '—'}</div>
                </div>
                <div>
                  <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Nombre Banco</div>
                  <div style={{ fontSize: '14px', fontWeight: '600', marginTop: '2px' }}>{companyInfo?.nombre_banco || '—'}</div>
                </div>
                <div>
                  <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Nro. Cuenta Bancaria</div>
                  <div style={{ fontSize: '14px', fontWeight: '600', marginTop: '2px' }}>{companyInfo?.nro_cuenta_bancaria || '—'}</div>
                </div>
                <div>
                  <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>CBU</div>
                  <div style={{ fontSize: '14px', fontWeight: '600', marginTop: '2px', wordBreak: 'break-all' }}>{companyInfo?.cbu || '—'}</div>
                </div>
                <div>
                  <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Día de Corte</div>
                  <div style={{ fontSize: '14px', fontWeight: '600', marginTop: '2px' }}>{companyInfo?.dia_corte ?? '—'}</div>
                </div>
              </div>
            )}
          </div>

          {/* Branding Activo */}
          <div className="glass-panel" style={{ padding: '24px', borderRadius: 'var(--radius-lg)' }}>
            <h3 style={{ marginTop: 0, marginBottom: '14px' }}>Branding Activo</h3>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px' }}>
              <div style={{ padding: '14px', borderRadius: '8px', background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.07)', textAlign: 'center' }}>
                <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginBottom: '10px' }}>Logo Institucional</div>
                {!logoPreviewError ? (
                  <img
                    src="/api/v1/system/logo"
                    alt="Logo de la Aplicación"
                    style={{ maxWidth: '100%', maxHeight: '72px', objectFit: 'contain' }}
                    onError={() => setLogoPreviewError(true)}
                  />
                ) : (
                  <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Sin logo personalizado</span>
                )}
              </div>
              <div style={{ padding: '14px', borderRadius: '8px', background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.07)', textAlign: 'center' }}>
                <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginBottom: '10px' }}>Favicon Activo</div>
                {!faviconPreviewError ? (
                  <img
                    src="/api/v1/system/favicon"
                    alt="Favicon de la Aplicación"
                    style={{ width: '40px', height: '40px', objectFit: 'contain' }}
                    onError={() => setFaviconPreviewError(true)}
                  />
                ) : (
                  <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Sin favicon personalizado</span>
                )}
              </div>
            </div>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="tab-content active" style={{ animation: 'fadeIn 0.4s ease' }}>
      <header className="section-header">
        <h2>Acciones del Sistema</h2>
        <p>Mantenimiento, configuración y sincronización global de la base de datos.</p>
      </header>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '20px' }}>
        
        {/* Panel de Habilitar / Deshabilitar Secciones (Solo Administradores) */}
        {isAdmin && (
          <div className="glass-panel" style={{ gridColumn: '1 / -1', padding: '24px', borderRadius: 'var(--radius-lg)' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '16px', flexWrap: 'wrap', gap: '10px' }}>
              <div>
                <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
                  Habilitar / Deshabilitar Secciones del Sistema ⚙️
                </h3>
                <p style={{ fontSize: '14px', color: 'var(--text-muted)', margin: '4px 0 0 0' }}>
                  Controla la visibilidad de los módulos en toda la aplicación. Al deshabilitar una sección, su acceso desaparecerá del menú lateral.
                </p>
              </div>
              <span style={{ fontSize: '12px', fontWeight: '600', padding: '4px 10px', borderRadius: '6px', background: 'rgba(99, 102, 241, 0.15)', color: '#818cf8', border: '1px solid rgba(99, 102, 241, 0.3)' }}>
                Exclusivo Administrador
              </span>
            </div>

            {feedbackMsg && (
              <div style={{
                padding: '10px 16px',
                borderRadius: '8px',
                marginBottom: '16px',
                fontSize: '14px',
                backgroundColor: feedbackMsg.type === 'success' ? 'rgba(16, 185, 129, 0.15)' : 'rgba(239, 68, 68, 0.15)',
                color: feedbackMsg.type === 'success' ? '#10b981' : '#f87171',
                border: `1px solid ${feedbackMsg.type === 'success' ? 'rgba(16, 185, 129, 0.3)' : 'rgba(239, 68, 68, 0.3)'}`
              }}>
                {feedbackMsg.text}
              </div>
            )}

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '16px' }}>
              {modulesList.map(mod => {
                const isActive = systemModules[mod.key] !== false;
                return (
                  <div 
                    key={mod.key} 
                    style={{
                      padding: '16px 20px',
                      borderRadius: 'var(--radius-md)',
                      background: isActive ? 'rgba(255, 255, 255, 0.03)' : 'rgba(0, 0, 0, 0.2)',
                      border: `1px solid ${isActive ? 'var(--border-color, rgba(255,255,255,0.1))' : 'rgba(255, 255, 255, 0.04)'}`,
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'space-between',
                      transition: 'all 0.2s ease',
                      opacity: isActive ? 1 : 0.75
                    }}
                  >
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <span style={{ fontSize: '20px' }}>{mod.icon}</span>
                          <span style={{ fontWeight: '700', fontSize: '15px', color: 'var(--text-primary)' }}>
                            {mod.title}
                          </span>
                        </div>
                        <span style={{
                          fontSize: '11px',
                          fontWeight: '700',
                          textTransform: 'uppercase',
                          letterSpacing: '0.5px',
                          padding: '3px 8px',
                          borderRadius: '6px',
                          backgroundColor: isActive ? 'rgba(16, 185, 129, 0.15)' : 'rgba(239, 68, 68, 0.15)',
                          color: isActive ? '#34d399' : '#f87171',
                          border: `1px solid ${isActive ? 'rgba(16, 185, 129, 0.3)' : 'rgba(239, 68, 68, 0.3)'}`
                        }}>
                          {isActive ? 'Habilitado' : 'Deshabilitado'}
                        </span>
                      </div>
                      <p style={{ fontSize: '13px', color: 'var(--text-muted)', margin: '0 0 16px 0', lineHeight: '1.4' }}>
                        {mod.description}
                      </p>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', paddingTop: '10px', borderTop: '1px solid rgba(255,255,255,0.06)' }}>
                      <label style={{ display: 'inline-flex', alignItems: 'center', gap: '10px', cursor: moduleSaving ? 'not-allowed' : 'pointer' }}>
                        <span style={{ fontSize: '13px', color: isActive ? 'var(--text-primary)' : 'var(--text-muted)' }}>
                          {isActive ? 'Visible en la app' : 'Oculto en la app'}
                        </span>
                        <div 
                          onClick={() => !moduleSaving && handleToggleModule(mod.key)}
                          style={{
                            width: '46px',
                            height: '24px',
                            backgroundColor: isActive ? 'var(--primary-color, #4f46e5)' : 'rgba(255,255,255,0.15)',
                            borderRadius: '12px',
                            position: 'relative',
                            transition: 'background-color 0.25s ease',
                            boxShadow: isActive ? '0 0 10px rgba(79, 70, 229, 0.4)' : 'none',
                            cursor: 'pointer'
                          }}
                        >
                          <div style={{
                            width: '18px',
                            height: '18px',
                            backgroundColor: '#ffffff',
                            borderRadius: '50%',
                            position: 'absolute',
                            top: '3px',
                            left: isActive ? '25px' : '3px',
                            transition: 'left 0.25s ease',
                            boxShadow: '0 2px 4px rgba(0,0,0,0.3)'
                          }} />
                        </div>
                      </label>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <div className="glass-panel" style={{ padding: '24px', borderRadius: 'var(--radius-lg)', textAlign: 'center' }}>
          <h3 style={{ marginBottom: '12px' }}>Sincronizar Estados 🔄</h3>
          <p style={{ fontSize: '14px', color: 'var(--text-muted)', marginBottom: '24px' }}>
            Recalcula y actualiza en cascada los estados de todas las cuotas, créditos y clientes en base a la fecha de hoy y los saldos de cobranza.
          </p>
          <button className="btn-primary" onClick={handleSyncStates} disabled={loading} style={{ width: '100%', maxWidth: '300px', margin: '0 auto', display: 'block' }}>
            {loading ? "Ejecutando Sincronización..." : "Ejecutar Sincronización"}
          </button>
        </div>

        <div className="glass-panel" style={{ padding: '24px', borderRadius: 'var(--radius-lg)', textAlign: 'center' }}>
          <h3 style={{ marginBottom: '12px' }}>Logo de la Aplicación 🖼️</h3>
          <p style={{ fontSize: '14px', color: 'var(--text-muted)', marginBottom: '24px' }}>
            Sube un logo personalizado para que sea visible en la barra lateral de la aplicación.
          </p>
          <input 
            type="file" 
            accept="image/*" 
            onChange={handleLogoChange} 
            style={{ marginBottom: '15px', width: '100%', maxWidth: '300px', margin: '0 auto 15px auto', display: 'block' }}
          />
          <button className="btn-primary" onClick={handleLogoUpload} disabled={!logoFile || uploading} style={{ width: '100%', maxWidth: '300px', margin: '0 auto', display: 'block' }}>
            {uploading ? "Subiendo..." : "Subir Logo"}
          </button>
        </div>

        <div className="glass-panel" style={{ padding: '24px', borderRadius: 'var(--radius-lg)', textAlign: 'center' }}>
          <h3 style={{ marginBottom: '12px' }}>Favicon de la Aplicación 🌐</h3>
          <p style={{ fontSize: '14px', color: 'var(--text-muted)', marginBottom: '24px' }}>
            Sube un favicon personalizado (.ico, .png, .svg) para la pestaña del navegador.
          </p>
          <input 
            type="file" 
            accept=".ico,image/x-icon,image/png,image/svg+xml,image/*" 
            onChange={handleFaviconChange} 
            style={{ marginBottom: '15px', width: '100%', maxWidth: '300px', margin: '0 auto 15px auto', display: 'block' }}
          />
          <button className="btn-primary" onClick={handleFaviconUpload} disabled={!faviconFile || uploadingFavicon} style={{ width: '100%', maxWidth: '300px', margin: '0 auto', display: 'block' }}>
            {uploadingFavicon ? "Subiendo..." : "Subir Favicon"}
          </button>
        </div>
        <div className="glass-panel" style={{ padding: '24px', borderRadius: 'var(--radius-lg)', textAlign: 'center' }}>
          <h3 style={{ marginBottom: '12px' }}>Facturación Electrónica ARCA 🏛️</h3>
          <p style={{ fontSize: '14px', color: 'var(--text-muted)', marginBottom: '24px' }}>
            Gestiona los certificados digitales X.509 (.csr / .crt), el entorno fiscal (Mock, Homologación o Producción), el Punto de Venta por defecto y los valores por defecto para la exportación CSV a Contabilium.
          </p>
          <button className="btn-primary" onClick={() => navigate('/configuracion/arca')} style={{ width: '100%', maxWidth: '300px', margin: '0 auto', display: 'block' }}>
            Configurar ARCA / Certificados
          </button>
        </div>
      </div>
    </section>
  );
};

export default SystemActionsPage;
