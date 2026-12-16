import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { vi } from 'vitest';
import MainLayout from './MainLayout';
import axiosClient from '../api/axiosClient';
import { useAuthStore } from '../store/useAuthStore';
import useAppStore from '../store/useAppStore';

vi.mock('../api/axiosClient', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
  },
}));

vi.mock('./Sidebar', () => ({
  default: () => <aside data-testid="sidebar-mock" />,
}));

vi.mock('./ChangeMyPasswordModal', () => ({
  default: () => <div data-testid="password-modal-mock" />,
}));

const renderLayout = () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <MainLayout />
      </MemoryRouter>
    </QueryClientProvider>
  );
};

describe('MainLayout Instructivo download button', () => {
  const mockCheckApiStatus = vi.fn();
  const mockFetchAuxiliares = vi.fn();
  const mockFetchSystemModules = vi.fn();
  const mockLogin = vi.fn();
  const mockLogout = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();

    useAppStore.setState({
      checkApiStatus: mockCheckApiStatus,
      fetchAuxiliares: mockFetchAuxiliares,
      fetchSystemModules: mockFetchSystemModules,
    });

    useAuthStore.setState({
      user: {
        id: 1,
        nombre_completo: 'Ana Prueba',
        rol: { nombre: 'Administrador' },
        es_externo: false,
      },
      login: mockLogin,
      logout: mockLogout,
    });

    axiosClient.get.mockImplementation((url) => {
      if (url === '/api/v1/system/arca/status') {
        return Promise.resolve({ data: { alerta_vencimiento: false } });
      }
      if (url === '/api/v1/system/instructivo') {
        return Promise.resolve({ data: new Blob(['%PDF-1.4-internal'], { type: 'application/pdf' }) });
      }
      if (url === '/api/v1/system/instructivo-externo') {
        return Promise.resolve({ data: new Blob(['%PDF-1.4-external'], { type: 'application/pdf' }) });
      }
      return Promise.resolve({ data: {} });
    });
  });

  it('renders Instructivo button next to Cambiar Contraseña and Cerrar Sesión and downloads internal PDF on click', async () => {
    const user = userEvent.setup();
    const createObjectURLSpy = vi.fn(() => 'blob:instructivo-url');
    const revokeObjectURLSpy = vi.fn();
    window.URL.createObjectURL = createObjectURLSpy;
    window.URL.revokeObjectURL = revokeObjectURLSpy;

    const setAttributeSpy = vi.spyOn(HTMLAnchorElement.prototype, 'setAttribute');
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});

    renderLayout();

    const instructivoBtn = screen.getByRole('button', { name: 'Instructivo' });
    expect(instructivoBtn).toBeInTheDocument();
    expect(instructivoBtn).toHaveAttribute('title', 'Descargar Instructivo (PDF)');
    expect(screen.getByRole('button', { name: /Cambiar Contraseña/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Cerrar Sesión/i })).toBeInTheDocument();

    await user.click(instructivoBtn);

    await waitFor(() => {
      expect(axiosClient.get).toHaveBeenCalledWith('/api/v1/system/instructivo', {
        responseType: 'blob',
      });
    });

    expect(createObjectURLSpy).toHaveBeenCalledTimes(1);
    expect(setAttributeSpy).toHaveBeenCalledWith('download', 'Instructivo_Credit_Manager.pdf');
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(revokeObjectURLSpy).toHaveBeenCalledWith('blob:instructivo-url');

    setAttributeSpy.mockRestore();
    clickSpy.mockRestore();
  });

  it.each([
    { rolNombre: 'Comercializador', nombre: 'Carlos Vendedor', id: 20 },
    { rolNombre: 'Analista Externo', nombre: 'Laura Analista', id: 21 },
    { rolNombre: 'Gerente Externo', nombre: 'Marcos Gerente', id: 22 },
  ])(
    'renders Instructivo Externo button and downloads external manual for $rolNombre',
    async ({ rolNombre, nombre, id }) => {
      const user = userEvent.setup();
      const createObjectURLSpy = vi.fn(() => 'blob:instructivo-externo-url');
      const revokeObjectURLSpy = vi.fn();
      window.URL.createObjectURL = createObjectURLSpy;
      window.URL.revokeObjectURL = revokeObjectURLSpy;

      const setAttributeSpy = vi.spyOn(HTMLAnchorElement.prototype, 'setAttribute');
      const clickSpy = vi
        .spyOn(HTMLAnchorElement.prototype, 'click')
        .mockImplementation(() => {});

      useAuthStore.setState({
        user: {
          id,
          nombre_completo: nombre,
          rol: { nombre: rolNombre },
          es_externo: true,
        },
        login: mockLogin,
        logout: mockLogout,
      });

      renderLayout();

      const instructivoBtn = screen.getByRole('button', { name: 'Instructivo Externo' });
      expect(instructivoBtn).toBeInTheDocument();
      expect(instructivoBtn).toHaveAttribute(
        'title',
        'Descargar Instructivo para Usuarios Externos (PDF)'
      );
      expect(screen.getByRole('button', { name: /Cambiar Contraseña/i })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Cerrar Sesión/i })).toBeInTheDocument();

      await user.click(instructivoBtn);

      await waitFor(() => {
        expect(axiosClient.get).toHaveBeenCalledWith('/api/v1/system/instructivo-externo', {
          responseType: 'blob',
        });
      });

      expect(axiosClient.get).not.toHaveBeenCalledWith('/api/v1/system/instructivo', {
        responseType: 'blob',
      });
      expect(createObjectURLSpy).toHaveBeenCalledTimes(1);
      expect(setAttributeSpy).toHaveBeenCalledWith(
        'download',
        'Instructivo_Externo_Credit_Manager.pdf'
      );
      expect(clickSpy).toHaveBeenCalledTimes(1);
      expect(revokeObjectURLSpy).toHaveBeenCalledWith('blob:instructivo-externo-url');

      setAttributeSpy.mockRestore();
      clickSpy.mockRestore();
    }
  );

  it('shows Blob JSON detail error alert and resets button state when external download fails', async () => {
    const user = userEvent.setup();
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {});

    let rejectDownload;
    axiosClient.get.mockImplementation((url) => {
      if (url === '/api/v1/system/instructivo-externo') {
        return new Promise((_, reject) => {
          rejectDownload = reject;
        });
      }
      return Promise.resolve({ data: {} });
    });

    useAuthStore.setState({
      user: {
        id: 23,
        nombre_completo: 'Carlos Vendedor',
        rol: { nombre: 'Comercializador' },
        es_externo: true,
      },
      login: mockLogin,
      logout: mockLogout,
    });

    renderLayout();

    const btn = screen.getByRole('button', { name: 'Instructivo Externo' });
    await user.click(btn);

    expect(screen.getByRole('button', { name: 'Descargando...' })).toBeDisabled();

    const errorBlob = new Blob(
      [JSON.stringify({ detail: 'Instructivo externo no encontrado.' })],
      { type: 'application/json' }
    );
    rejectDownload({
      message: 'Request failed with status code 404',
      response: { data: errorBlob },
    });

    await waitFor(() => {
      expect(alertSpy).toHaveBeenCalledWith(
        'Error al descargar el instructivo: Instructivo externo no encontrado.'
      );
    });

    const resetBtn = screen.getByRole('button', { name: 'Instructivo Externo' });
    expect(resetBtn).toBeEnabled();

    alertSpy.mockRestore();
  });
});
