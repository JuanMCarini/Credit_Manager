import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import Sidebar from './Sidebar';
import ProtectedRoute from './ProtectedRoute';
import { useAuthStore } from '../store/useAuthStore';
import useAppStore from '../store/useAppStore';
import {
  INTERNAL_ROLES,
  ROLES_ADMIN_ONLY,
  ROLES_ARCA_STATUS,
  ROLES_CARTERAS_OPERACIONES_WRITE,
  ROLES_CLIENTES_WRITE,
  ROLES_COBRANZAS_WRITE,
  ROLES_CREDITOS_ORIGINATION,
  ROLES_CREDITOS_PROCESOS,
  ROLES_LIQUIDACIONES_WRITE,
  ROLES_SYSTEM_READ,
  ROLES_USUARIOS,
  ROLES_USUARIOS_WRITE,
  canEditAuxTable,
  getDefaultHomeRoute,
  hasRole,
  hasWriteRole,
  isAuditorUser,
  isExternalUser,
  isInternalApprover,
  isSocioUser,
} from '../utils/roles';

const renderSidebarForRole = (roleName, modulesOverride = {}) => {
  useAuthStore.setState({
    user: {
      id: 99,
      nombre_completo: `Usuario ${roleName}`,
      rol: { nombre: roleName },
      es_externo: false,
    },
    token: 'fake-jwt',
  });
  useAppStore.setState({
    apiStatus: 'Conectado (API Local)',
    systemModules: {
      creditos: true,
      cheques: true,
      inversores: true,
      finanzas: true,
      ...modulesOverride,
    },
  });
  return render(
    <MemoryRouter>
      <Sidebar />
    </MemoryRouter>
  );
};

