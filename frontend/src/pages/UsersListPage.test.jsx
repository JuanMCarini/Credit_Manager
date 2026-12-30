import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { vi } from 'vitest';

import axiosClient from '../api/axiosClient';
import { useAuthStore } from '../store/useAuthStore';
import useAppStore from '../store/useAppStore';
import UsersListPage from './UsersListPage';
import Sidebar from '../components/Sidebar';

vi.mock('../api/axiosClient', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  },
}));

const ROLES_CATALOG = [
  { id: 1, nombre: 'Administrador' },
  { id: 2, nombre: 'Gerente' },
  { id: 3, nombre: 'Oficial de Crédito' },
  { id: 4, nombre: 'Gerente Externo' },
  { id: 5, nombre: 'Analista Externo' },
  { id: 6, nombre: 'Comercializador' },
];

const SOCIOS_CATALOG = [
  { id: 10, razon_social: 'Mutual AMUF', cuit: '30500000001' },
  { id: 20, razon_social: 'Socio Beta', cuit: '30500000002' },
];

const COMERCIALIZADORES_CATALOG = [
  { id: 100, nombre: 'Vendedor Uno' },
  { id: 101, nombre: 'Vendedor Dos' },
];

const USERS_FIXTURE = [
  {
    id: 1,
    nombre_completo: 'Super Admin',
    email: 'admin@empresa.com',
    rol: { id: 1, nombre: 'Administrador' },
    is_active: true,
    supervisor_id: null,
    supervisor: null,
    modo_alcance: null,
    comercializador_id: null,
    comercializador: null,
    socios_asignados: [],
    comercializadores_asignados: [],
    es_externo: false,
  },
  {
    id: 50,
    nombre_completo: 'Roberto Gerente Ext',
    email: 'gerext@amuf.com',
    rol: { id: 4, nombre: 'Gerente Externo' },
    is_active: true,
    supervisor_id: null,
    supervisor: null,
    modo_alcance: 'TODO_SOCIO',
    comercializador_id: null,
    comercializador: null,
    socios_asignados: [{ id: 10, razon_social: 'Mutual AMUF' }],
    comercializadores_asignados: [],
    es_externo: true,
  },
  {
    id: 51,
    nombre_completo: 'Ana Analista',
    email: 'ana@amuf.com',
    rol: { id: 5, nombre: 'Analista Externo' },
    is_active: true,
    supervisor_id: 50,
    supervisor: { id: 50, nombre_completo: 'Roberto Gerente Ext', email: 'gerext@amuf.com', rol_nombre: 'Gerente Externo' },
    modo_alcance: 'SUBGRUPO',
    comercializador_id: null,
    comercializador: null,
    socios_asignados: [{ id: 10, razon_social: 'Mutual AMUF' }],
    comercializadores_asignados: [
      { id: 52, nombre_completo: 'Carlos Vendedor', email: 'carlos@amuf.com', rol_nombre: 'Comercializador' },
    ],
    es_externo: true,
  },
  {
    id: 52,
    nombre_completo: 'Carlos Vendedor',
    email: 'carlos@amuf.com',
    rol: { id: 6, nombre: 'Comercializador' },
    is_active: false,
    supervisor_id: 51,
    supervisor: { id: 51, nombre_completo: 'Ana Analista', email: 'ana@amuf.com', rol_nombre: 'Analista Externo' },
    modo_alcance: 'PROPIO',
    comercializador_id: 100,
    comercializador: { id: 100, nombre: 'Vendedor Uno' },
    socios_asignados: [{ id: 10, razon_social: 'Mutual AMUF' }],
    comercializadores_asignados: [],
    es_externo: true,
  },
];

