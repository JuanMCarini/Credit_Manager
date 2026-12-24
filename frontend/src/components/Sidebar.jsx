import React from 'react';
import { NavLink } from 'react-router-dom';
import useAppStore from '../store/useAppStore';
import { useAuthStore } from '../store/useAuthStore';
import {
  ROLES_ADMIN_ONLY,
  ROLES_AUXILIARES_READ,
  ROLES_CARTERAS_OPERACIONES_READ,
  ROLES_CARTERAS_OPERACIONES_WRITE,
  ROLES_CHEQUES_READ,
  ROLES_CLIENTES_INTERNAL_READ,
  ROLES_CLIENTES_WRITE,
  ROLES_COBRANZAS_READ,
  ROLES_COBRANZAS_WRITE,
  ROLES_CREDITOS_ORIGINATION,
  ROLES_CREDITOS_PROCESOS,
  ROLES_CREDITOS_READ,
  ROLES_DASHBOARD_GLOBAL,
  ROLES_FACTURACION_CREDITOS_READ,
  ROLES_FINANZAS_READ,
  ROLES_INVERSORES_READ,
  ROLES_LIQUIDACIONES_READ,
  ROLES_LIQUIDACIONES_WRITE,
  ROLES_PAPELERIA_READ,
  ROLES_REPORTES_REGULADOS,
  ROLES_REPORTES_SALDOS,
  ROLES_SIMULATION,
  ROLES_USUARIOS,
  getDefaultHomeRoute,
  getUserRole,
  hasRole,
  isExternalUser,
} from '../utils/roles';

const NavGroup = ({ title, icon, children }) => {
  const [isOpen, setIsOpen] = React.useState(false);
  return (
    <div className="nav-group">
      <div className="nav-group-header" onClick={() => setIsOpen(!isOpen)} style={{ display: 'flex', alignItems: 'center', padding: '10px 15px', cursor: 'pointer', color: 'var(--text-secondary)', fontSize: '0.85em', textTransform: 'uppercase', letterSpacing: '1px' }}>
        {icon && <span style={{ marginRight: '10px' }}>{icon}</span>}
        <span style={{ flex: 1 }}>{title}</span>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ transform: isOpen ? 'rotate(180deg)' : 'rotate(0)', transition: 'transform 0.2s' }}>
          <polyline points="6 9 12 15 18 9"></polyline>
        </svg>
      </div>
      {isOpen && <div className="nav-group-items" style={{ display: 'flex', flexDirection: 'column', paddingLeft: '10px' }}>
        {children}
      </div>}
    </div>
  );
};

