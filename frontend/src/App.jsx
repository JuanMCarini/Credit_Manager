import { Suspense, lazy } from 'react';
import { BrowserRouter, Routes, Route, Navigate, Outlet } from 'react-router-dom';
import ProtectedRoute from './components/ProtectedRoute';
import MainLayout from './components/MainLayout';
import useAppStore from './store/useAppStore';
import { useAuthStore } from './store/useAuthStore';
import {
  EXTERNAL_ROLES,
  INTERNAL_ROLES,
  ROLES_AUXILIARES_READ,
  ROLES_CARTERAS_OPERACIONES_READ,
  ROLES_CARTERAS_OPERACIONES_WRITE,
  ROLES_CHEQUES_READ,
  ROLES_CLIENTES_INTERNAL_READ,
  ROLES_CLIENTES_READ,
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
  ROLES_SYSTEM_READ,
  ROLES_USUARIOS,
  getDefaultHomeRoute,
} from './utils/roles';

const LoginPage = lazy(() => import('./pages/LoginPage'));
const DashboardCarteraPage = lazy(() => import('./pages/DashboardCarteraPage'));
const DashboardClientesPage = lazy(() => import('./pages/DashboardClientesPage'));
const SimulationPage = lazy(() => import('./pages/SimulationPage'));
const BalancesPage = lazy(() => import('./pages/BalancesPage'));
const ClientRegistrationPage = lazy(() => import('./pages/ClientRegistrationPage'));
const ClientListPage = lazy(() => import('./pages/ClientListPage'));
const CreditOriginationPage = lazy(() => import('./pages/CreditOriginationPage'));
const CreditListPage = lazy(() => import('./pages/CreditListPage'));
const AuxiliaryTablesPage = lazy(() => import('./pages/AuxiliaryTablesPage'));
const SystemActionsPage = lazy(() => import('./pages/SystemActionsPage'));
const CollectionsListPage = lazy(() => import('./pages/CollectionsListPage'));
const CollectionsProcessingPage = lazy(() => import('./pages/CollectionsProcessingPage'));
const PortfolioOperationsPage = lazy(() => import('./pages/PortfolioOperationsPage'));
const PortfolioOriginationPage = lazy(() => import('./pages/PortfolioOriginationPage'));
const PortfolioLiquidationsPage = lazy(() => import('./pages/PortfolioLiquidationsPage'));
const PortfolioLiquidationsProcessingPage = lazy(() => import('./pages/PortfolioLiquidationsProcessingPage'));
const UsersListPage = lazy(() => import('./pages/UsersListPage'));
const CreditProcessesPage = lazy(() => import('./pages/CreditProcessesPage'));
const PapeleriaPage = lazy(() => import('./pages/PapeleriaPage'));
const FacturacionPage = lazy(() => import('./pages/FacturacionPage'));
const BcraReportsPage = lazy(() => import('./pages/BcraReportsPage'));
const FinanzasPage = lazy(() => import('./pages/FinanzasPage'));
const BancosPage = lazy(() => import('./pages/BancosPage'));
const ComprobantesPage = lazy(() => import('./pages/ComprobantesPage'));
const ChequesPage = lazy(() => import('./pages/ChequesPage'));
const PosicionIvaPage = lazy(() => import('./pages/PosicionIvaPage'));
const InversoresPage = lazy(() => import('./pages/InversoresPage'));
const CuentasComitentesPage = lazy(() => import('./pages/CuentasComitentesPage'));
const SeriesPage = lazy(() => import('./pages/SeriesPage'));
const MovimientosDeudaPage = lazy(() => import('./pages/MovimientosDeudaPage'));
const PosicionIibbPage = lazy(() => import('./pages/PosicionIibbPage'));
const FacturacionArcaFinanzasPage = lazy(() => import('./pages/FacturacionArcaFinanzasPage'));
const ArcaConfigPage = lazy(() => import('./pages/ArcaConfigPage'));