describe('Internal Roles RBAC — Sidebar, Home Routes & Aux Table Permissions', () => {
  it('Oficial de Crédito ve únicamente Cartera de Créditos -> Simular Cuotas, Clientes, Créditos y Reportes de Saldos', () => {
    renderSidebarForRole('Oficial de Crédito');

    // No ve Dashboard global ni otros módulos
    expect(screen.queryByRole('link', { name: /^Dashboard$/i })).not.toBeInTheDocument();
    expect(screen.queryByText('Cartera de Cheques')).not.toBeInTheDocument();
    expect(screen.queryByText('Inversores')).not.toBeInTheDocument();
    expect(screen.queryByText('Finanzas')).not.toBeInTheDocument();
    expect(screen.queryByText('Configuración')).not.toBeInTheDocument();

    // Abre Cartera de Créditos
    fireEvent.click(screen.getByText('Cartera de Créditos'));
    expect(screen.getByRole('link', { name: /Simular Cuotas/i })).toBeInTheDocument();
    expect(screen.getByText('Clientes')).toBeInTheDocument();
    expect(screen.getByText('Créditos')).toBeInTheDocument();
    expect(screen.getByText('Reportes')).toBeInTheDocument();

    // No ve Cobranzas, Facturación, Carteras ni Liquidaciones
    expect(screen.queryByText('Cobranzas')).not.toBeInTheDocument();
    expect(screen.queryByText('Facturación')).not.toBeInTheDocument();
    expect(screen.queryByText('Carteras')).not.toBeInTheDocument();
    expect(screen.queryByText('Liquidaciones')).not.toBeInTheDocument();

    // Dentro de Clientes y Créditos tiene Alta y Procesos
    fireEvent.click(screen.getByText('Clientes'));
    expect(screen.getByRole('link', { name: /Alta de Cliente/i })).toBeInTheDocument();
    fireEvent.click(screen.getByText('Créditos'));
    expect(screen.getByRole('link', { name: /Alta de Crédito/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /^Procesos$/i })).toBeInTheDocument();

    // Dentro de Reportes solo ve Reportes de Saldos (sin Reportes Regulados)
    fireEvent.click(screen.getByText('Reportes'));
    expect(screen.getByRole('link', { name: /Reportes de Saldos/i })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Reportes Regulados/i })).not.toBeInTheDocument();
  });

  it('Operador de Cobranzas ve únicamente Cartera de Créditos -> Clientes (L), Créditos (L), Cobranzas (L/E), Liquidaciones (L/E) y Reportes de Saldos', () => {
    renderSidebarForRole('Operador de Cobranzas');

    expect(screen.queryByRole('link', { name: /^Dashboard$/i })).not.toBeInTheDocument();
    expect(screen.queryByText('Cartera de Cheques')).not.toBeInTheDocument();
    expect(screen.queryByText('Inversores')).not.toBeInTheDocument();
    expect(screen.queryByText('Finanzas')).not.toBeInTheDocument();
    expect(screen.queryByText('Configuración')).not.toBeInTheDocument();

    fireEvent.click(screen.getByText('Cartera de Créditos'));
    expect(screen.queryByRole('link', { name: /Simular Cuotas/i })).not.toBeInTheDocument();
    expect(screen.queryByText('Facturación')).not.toBeInTheDocument();
    expect(screen.queryByText('Carteras')).not.toBeInTheDocument();

    // Clientes sin Alta de Cliente
    fireEvent.click(screen.getByText('Clientes'));
    expect(screen.getByRole('link', { name: /Listado de Clientes/i })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Alta de Cliente/i })).not.toBeInTheDocument();

    // Créditos sin Alta de Crédito ni Procesos
    fireEvent.click(screen.getByText('Créditos'));
    expect(screen.getByRole('link', { name: /Listado de Créditos/i })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Alta de Crédito/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /^Procesos$/i })).not.toBeInTheDocument();

    // Cobranzas con Ingreso de Cobranzas
    fireEvent.click(screen.getByText('Cobranzas'));
    expect(screen.getByRole('link', { name: /Ingreso de Cobranzas/i })).toBeInTheDocument();

    // Liquidaciones con Procesar Nuevas
    fireEvent.click(screen.getByText('Liquidaciones'));
    expect(screen.getByRole('link', { name: /Procesar Nuevas/i })).toBeInTheDocument();

    // Reportes solo Saldos
    fireEvent.click(screen.getByText('Reportes'));
    expect(screen.getByRole('link', { name: /Reportes de Saldos/i })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Reportes Regulados/i })).not.toBeInTheDocument();
  });

  it('Operador de Inversiones ve exclusivamente el módulo Inversores', () => {
    renderSidebarForRole('Operador de Inversiones');

    expect(screen.queryByRole('link', { name: /^Dashboard$/i })).not.toBeInTheDocument();
    expect(screen.queryByText('Cartera de Créditos')).not.toBeInTheDocument();
    expect(screen.queryByText('Cartera de Cheques')).not.toBeInTheDocument();
    expect(screen.queryByText('Finanzas')).not.toBeInTheDocument();
    expect(screen.queryByText('Configuración')).not.toBeInTheDocument();

    fireEvent.click(screen.getByText('Inversores'));
    expect(screen.getByRole('link', { name: /^Inversores$/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Cuentas Comitentes/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Series de Deuda/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Movimientos/i })).toBeInTheDocument();
  });

  it('Responsable de Finanzas ve Dashboard, Finanzas, Cheques, Inversores, Créditos (Facturación/Carteras/Reportes) y Auxiliares', () => {
    renderSidebarForRole('Responsable de Finanzas');

    expect(screen.getByRole('link', { name: /^Dashboard$/i })).toBeInTheDocument();
    expect(screen.getByText('Cartera de Cheques')).toBeInTheDocument();
    expect(screen.getByText('Inversores')).toBeInTheDocument();
    expect(screen.getByText('Finanzas')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Cartera de Créditos'));
    expect(screen.queryByText('Clientes')).not.toBeInTheDocument();
    expect(screen.queryByText('Créditos')).not.toBeInTheDocument();
    expect(screen.queryByText('Cobranzas')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Simular Cuotas/i })).not.toBeInTheDocument();
    expect(screen.getByText('Facturación')).toBeInTheDocument();
    expect(screen.getByText('Carteras')).toBeInTheDocument();
    expect(screen.getByText('Reportes')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Configuración'));
    expect(screen.getByRole('link', { name: /Tablas Auxiliares/i })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Acciones del Sistema/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Facturación ARCA/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Usuarios y Organigrama/i })).not.toBeInTheDocument();
    expect(screen.queryByText('Papelería')).not.toBeInTheDocument();
  });

  it('Auditor / Solo Lectura oculta vistas puras de alta/procesos y pantallas exclusivas de Admin/Usuarios', () => {
    renderSidebarForRole('Auditor / Solo Lectura');

    expect(screen.getByRole('link', { name: /^Dashboard$/i })).toBeInTheDocument();
    fireEvent.click(screen.getByText('Cartera de Créditos'));
    fireEvent.click(screen.getByText('Clientes'));
    expect(screen.getByRole('link', { name: /Listado de Clientes/i })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Alta de Cliente/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByText('Créditos'));
    expect(screen.getByRole('link', { name: /Listado de Créditos/i })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Alta de Crédito/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /^Procesos$/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByText('Cobranzas'));
    expect(screen.queryByRole('link', { name: /Ingreso de Cobranzas/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByText('Carteras'));
    expect(screen.getByRole('link', { name: /Gestión de Operaciones/i })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Nueva Operación/i })).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('Liquidaciones'));
    expect(screen.queryByRole('link', { name: /Procesar Nuevas/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByText('Configuración'));
    expect(screen.getByRole('link', { name: /Tablas Auxiliares/i })).toBeInTheDocument();
    expect(screen.getByText('Papelería')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Acciones del Sistema/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Facturación ARCA/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Usuarios y Organigrama/i })).not.toBeInTheDocument();
  });

  it('Gerente oculta Acciones del Sistema y Config. ARCA pero ve Usuarios; Administrador ve ambos', () => {
    const { unmount } = renderSidebarForRole('Gerente');
    fireEvent.click(screen.getByText('Configuración'));
    expect(screen.getByRole('link', { name: /Usuarios y Organigrama/i })).toBeInTheDocument();
    expect(screen.getByText('Papelería')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Acciones del Sistema/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Facturación ARCA/i })).not.toBeInTheDocument();
    unmount();

    renderSidebarForRole('Administrador');
    fireEvent.click(screen.getByText('Configuración'));
    expect(screen.getByRole('link', { name: /Acciones del Sistema/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Facturación ARCA/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Usuarios y Organigrama/i })).toBeInTheDocument();
  });

  it('calcula getDefaultHomeRoute y canEditAuxTable correctamente para cada rol interno', () => {
    const allOn = { creditos: true, cheques: true, inversores: true, finanzas: true };
    const allOff = { creditos: false, cheques: false, inversores: false, finanzas: false };

    expect(getDefaultHomeRoute({ rol: 'Oficial de Crédito' }, allOn)).toBe('/creditos');
    expect(getDefaultHomeRoute({ rol: 'Oficial de Crédito' }, allOff)).toBeNull();

    expect(getDefaultHomeRoute({ rol: 'Operador de Cobranzas' }, allOn)).toBe('/cobranzas');
    expect(getDefaultHomeRoute({ rol: 'Operador de Cobranzas' }, allOff)).toBeNull();

    expect(getDefaultHomeRoute({ rol: 'Operador de Inversiones' }, allOn)).toBe('/inversores');
    expect(getDefaultHomeRoute({ rol: 'Operador de Inversiones' }, allOff)).toBeNull();

    expect(getDefaultHomeRoute({ rol: 'Responsable de Finanzas' }, allOn)).toBe('/dashboard-cartera');
    expect(
      getDefaultHomeRoute(
        { rol: 'Responsable de Finanzas' },
        { creditos: false, cheques: true, inversores: true, finanzas: true }
      )
    ).toBe('/finanzas');

    expect(canEditAuxTable({ rol: 'Administrador' }, 'socios')).toBe(true);
    expect(canEditAuxTable({ rol: 'Gerente' }, 'socios')).toBe(true);
    expect(canEditAuxTable({ rol: 'Auditor / Solo Lectura' }, 'bancos')).toBe(false);
    expect(canEditAuxTable({ rol: 'Socio / Directorio' }, 'bancos')).toBe(false);
    expect(canEditAuxTable({ rol: 'Socio / Directorio' }, 'socios')).toBe(false);
    expect(canEditAuxTable({ rol: 'Responsable de Finanzas' }, 'bancos')).toBe(true);
    expect(canEditAuxTable({ rol: 'Responsable de Finanzas' }, 'operadores')).toBe(true);
    expect(canEditAuxTable({ rol: 'Responsable de Finanzas' }, 'socios')).toBe(false);
  });

  it('Socio / Directorio helpers distinguen al rol sin mezclarlo con Auditor ni roles de escritura', () => {
    const socioUser = { rol: { nombre: 'Socio / Directorio' }, es_externo: false };
    const auditorUser = { rol: { nombre: 'Auditor / Solo Lectura' }, es_externo: false };

    expect(INTERNAL_ROLES).toContain('Socio / Directorio');
    expect(isSocioUser(socioUser)).toBe(true);
    expect(isSocioUser(auditorUser)).toBe(false);
    expect(isAuditorUser(socioUser)).toBe(false);
    expect(isAuditorUser(auditorUser)).toBe(true);
    expect(isExternalUser(socioUser)).toBe(false);
    expect(isInternalApprover(socioUser)).toBe(false);

    expect(hasRole(socioUser, ROLES_ARCA_STATUS)).toBe(true);
    expect(hasRole(socioUser, ROLES_SYSTEM_READ)).toBe(true);
    expect(hasRole(socioUser, ROLES_USUARIOS)).toBe(true);
    expect(hasRole(socioUser, ROLES_ADMIN_ONLY)).toBe(false);
    expect(hasRole(auditorUser, ROLES_SYSTEM_READ)).toBe(false);
    expect(hasRole(auditorUser, ROLES_USUARIOS)).toBe(false);

    expect(hasWriteRole(socioUser, ROLES_USUARIOS_WRITE)).toBe(false);
    expect(hasWriteRole(socioUser, ROLES_CLIENTES_WRITE)).toBe(false);
    expect(hasWriteRole(socioUser, ROLES_COBRANZAS_WRITE)).toBe(false);

    const allOn = { creditos: true, cheques: true, inversores: true, finanzas: true };
    expect(getDefaultHomeRoute(socioUser, allOn)).toBe('/dashboard-cartera');
    expect(
      getDefaultHomeRoute(socioUser, { creditos: false, cheques: true, inversores: true, finanzas: true })
    ).toBe('/cheques');
    expect(
      getDefaultHomeRoute(socioUser, { creditos: false, cheques: false, inversores: false, finanzas: false })
    ).toBe('/auxiliares');
  });

  it('Socio / Directorio ve todos los módulos de lectura, Usuarios, ARCA y Acciones del Sistema, pero oculta las 6 rutas de formularios vacíos', () => {
    renderSidebarForRole('Socio / Directorio');

    expect(screen.getByRole('link', { name: /^Dashboard$/i })).toBeInTheDocument();
    expect(screen.getByText('Cartera de Cheques')).toBeInTheDocument();
    expect(screen.getByText('Inversores')).toBeInTheDocument();
    expect(screen.getByText('Finanzas')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Cartera de Créditos'));
    expect(screen.getByRole('link', { name: /Simular Cuotas/i })).toBeInTheDocument();

    fireEvent.click(screen.getByText('Clientes'));
    expect(screen.getByRole('link', { name: /Listado de Clientes/i })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Alta de Cliente/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByText('Créditos'));
    expect(screen.getByRole('link', { name: /Listado de Créditos/i })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Alta de Crédito/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /^Procesos$/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByText('Cobranzas'));
    expect(screen.getByRole('link', { name: /Ver Listado/i })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Ingreso de Cobranzas/i })).not.toBeInTheDocument();

    expect(screen.getByText('Facturación')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Carteras'));
    expect(screen.getByRole('link', { name: /Gestión de Operaciones/i })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Nueva Operación/i })).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('Liquidaciones'));
    expect(screen.queryByRole('link', { name: /Procesar Nuevas/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByText('Reportes'));
    expect(screen.getByRole('link', { name: /Reportes de Saldos/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Reportes Regulados/i })).toBeInTheDocument();

    fireEvent.click(screen.getByText('Configuración'));
    expect(screen.getByRole('link', { name: /Tablas Auxiliares/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Acciones del Sistema/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Facturación ARCA/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Usuarios y Organigrama/i })).toBeInTheDocument();
    expect(screen.getByText('Papelería')).toBeInTheDocument();
  });

  it('ProtectedRoute bloquea las 6 rutas de formularios vacíos para Socio / Directorio y habilita /usuarios, /acciones y /configuracion/arca', () => {
    useAuthStore.setState({
      user: { id: 77, nombre_completo: 'Socio Dir', rol: { nombre: 'Socio / Directorio' }, es_externo: false },
      token: 'fake-jwt',
    });

    const renderAtPath = (initialPath) =>
      render(
        <MemoryRouter initialEntries={[initialPath]}>
          <Routes>
            <Route path="/" element={<div>Home Redirect</div>} />
            <Route element={<ProtectedRoute allowedRoles={ROLES_CLIENTES_WRITE} />}>
              <Route path="/alta-cliente" element={<div>Alta Cliente Form</div>} />
            </Route>
            <Route element={<ProtectedRoute allowedRoles={ROLES_CREDITOS_ORIGINATION} />}>
              <Route path="/alta-credito" element={<div>Alta Credito Form</div>} />
            </Route>
            <Route element={<ProtectedRoute allowedRoles={ROLES_CREDITOS_PROCESOS} />}>
              <Route path="/creditos-procesos" element={<div>Creditos Procesos Form</div>} />
            </Route>
            <Route element={<ProtectedRoute allowedRoles={ROLES_COBRANZAS_WRITE} />}>
              <Route path="/procesamiento-cobranzas" element={<div>Cobranzas Form</div>} />
            </Route>
            <Route element={<ProtectedRoute allowedRoles={ROLES_CARTERAS_OPERACIONES_WRITE} />}>
              <Route path="/nueva-operacion-cartera" element={<div>Nueva Operacion Form</div>} />
            </Route>
            <Route element={<ProtectedRoute allowedRoles={ROLES_LIQUIDACIONES_WRITE} />}>
              <Route path="/procesar-liquidaciones" element={<div>Procesar Liquidaciones Form</div>} />
            </Route>
            <Route element={<ProtectedRoute allowedRoles={ROLES_SYSTEM_READ} />}>
              <Route path="/acciones" element={<div>System Actions View</div>} />
              <Route path="/configuracion/arca" element={<div>Arca Config View</div>} />
            </Route>
            <Route element={<ProtectedRoute allowedRoles={ROLES_USUARIOS} />}>
              <Route path="/usuarios" element={<div>Users List View</div>} />
            </Route>
          </Routes>
        </MemoryRouter>
      );

    for (const blockedPath of [
      '/alta-cliente',
      '/alta-credito',
      '/creditos-procesos',
      '/procesamiento-cobranzas',
      '/nueva-operacion-cartera',
      '/procesar-liquidaciones',
    ]) {
      const { unmount } = renderAtPath(blockedPath);
      expect(screen.getByText('Home Redirect')).toBeInTheDocument();
      unmount();
    }

    for (const [allowedPath, expectedText] of [
      ['/acciones', 'System Actions View'],
      ['/configuracion/arca', 'Arca Config View'],
      ['/usuarios', 'Users List View'],
    ]) {
      const { unmount } = renderAtPath(allowedPath);
      expect(screen.getByText(expectedText)).toBeInTheDocument();
      unmount();
    }

    // Auditor sigue bloqueado en /acciones, /configuracion/arca y /usuarios
    useAuthStore.setState({
      user: { id: 78, nombre_completo: 'Auditor', rol: { nombre: 'Auditor / Solo Lectura' }, es_externo: false },
      token: 'fake-jwt',
    });
    for (const audBlocked of ['/acciones', '/configuracion/arca', '/usuarios']) {
      const { unmount } = renderAtPath(audBlocked);
      expect(screen.getByText('Home Redirect')).toBeInTheDocument();
      unmount();
    }
  });
});