const ORGANIGRAMA_FIXTURE = {
  socios: SOCIOS_CATALOG,
  nodes: USERS_FIXTURE.filter((u) => u.es_externo),
  roots: [
    {
      id: 50,
      nombre_completo: 'Roberto Gerente Ext',
      email: 'gerext@amuf.com',
      rol: 'Gerente Externo',
      is_active: true,
      supervisor_id: null,
      modo_alcance: 'TODO_SOCIO',
      comercializador_id: null,
      comercializador_nombre: null,
      socios: [{ id: 10, razon_social: 'Mutual AMUF' }],
      comercializadores_asignados: [],
      hijos: [
        {
          id: 51,
          nombre_completo: 'Ana Analista',
          email: 'ana@amuf.com',
          rol: 'Analista Externo',
          is_active: true,
          supervisor_id: 50,
          modo_alcance: 'SUBGRUPO',
          comercializador_id: null,
          comercializador_nombre: null,
          socios: [{ id: 10, razon_social: 'Mutual AMUF' }],
          comercializadores_asignados: [
            { id: 52, nombre_completo: 'Carlos Vendedor', email: 'carlos@amuf.com', rol_nombre: 'Comercializador' },
          ],
          hijos: [
            {
              id: 52,
              nombre_completo: 'Carlos Vendedor',
              email: 'carlos@amuf.com',
              rol: 'Comercializador',
              is_active: false,
              supervisor_id: 51,
              modo_alcance: 'PROPIO',
              comercializador_id: 100,
              comercializador_nombre: 'Vendedor Uno',
              socios: [{ id: 10, razon_social: 'Mutual AMUF' }],
              comercializadores_asignados: [],
              hijos: [],
            },
          ],
        },
      ],
    },
  ],
};

const fetchAuxiliaresSpy = vi.fn().mockResolvedValue(undefined);

function setupApiMock({ users = USERS_FIXTURE, roles = ROLES_CATALOG, organigrama = ORGANIGRAMA_FIXTURE } = {}) {
  axiosClient.get.mockImplementation((url) => {
    if (url === '/api/usuarios') return Promise.resolve({ data: users });
    if (url === '/api/usuarios/roles') return Promise.resolve({ data: roles });
    if (url === '/api/usuarios/organigrama') return Promise.resolve({ data: organigrama });
    return Promise.resolve({ data: [] });
  });
  axiosClient.post.mockResolvedValue({ data: { id: 99 } });
  axiosClient.put.mockResolvedValue({ data: { id: 51 } });
}

