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
        return Promise.resolve({ data: new Blob(['%PDF-1.4'], { type: 'application/pdf' }) });
      }
      return Promise.resolve({ data: {} });
    });
  });

  it('renders Instructivo button next to Cambiar Contraseña and Cerrar Sesión and downloads PDF on click', async () => {
    const user = userEvent.setup();
    const createObjectURLSpy = vi.fn(() => 'blob:instructivo-url');
    const revokeObjectURLSpy = vi.fn();
    window.URL.createObjectURL = createObjectURLSpy;
    window.URL.revokeObjectURL = revokeObjectURLSpy;

    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});

    renderLayout();

    const instructivoBtn = screen.getByRole('button', { name: /Instructivo/i });
    expect(instructivoBtn).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Cambiar Contraseña/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Cerrar Sesión/i })).toBeInTheDocument();

    await user.click(instructivoBtn);

    await waitFor(() => {
      expect(axiosClient.get).toHaveBeenCalledWith('/api/v1/system/instructivo', {
        responseType: 'blob',
      });
    });

    expect(createObjectURLSpy).toHaveBeenCalledTimes(1);
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(revokeObjectURLSpy).toHaveBeenCalledWith('blob:instructivo-url');

    clickSpy.mockRestore();
  });

  it('also renders Instructivo button for external users', () => {
    useAuthStore.setState({
      user: {
        id: 20,
        nombre_completo: 'Carlos Vendedor',
        rol: { nombre: 'Comercializador' },
        es_externo: true,
      },
      login: mockLogin,
      logout: mockLogout,
    });

    renderLayout();

    expect(screen.getByRole('button', { name: /Instructivo/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Cambiar Contraseña/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Cerrar Sesión/i })).toBeInTheDocument();
  });
});