const NoModulesAvailable = () => (
  <div className="glass-panel" style={{ padding: '40px', textAlign: 'center', maxWidth: '520px', margin: '60px auto' }}>
    <h2 style={{ marginTop: 0, marginBottom: '12px' }}>Sin módulos activos</h2>
    <p style={{ color: 'var(--text-secondary)', margin: 0 }}>
      El módulo asignado a tu perfil se encuentra temporalmente desactivado. Contactá al Administrador del sistema.
    </p>
  </div>
);

const IndexRedirect = () => {
  const { systemModules } = useAppStore();
  const { user } = useAuthStore();
  const target = getDefaultHomeRoute(user, systemModules);
  if (!target) {
    return <NoModulesAvailable />;
  }
  return <Navigate to={target} replace />;
};

const ModuleGuard = ({ moduleKey }) => {
  const { systemModules } = useAppStore();
  if (systemModules && systemModules[moduleKey] === false) {
    return <IndexRedirect />;
  }
  return <Outlet />;
};

function App() {
  return (
    <BrowserRouter>
      <Suspense fallback={<div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100vh', color: 'var(--text-primary)' }}>Cargando...</div>}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />

          {/* Rutas protegidas autenticadas (cualquier rol interno o externo válido) */}
          <Route element={<ProtectedRoute allowedRoles={[...INTERNAL_ROLES, ...EXTERNAL_ROLES]} />}>
            <Route path="/" element={<MainLayout />}>
              <Route index element={<IndexRedirect />} />

              {/* Módulo Cartera de Créditos */}
              <Route element={<ModuleGuard moduleKey="creditos" />}>
                <Route element={<ProtectedRoute allowedRoles={ROLES_DASHBOARD_GLOBAL} />}>
                  <Route path="dashboard-cartera" element={<DashboardCarteraPage />} />
                </Route>

                <Route element={<ProtectedRoute allowedRoles={ROLES_SIMULATION} />}>
                  <Route path="simulation" element={<SimulationPage />} />
                </Route>

                {/* Solapa Clientes */}
                <Route element={<ProtectedRoute allowedRoles={ROLES_CLIENTES_INTERNAL_READ} />}>
                  <Route path="dashboard-clientes" element={<DashboardClientesPage />} />
                </Route>
                <Route element={<ProtectedRoute allowedRoles={ROLES_CLIENTES_READ} />}>
                  <Route path="clientes" element={<ClientListPage />} />
                </Route>
                <Route element={<ProtectedRoute allowedRoles={ROLES_CLIENTES_WRITE} />}>
                  <Route path="alta-cliente" element={<ClientRegistrationPage />} />
                </Route>

                {/* Solapa Créditos */}
                <Route element={<ProtectedRoute allowedRoles={ROLES_CREDITOS_READ} />}>
                  <Route path="creditos" element={<CreditListPage />} />
                </Route>
                <Route element={<ProtectedRoute allowedRoles={ROLES_CREDITOS_ORIGINATION} />}>
                  <Route path="alta-credito" element={<CreditOriginationPage />} />
                </Route>
                <Route element={<ProtectedRoute allowedRoles={ROLES_CREDITOS_PROCESOS} />}>
                  <Route path="creditos-procesos" element={<CreditProcessesPage />} />
                </Route>

                {/* Solapa Cobranzas */}
                <Route element={<ProtectedRoute allowedRoles={ROLES_COBRANZAS_READ} />}>
                  <Route path="cobranzas" element={<CollectionsListPage />} />
                </Route>
                <Route element={<ProtectedRoute allowedRoles={ROLES_COBRANZAS_WRITE} />}>
                  <Route path="procesamiento-cobranzas" element={<CollectionsProcessingPage />} />
                </Route>

                {/* Solapa Facturación Créditos */}
                <Route element={<ProtectedRoute allowedRoles={ROLES_FACTURACION_CREDITOS_READ} />}>
                  <Route path="facturacion" element={<FacturacionPage />} />
                </Route>

                {/* Solapa Carteras y Liquidaciones */}
                <Route element={<ProtectedRoute allowedRoles={ROLES_CARTERAS_OPERACIONES_READ} />}>
                  <Route path="operaciones-cartera" element={<PortfolioOperationsPage />} />
                </Route>
                <Route element={<ProtectedRoute allowedRoles={ROLES_CARTERAS_OPERACIONES_WRITE} />}>
                  <Route path="nueva-operacion-cartera" element={<PortfolioOriginationPage />} />
                </Route>
                <Route element={<ProtectedRoute allowedRoles={ROLES_LIQUIDACIONES_READ} />}>
                  <Route path="liquidaciones-cartera" element={<PortfolioLiquidationsPage />} />
                </Route>
                <Route element={<ProtectedRoute allowedRoles={ROLES_LIQUIDACIONES_WRITE} />}>
                  <Route path="procesar-liquidaciones" element={<PortfolioLiquidationsProcessingPage />} />
                </Route>

                {/* Solapa Reportes */}
                <Route element={<ProtectedRoute allowedRoles={ROLES_REPORTES_SALDOS} />}>
                  <Route path="balances" element={<BalancesPage />} />
                </Route>
                <Route element={<ProtectedRoute allowedRoles={ROLES_REPORTES_REGULADOS} />}>
                  <Route path="reportes/bcra" element={<BcraReportsPage />} />
                </Route>

                {/* Configuración > Papelería */}
                <Route element={<ProtectedRoute allowedRoles={ROLES_PAPELERIA_READ} />}>
                  <Route path="papeleria/creditos" element={<PapeleriaPage categoria="creditos" />} />
                  <Route path="papeleria/ventas" element={<PapeleriaPage categoria="ventas_cartera" />} />
                </Route>
              </Route>

              {/* Módulo Cartera de Cheques */}
              <Route element={<ModuleGuard moduleKey="cheques" />}>
                <Route element={<ProtectedRoute allowedRoles={ROLES_CHEQUES_READ} />}>
                  <Route path="cheques" element={<ChequesPage />} />
                </Route>
              </Route>

              {/* Módulo Inversores */}
              <Route element={<ModuleGuard moduleKey="inversores" />}>
                <Route element={<ProtectedRoute allowedRoles={ROLES_INVERSORES_READ} />}>
                  <Route path="inversores" element={<InversoresPage />} />
                  <Route path="cuentas-comitentes" element={<CuentasComitentesPage />} />
                  <Route path="series" element={<SeriesPage />} />
                  <Route path="movimientos-deuda" element={<MovimientosDeudaPage />} />
                </Route>
              </Route>

              {/* Módulo Finanzas */}
              <Route element={<ModuleGuard moduleKey="finanzas" />}>
                <Route element={<ProtectedRoute allowedRoles={ROLES_FINANZAS_READ} />}>
                  <Route path="finanzas" element={<FinanzasPage />} />
                  <Route path="finanzas/facturacion-arca" element={<FacturacionArcaFinanzasPage />} />
                  <Route path="bancos" element={<BancosPage />} />
                  <Route path="comprobantes" element={<ComprobantesPage />} />
                  <Route path="posicion-iva" element={<PosicionIvaPage />} />
                  <Route path="posicion-iibb" element={<PosicionIibbPage />} />
                </Route>
              </Route>

              {/* Configuración */}
              <Route element={<ProtectedRoute allowedRoles={ROLES_AUXILIARES_READ} />}>
                <Route path="auxiliares" element={<AuxiliaryTablesPage />} />
              </Route>
              <Route element={<ProtectedRoute allowedRoles={ROLES_SYSTEM_READ} />}>
                <Route path="acciones" element={<SystemActionsPage />} />
                <Route path="configuracion/arca" element={<ArcaConfigPage />} />
              </Route>
              <Route element={<ProtectedRoute allowedRoles={ROLES_USUARIOS} />}>
                <Route path="usuarios" element={<UsersListPage />} />
              </Route>
            </Route>
          </Route>
        </Routes>
      </Suspense>
    </BrowserRouter>
  );
}

export default App;