const Sidebar = () => {
  const { apiStatus, systemModules } = useAppStore();
  const { user } = useAuthStore();

  const isOnline = apiStatus.includes('Conectado');
  const userRole = getUserRole(user);
  const isExternal = isExternalUser(user);
  const isGerenteExterno = userRole === 'Gerente Externo';
  const assignedSocios = Array.isArray(user?.socios_asignados) ? user.socios_asignados : [];

  const creditosModuleOn = systemModules?.creditos !== false;
  const chequesModuleOn = systemModules?.cheques !== false;
  const inversoresModuleOn = systemModules?.inversores !== false;
  const finanzasModuleOn = systemModules?.finanzas !== false;

  // Visibilidad por rol para usuarios internos
  const canSeeDashboardGlobal = creditosModuleOn && hasRole(user, ROLES_DASHBOARD_GLOBAL);
  const canSeeSimulation = creditosModuleOn && hasRole(user, ROLES_SIMULATION);

  const canSeeClientes = creditosModuleOn && hasRole(user, ROLES_CLIENTES_INTERNAL_READ);
  const canCreateCliente = creditosModuleOn && hasRole(user, ROLES_CLIENTES_WRITE);

  const canSeeCreditos = creditosModuleOn && hasRole(user, ROLES_CREDITOS_READ);
  const canOriginateCredito = creditosModuleOn && hasRole(user, ROLES_CREDITOS_ORIGINATION);
  const canSeeCreditosProcesos = creditosModuleOn && hasRole(user, ROLES_CREDITOS_PROCESOS);

  const canSeeCobranzas = creditosModuleOn && hasRole(user, ROLES_COBRANZAS_READ);
  const canWriteCobranzas = creditosModuleOn && hasRole(user, ROLES_COBRANZAS_WRITE);

  const canSeeFacturacionCreditos = creditosModuleOn && hasRole(user, ROLES_FACTURACION_CREDITOS_READ);

  const canSeeCarterasOps = creditosModuleOn && hasRole(user, ROLES_CARTERAS_OPERACIONES_READ);
  const canWriteCarterasOps = creditosModuleOn && hasRole(user, ROLES_CARTERAS_OPERACIONES_WRITE);
  const canSeeLiquidaciones = creditosModuleOn && hasRole(user, ROLES_LIQUIDACIONES_READ);
  const canWriteLiquidaciones = creditosModuleOn && hasRole(user, ROLES_LIQUIDACIONES_WRITE);

  const canSeeReportesSaldos = creditosModuleOn && hasRole(user, ROLES_REPORTES_SALDOS);
  const canSeeReportesRegulados = creditosModuleOn && hasRole(user, ROLES_REPORTES_REGULADOS);
  const canSeeReportes = canSeeReportesSaldos || canSeeReportesRegulados;

  const showCreditosGroup =
    canSeeSimulation ||
    canSeeClientes ||
    canSeeCreditos ||
    canSeeCobranzas ||
    canSeeFacturacionCreditos ||
    canSeeCarterasOps ||
    canSeeLiquidaciones ||
    canSeeReportes;

  const showCheques = !isExternal && chequesModuleOn && hasRole(user, ROLES_CHEQUES_READ);
  const showInversores = !isExternal && inversoresModuleOn && hasRole(user, ROLES_INVERSORES_READ);
  const showFinanzas = !isExternal && finanzasModuleOn && hasRole(user, ROLES_FINANZAS_READ);

  const canSeeAuxiliares = hasRole(user, ROLES_AUXILIARES_READ);
  const canSeeAdminSystem = hasRole(user, ROLES_ADMIN_ONLY);
  const canManageUsers = hasRole(user, ROLES_USUARIOS);
  const canSeePapeleria = creditosModuleOn && hasRole(user, ROLES_PAPELERIA_READ);

  const showConfiguracion =
    !isExternal &&
    (canSeeAuxiliares || canSeeAdminSystem || canManageUsers || canSeePapeleria);

  const defaultHome = getDefaultHomeRoute(user, systemModules) || '/';

  const [logoError, setLogoError] = React.useState(false);

  const renderLiquidacionesItems = () => (
    <>
      <NavLink to="/liquidaciones-cartera" className={({ isActive }) => isActive ? 'nav-item active' : 'nav-item'}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
          <polyline points="14 2 14 8 20 8" />
          <line x1="16" y1="13" x2="8" y2="13" />
          <line x1="16" y1="17" x2="8" y2="17" />
          <polyline points="10 9 9 9 8 9" />
        </svg>
        Ver Listado
      </NavLink>
      {canWriteLiquidaciones && (
        <NavLink to="/procesar-liquidaciones" className={({ isActive }) => isActive ? 'nav-item active' : 'nav-item'}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />
          </svg>
          Procesar Nuevas
        </NavLink>
      )}
    </>
  );

  return (
    <aside className="sidebar glass-panel">
      <NavLink 
        to={defaultHome}
        className="logo-container" 
        style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', textDecoration: 'none', color: 'inherit' }}
      >
        {!logoError ? (
          <img 
            src="/api/v1/system/logo" 
            alt="App Logo" 
            style={{ maxWidth: '100%', maxHeight: '80px', objectFit: 'contain' }}
            onError={() => setLogoError(true)}
          />
        ) : (
          <div style={{ textAlign: 'center' }}>
            <h1 className="logo-text">Credit<span>Manager</span></h1>
            <p className="logo-subtext">Core Engine API</p>
          </div>
        )}
      </NavLink>

      <nav className="nav-menu">
        {isExternal ? (
          <>
            {assignedSocios.length > 0 && (
              <div
                style={{
                  padding: '8px 14px',
                  marginBottom: '10px',
                  borderRadius: '8px',
                  background: 'rgba(59, 130, 246, 0.1)',
                  border: '1px solid rgba(59, 130, 246, 0.25)',
                  fontSize: '0.78em',
                  color: 'var(--text-secondary)',
                }}
              >
                <div style={{ fontWeight: 600, color: 'var(--text-primary)', marginBottom: '2px' }}>
                  Socios habilitados
                </div>
                <div>{assignedSocios.map((s) => s.razon_social).join(', ')}</div>
              </div>
            )}

            <NavLink to="/alta-credito" className={({ isActive }) => isActive ? 'nav-item active' : 'nav-item'}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
                <line x1="16" y1="2" x2="16" y2="6" />
                <line x1="8" y1="2" x2="8" y2="6" />
                <line x1="3" y1="10" x2="21" y2="10" />
                <path d="M12 14v4" />
                <path d="M10 16h4" />
              </svg>
              Alta de Crédito
            </NavLink>

            <NavLink to="/simulation" className={({ isActive }) => isActive ? 'nav-item active' : 'nav-item'}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />
              </svg>
              Simulador de Cuotas
            </NavLink>

            <NavLink to="/creditos" className={({ isActive }) => isActive ? 'nav-item active' : 'nav-item'}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <rect x="2" y="5" width="20" height="14" rx="2" ry="2" />
                <line x1="2" y1="10" x2="22" y2="10" />
              </svg>
              Listado de Créditos
            </NavLink>

            <NavLink to="/clientes" className={({ isActive }) => isActive ? 'nav-item active' : 'nav-item'}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
                <circle cx="9" cy="7" r="4" />
                <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
                <path d="M16 3.13a4 4 0 0 1 0 7.75" />
              </svg>
              Listado de Clientes
            </NavLink>

            {isGerenteExterno && (
              <NavLink to="/usuarios" className={({ isActive }) => isActive ? 'nav-item active' : 'nav-item'}>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
                  <circle cx="9" cy="7" r="4" />
                  <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
                  <path d="M16 3.13a4 4 0 0 1 0 7.75" />
                </svg>
                Equipo / Usuarios
              </NavLink>
            )}
          </>
        ) : (
          <>
            {canSeeDashboardGlobal && (
              <NavLink to="/dashboard-cartera" className={({ isActive }) => isActive ? 'nav-item active' : 'nav-item'}>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M21.21 15.89A10 10 0 1 1 8 2.83"></path>
                  <path d="M22 12A10 10 0 0 0 12 2v10z"></path>
                </svg>
                Dashboard
              </NavLink>
            )}

            {showCreditosGroup && (
              <NavGroup title="Cartera de Créditos" icon={
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="2" y="7" width="20" height="14" rx="2" ry="2"></rect>
                  <path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"></path>
                </svg>
              }>
                {canSeeSimulation && (
                  <NavLink to="/simulation" className={({ isActive }) => isActive ? 'nav-item active' : 'nav-item'}>
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />
                    </svg>
                    Simular Cuotas
                  </NavLink>
                )}

                {canSeeClientes && (
                  <NavGroup title="Clientes">
                    <NavLink to="/dashboard-clientes" className={({ isActive }) => isActive ? 'nav-item active' : 'nav-item'}>
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M21.21 15.89A10 10 0 1 1 8 2.83"></path>
                        <path d="M22 12A10 10 0 0 0 12 2v10z"></path>
                      </svg>
                      Dashboard
                    </NavLink>
                    <NavLink to="/clientes" className={({ isActive }) => isActive ? 'nav-item active' : 'nav-item'}>
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
                        <circle cx="9" cy="7" r="4" />
                        <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
                        <path d="M16 3.13a4 4 0 0 1 0 7.75" />
                      </svg>
                      Listado de Clientes
                    </NavLink>
                    {canCreateCliente && (
                      <NavLink to="/alta-cliente" className={({ isActive }) => isActive ? 'nav-item active' : 'nav-item'}>
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
                          <circle cx="8.5" cy="7" r="4" />
                          <line x1="20" y1="8" x2="20" y2="14" />
                          <line x1="23" y1="11" x2="17" y2="11" />
                        </svg>
                        Alta de Cliente
                      </NavLink>
                    )}
                  </NavGroup>
                )}

                {canSeeCreditos && (
                  <NavGroup title="Créditos">
                    <NavLink to="/creditos" className={({ isActive }) => isActive ? 'nav-item active' : 'nav-item'}>
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <rect x="2" y="5" width="20" height="14" rx="2" ry="2" />
                        <line x1="2" y1="10" x2="22" y2="10" />
                      </svg>
                      Listado de Créditos
                    </NavLink>
                    {canOriginateCredito && (
                      <NavLink to="/alta-credito" className={({ isActive }) => isActive ? 'nav-item active' : 'nav-item'}>
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
                          <line x1="16" y1="2" x2="16" y2="6" />
                          <line x1="8" y1="2" x2="8" y2="6" />
                          <line x1="3" y1="10" x2="21" y2="10" />
                          <path d="M12 14v4" />
                          <path d="M10 16h4" />
                        </svg>
                        Alta de Crédito
                      </NavLink>
                    )}
                    {canSeeCreditosProcesos && (
                      <NavLink to="/creditos-procesos" className={({ isActive }) => isActive ? 'nav-item active' : 'nav-item'}>
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                          <polyline points="17 8 12 3 7 8" />
                          <line x1="12" y1="3" x2="12" y2="15" />
                        </svg>
                        Procesos
                      </NavLink>
                    )}
                  </NavGroup>
                )}

                {canSeeCobranzas && (
                  <NavGroup title="Cobranzas">
                    <NavLink to="/cobranzas" className={({ isActive }) => isActive ? 'nav-item active' : 'nav-item'}>
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <line x1="12" y1="1" x2="12" y2="23" />
                        <path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />
                      </svg>
                      Ver Listado
                    </NavLink>
                    {canWriteCobranzas && (
                      <NavLink to="/procesamiento-cobranzas" className={({ isActive }) => isActive ? 'nav-item active' : 'nav-item'}>
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <path d="M9 2v20" />
                          <path d="M14 5H6.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H3" />
                          <line x1="20" y1="8" x2="20" y2="14" />
                          <line x1="23" y1="11" x2="17" y2="11" />
                        </svg>
                        Ingreso de Cobranzas
                      </NavLink>
                    )}
                  </NavGroup>
                )}

                {canSeeFacturacionCreditos && (
                  <NavGroup title="Facturación">
                    <NavLink to="/facturacion" className={({ isActive }) => isActive ? 'nav-item active' : 'nav-item'}>
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect>
                        <line x1="16" y1="2" x2="16" y2="6"></line>
                        <line x1="8" y1="2" x2="8" y2="6"></line>
                        <line x1="3" y1="10" x2="21" y2="10"></line>
                      </svg>
                      Facturación
                    </NavLink>
                  </NavGroup>
                )}

                {canSeeCarterasOps ? (
                  <NavGroup title="Carteras">
                    <NavLink to="/operaciones-cartera" className={({ isActive }) => isActive ? 'nav-item active' : 'nav-item'}>
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M22 12h-4l-3 9L9 3l-3 9H2" />
                      </svg>
                      Gestión de Operaciones
                    </NavLink>
                    {canWriteCarterasOps && (
                      <NavLink to="/nueva-operacion-cartera" className={({ isActive }) => isActive ? 'nav-item active' : 'nav-item'}>
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line>
                        </svg>
                        Nueva Operación
                      </NavLink>
                    )}
                    {canSeeLiquidaciones && (
                      <NavGroup title="Liquidaciones">
                        {renderLiquidacionesItems()}
                      </NavGroup>
                    )}
                  </NavGroup>
                ) : (
                  canSeeLiquidaciones && (
                    <NavGroup title="Liquidaciones">
                      {renderLiquidacionesItems()}
                    </NavGroup>
                  )
                )}

                {canSeeReportes && (
                  <NavGroup title="Reportes">
                    {canSeeReportesSaldos && (
                      <NavLink to="/balances" className={({ isActive }) => isActive ? 'nav-item active' : 'nav-item'}>
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                          <polyline points="14 2 14 8 20 8" />
                          <line x1="16" y1="13" x2="8" y2="13" />
                          <line x1="16" y1="17" x2="8" y2="17" />
                          <polyline points="10 9 9 9 8 9" />
                        </svg>
                        Reportes de Saldos
                      </NavLink>
                    )}
                    {canSeeReportesRegulados && (
                      <NavLink to="/reportes/bcra" className={({ isActive }) => isActive ? 'nav-item active' : 'nav-item'}>
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"></path>
                          <polyline points="3.27 6.96 12 12.01 20.73 6.96"></polyline>
                          <line x1="12" y1="22.08" x2="12" y2="12" />
                        </svg>
                        Reportes Regulados
                      </NavLink>
                    )}
                  </NavGroup>
                )}
              </NavGroup>
            )}

            {showCheques && (
              <NavGroup title="Cartera de Cheques" icon={
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="2" y="6" width="20" height="12" rx="2" ry="2"></rect>
                  <circle cx="12" cy="12" r="2"></circle>
                  <path d="M6 12h.01M18 12h.01"></path>
                </svg>
              }>
                <NavLink to="/cheques" className={({ isActive }) => isActive ? 'nav-item active' : 'nav-item'}>
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M22 12h-4l-3 9L9 3l-3 9H2" />
                  </svg>
                  Operar Cheques
                </NavLink>
              </NavGroup>
            )}
            
            {showInversores && (
              <NavGroup title="Inversores" icon={
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
                  <circle cx="9" cy="7" r="4" />
                  <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
                  <path d="M16 3.13a4 4 0 0 1 0 7.75" />
                </svg>
              }>
                <NavLink to="/inversores" className={({ isActive }) => isActive ? 'nav-item active' : 'nav-item'}>
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
                    <circle cx="9" cy="7" r="4" />
                  </svg>
                  Inversores
                </NavLink>
                <NavLink to="/cuentas-comitentes" className={({ isActive }) => isActive ? 'nav-item active' : 'nav-item'}>
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="2" y="5" width="20" height="14" rx="2" ry="2"></rect>
                    <line x1="2" y1="10" x2="22" y2="10"></line>
                  </svg>
                  Cuentas Comitentes
                </NavLink>
                <NavLink to="/series" className={({ isActive }) => isActive ? 'nav-item active' : 'nav-item'}>
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                    <polyline points="14 2 14 8 20 8"></polyline>
                    <line x1="16" y1="13" x2="8" y2="13"></line>
                    <line x1="16" y1="17" x2="8" y2="17"></line>
                  </svg>
                  Series de Deuda
                </NavLink>
                <NavLink to="/movimientos-deuda" className={({ isActive }) => isActive ? 'nav-item active' : 'nav-item'}>
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <line x1="12" y1="1" x2="12" y2="23" />
                    <path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />
                  </svg>
                  Movimientos
                </NavLink>
              </NavGroup>
            )}

            {showFinanzas && (
              <NavGroup title="Finanzas" icon={
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="23 6 13.5 15.5 8.5 10.5 1 18"></polyline>
                  <polyline points="17 6 23 6 23 12"></polyline>
                </svg>
              }>
                <NavLink to="/finanzas" className={({ isActive }) => isActive ? 'nav-item active' : 'nav-item'}>
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M12 1v22M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"></path>
                  </svg>
                  Liquidación de Comisiones
                </NavLink>
                <NavLink to="/bancos" className={({ isActive }) => isActive ? 'nav-item active' : 'nav-item'}>
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="2" y="5" width="20" height="14" rx="2" ry="2"></rect>
                    <line x1="2" y1="10" x2="22" y2="10"></line>
                  </svg>
                  Bancos y Cuentas
                </NavLink>
                <NavLink to="/comprobantes" className={({ isActive }) => isActive ? 'nav-item active' : 'nav-item'}>
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                    <polyline points="14 2 14 8 20 8"></polyline>
                    <line x1="16" y1="13" x2="8" y2="13"></line>
                    <line x1="16" y1="17" x2="8" y2="17"></line>
                    <polyline points="10 9 9 9 8 9"></polyline>
                  </svg>
                  Comprobantes
                </NavLink>
                <NavLink to="/finanzas/facturacion-arca" className={({ isActive }) => isActive ? 'nav-item active' : 'nav-item'}>
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect>
                    <line x1="16" y1="2" x2="16" y2="6"></line>
                    <line x1="8" y1="2" x2="8" y2="6"></line>
                    <line x1="3" y1="10" x2="21" y2="10"></line>
                  </svg>
                  Facturación ARCA
                </NavLink>
                <NavLink to="/posicion-iva" className={({ isActive }) => isActive ? 'nav-item active' : 'nav-item'}>
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                    <polyline points="14 2 14 8 20 8"></polyline>
                    <line x1="16" y1="13" x2="8" y2="13"></line>
                    <line x1="16" y1="17" x2="8" y2="17"></line>
                    <polyline points="10 9 9 9 8 9"></polyline>
                  </svg>
                  Posición de IVA
                </NavLink>
                <NavLink to="/posicion-iibb" className={({ isActive }) => isActive ? 'nav-item active' : 'nav-item'}>
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                    <polyline points="14 2 14 8 20 8"></polyline>
                    <line x1="16" y1="13" x2="8" y2="13"></line>
                    <line x1="16" y1="17" x2="8" y2="17"></line>
                    <polyline points="10 9 9 9 8 9"></polyline>
                  </svg>
                  Posición de IIBB
                </NavLink>
              </NavGroup>
            )}

            {showConfiguracion && (
              <NavGroup title="Configuración" icon={
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="12" r="3"></circle>
                  <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"></path>
                </svg>
              }>
                {canSeeAuxiliares && (
                  <NavLink to="/auxiliares" className={({ isActive }) => isActive ? 'nav-item active' : 'nav-item'}>
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
                      <line x1="3" y1="9" x2="21" y2="9" />
                      <line x1="9" y1="21" x2="9" y2="9" />
                    </svg>
                    Tablas Auxiliares
                  </NavLink>
                )}
                {canSeeAdminSystem && (
                  <>
                    <NavLink to="/acciones" className={({ isActive }) => isActive ? 'nav-item active' : 'nav-item'}>
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
                        <circle cx="12" cy="12" r="3" />
                      </svg>
                      Acciones del Sistema
                    </NavLink>
                    <NavLink to="/configuracion/arca" className={({ isActive }) => isActive ? 'nav-item active' : 'nav-item'}>
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                      </svg>
                      Facturación ARCA
                    </NavLink>
                  </>
                )}
                {canManageUsers && (
                  <NavLink to="/usuarios" className={({ isActive }) => isActive ? 'nav-item active' : 'nav-item'}>
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
                      <circle cx="9" cy="7" r="4" />
                      <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
                      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
                    </svg>
                    {isGerenteExterno ? 'Mi Equipo' : 'Usuarios y Organigrama'}
                  </NavLink>
                )}
                {canSeePapeleria && (
                  <NavGroup title="Papelería">
                    <NavLink to="/papeleria/creditos" className={({ isActive }) => isActive ? 'nav-item active' : 'nav-item'}>
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"></path>
                        <polyline points="13 2 13 9 20 9"></polyline>
                      </svg>
                      Créditos
                    </NavLink>
                    <NavLink to="/papeleria/ventas" className={({ isActive }) => isActive ? 'nav-item active' : 'nav-item'}>
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                        <polyline points="14 2 14 8 20 8"></polyline>
                        <line x1="16" y1="13" x2="8" y2="13"></line>
                        <line x1="16" y1="17" x2="8" y2="17"></line>
                        <polyline points="10 9 9 9 8 9"></polyline>
                      </svg>
                      Ventas de Cartera
                    </NavLink>
                  </NavGroup>
                )}
              </NavGroup>
            )}
          </>
        )}
      </nav>

      <div className="sidebar-footer" style={{ marginTop: 'auto' }}>
        <div className="status-indicator">
          <span className={`status-dot ${isOnline ? 'online' : 'offline'}`}></span>
          <span>{apiStatus}</span>
        </div>
      </div>
    </aside>
  );
};

export default Sidebar;