describe('UsersListPage, UserFormModal y OrganigramaExternoView', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.setState({
      user: { id: 1, nombre: 'Super Admin', email: 'admin@empresa.com', rol: 'Administrador' },
      token: 'fake-token',
    });
    useAppStore.setState({
      socios: SOCIOS_CATALOG,
      comercializadores: COMERCIALIZADORES_CATALOG,
      fetchAuxiliares: fetchAuxiliaresSpy,
    });
    setupApiMock();
  });

  it('muestra columnas de jerarquía externa y oculta acciones de Administrador para Gerente interno', async () => {
    useAuthStore.setState({
      user: { id: 2, nombre: 'Laura Gerente', email: 'gerente@empresa.com', rol: 'Gerente' },
      token: 'fake-token',
    });

    render(<UsersListPage />);

    await waitFor(() => {
      expect(screen.getByText('Gestión de Usuarios y Organigrama')).toBeInTheDocument();
      expect(screen.getByText('ana@amuf.com')).toBeInTheDocument();
    });

    expect(screen.getByRole('columnheader', { name: /Socios/i })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: /Supervisor/i })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: /Alcance/i })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: /Comercializador/i })).toBeInTheDocument();
    expect(screen.getByText('Vendedor Uno')).toBeInTheDocument();

    const adminRow = screen.getByText('Super Admin').closest('tr');
    expect(within(adminRow).getByText('Solo Admin')).toBeInTheDocument();
    expect(within(adminRow).queryByTitle('Editar Usuario')).not.toBeInTheDocument();
  });

  it('muestra campos dinámicos solo para roles externos y bloquea envío sin Socio Originador o contraseña débil', async () => {
    const user = userEvent.setup();
    render(<UsersListPage />);

    await waitFor(() => {
      expect(screen.getByText('Nuevo Usuario')).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: 'Nuevo Usuario' }));

    // Rol inicial = Administrador (interno): NO muestra sección externa
    expect(screen.queryByTestId('external-hierarchy-section')).not.toBeInTheDocument();

    // Cambiar a Comercializador -> muestra campos externos con alcance fijo PROPIO
    await user.selectOptions(screen.getByLabelText('Rol'), '6');
    expect(screen.getByTestId('external-hierarchy-section')).toBeInTheDocument();
    const modoSelectCom = screen.getByLabelText('Modo de Alcance');
    expect(modoSelectCom).toHaveValue('PROPIO');
    expect(modoSelectCom).toBeDisabled();

    // Cambiar a Analista Externo -> habilita selector SUBGRUPO / TODO_SOCIO y comercializadores compartidos
    await user.selectOptions(screen.getByLabelText('Rol'), '5');
    const modoSelectAna = screen.getByLabelText('Modo de Alcance');
    expect(modoSelectAna).not.toBeDisabled();
    expect(modoSelectAna).toHaveValue('SUBGRUPO');
    expect(screen.getByText(/Comercializadores compartidos asignados/i)).toBeInTheDocument();

    await user.type(screen.getByLabelText('Nombre Completo'), 'Nuevo Analista');
    await user.type(screen.getByLabelText('Email'), 'nuevo@amuf.com');
    await user.type(screen.getByLabelText('Contraseña'), 'corta');

    // Contraseña débil bloqueada antes de llamar POST
    await user.click(screen.getByRole('button', { name: 'Crear' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/al menos 10 caracteres/i);
    expect(axiosClient.post).not.toHaveBeenCalled();

    // Contraseña válida pero sin Socio Originador seleccionado -> bloquea envío
    await user.clear(screen.getByLabelText('Contraseña'));
    await user.type(screen.getByLabelText('Contraseña'), 'ClaveSegura2026!');
    await user.click(screen.getByRole('button', { name: 'Crear' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/al menos un Socio Originador/i);
    expect(axiosClient.post).not.toHaveBeenCalled();

    // Seleccionar Mutual AMUF y enviar -> POST + refresco de auxiliares
    await user.click(screen.getByLabelText('Mutual AMUF'));
    await user.click(screen.getByRole('button', { name: 'Crear' }));

    await waitFor(() => {
      expect(axiosClient.post).toHaveBeenCalledWith(
        '/api/usuarios',
        expect.objectContaining({
          email: 'nuevo@amuf.com',
          rol_id: 5,
          socio_ids: [10],
          modo_alcance: 'SUBGRUPO',
          crear_comercializador_auto: true,
        })
      );
    });
    expect(fetchAuxiliaresSpy).toHaveBeenCalled();
  });

  it('renderiza el tab Organigrama Externo, filtra por socio y permite editar nodos excepto el propio en Gerente Externo', async () => {
    const user = userEvent.setup();
    useAuthStore.setState({
      user: {
        id: 50,
        nombre: 'Roberto Gerente Ext',
        email: 'gerext@amuf.com',
        rol: 'Gerente Externo',
        modo_alcance: 'TODO_SOCIO',
        socios_asignados: [{ id: 10, razon_social: 'Mutual AMUF' }],
      },
      token: 'fake-token',
    });

    render(<UsersListPage />);

    await waitFor(() => {
      expect(screen.getByText('Mi Equipo y Organigrama')).toBeInTheDocument();
    });

    await user.click(screen.getByRole('tab', { name: 'Organigrama Externo' }));

    await waitFor(() => {
      expect(axiosClient.get).toHaveBeenCalledWith('/api/usuarios/organigrama', { params: undefined });
      expect(screen.getByTestId('org-node-50')).toBeInTheDocument();
      expect(screen.getByTestId('org-node-51')).toBeInTheDocument();
      expect(screen.getByTestId('org-node-52')).toBeInTheDocument();
    });

    // Nodo inactivo resaltado y nodo propio de Gerente Externo sin botón Editar
    expect(screen.getByText('Inactivo')).toBeInTheDocument();
    const selfHeaderCard = screen.getByTestId('org-node-50').firstElementChild;
    expect(within(selfHeaderCard).queryByRole('button', { name: 'Editar' })).not.toBeInTheDocument();

    // Filtrar por Socio Originador
    await user.selectOptions(screen.getByLabelText('Filtrar por Socio Originador'), '10');
    await waitFor(() => {
      expect(axiosClient.get).toHaveBeenCalledWith('/api/usuarios/organigrama', {
        params: { socio_id: 10 },
      });
    });

    // Click en Editar sobre nodo Ana Analista abre modal pre-cargado
    const anaCard = screen.getByTestId('org-node-51').firstElementChild;
    await user.click(within(anaCard).getByRole('button', { name: 'Editar' }));
    expect(screen.getByText('Editar Usuario')).toBeInTheDocument();
    expect(screen.getByLabelText('Email')).toHaveValue('ana@amuf.com');
  });

  it('muestra enlace Equipo / Usuarios en Sidebar para Gerente Externo y oculta Usuarios para Comercializador', () => {
    useAuthStore.setState({
      user: { id: 50, nombre: 'Gerente Ext', rol: 'Gerente Externo', socios_asignados: [{ id: 10, razon_social: 'Mutual AMUF' }] },
      token: 'fake-token',
    });
    const { rerender } = render(
      <MemoryRouter>
        <Sidebar />
      </MemoryRouter>
    );
    expect(screen.getByText('Equipo / Usuarios')).toBeInTheDocument();
    expect(screen.queryByText('Configuración')).not.toBeInTheDocument();

    useAuthStore.setState({
      user: { id: 52, nombre: 'Comercializador', rol: 'Comercializador', socios_asignados: [{ id: 10, razon_social: 'Mutual AMUF' }] },
      token: 'fake-token',
    });
    rerender(
      <MemoryRouter>
        <Sidebar />
      </MemoryRouter>
    );
    expect(screen.queryByText('Equipo / Usuarios')).not.toBeInTheDocument();
    expect(screen.queryByText('Usuarios y Organigrama')).not.toBeInTheDocument();
  });

  it('muestra solo lectura en UsersListPage y OrganigramaExterno para Socio / Directorio con Ver Auditoría incluso sobre Administrador', async () => {
    const user = userEvent.setup();
    useAuthStore.setState({
      user: {
        id: 77,
        nombre_completo: 'Socio Directorio',
        email: 'socio@empresa.com',
        rol: { nombre: 'Socio / Directorio' },
        es_externo: false,
      },
      token: 'fake-token',
    });

    axiosClient.get.mockImplementation((url) => {
      if (url === '/api/usuarios') return Promise.resolve({ data: USERS_FIXTURE });
      if (url === '/api/usuarios/roles') return Promise.resolve({ data: ROLES_CATALOG });
      if (url === '/api/usuarios/organigrama') return Promise.resolve({ data: ORGANIGRAMA_FIXTURE });
      if (url === '/api/usuarios/1/auditoria') {
        return Promise.resolve({
          data: [
            {
              id: 501,
              timestamp: '2026-12-30T10:00:00Z',
              accion: 'Actualizar Configuración ARCA',
              metodo: 'PUT',
              endpoint: '/api/v1/system/arca/config',
              direccion_ip: '127.0.0.1',
            },
          ],
        });
      }
      return Promise.resolve({ data: [] });
    });

    render(<UsersListPage />);

    await waitFor(() => {
      expect(screen.getByText('Gestión de Usuarios y Organigrama')).toBeInTheDocument();
      expect(screen.getByText('admin@empresa.com')).toBeInTheDocument();
    });

    // Exportar Excel y filtros disponibles; Nuevo Usuario oculto
    expect(screen.getByRole('button', { name: /Exportar a Excel/i })).toBeInTheDocument();
    expect(screen.getByTitle('Filtrar nombre...')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Nuevo Usuario' })).not.toBeInTheDocument();

    // Ninguna fila muestra Editar, Cambiar Contraseña ni Borrar; todas (incluido Administrador) muestran Ver Auditoría
    expect(screen.queryByTitle('Editar Usuario')).not.toBeInTheDocument();
    expect(screen.queryByTitle('Cambiar Contraseña')).not.toBeInTheDocument();
    expect(screen.queryByTitle('Borrar Usuario')).not.toBeInTheDocument();

    const adminRow = screen.getByText('Super Admin').closest('tr');
    expect(within(adminRow).queryByText('Solo Admin')).not.toBeInTheDocument();
    const auditAdminBtn = within(adminRow).getByTitle('Ver Auditoría');
    expect(auditAdminBtn).toBeInTheDocument();

    const anaRow = screen.getByText('ana@amuf.com').closest('tr');
    expect(within(anaRow).getByTitle('Ver Auditoría')).toBeInTheDocument();

    // Click en Ver Auditoría sobre Administrador abre UserAuditModal
    await user.click(auditAdminBtn);
    await waitFor(() => {
      expect(axiosClient.get).toHaveBeenCalledWith('/api/usuarios/1/auditoria');
      expect(screen.getByText('Historial de Acciones: Super Admin')).toBeInTheDocument();
      expect(screen.getByText('Actualizar Configuración ARCA')).toBeInTheDocument();
    });
    await user.click(screen.getByRole('button', { name: 'Cerrar' }));

    // Organigrama Externo visible sin botón Editar en ningún nodo
    await user.click(screen.getByRole('tab', { name: 'Organigrama Externo' }));
    await waitFor(() => {
      expect(screen.getByTestId('org-node-50')).toBeInTheDocument();
      expect(screen.getByTestId('org-node-51')).toBeInTheDocument();
      expect(screen.getByTestId('org-node-52')).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: 'Editar' })).not.toBeInTheDocument();
  });
});
