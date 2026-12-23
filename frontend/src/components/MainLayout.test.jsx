import React from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { vi } from 'vitest';
import MainLayout from './MainLayout';
import axiosClient from '../api/axiosClient';
import { useAuthStore } from '../store/useAuthStore';
import useAppStore from '../store/useAppStore';
import { useFacturacionLoteStore } from '../store/useFacturacionLoteStore';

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

const renderLayout = (initialEntries = ['/clientes']) => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={initialEntries}>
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
    useFacturacionLoteStore.getState().resetAll();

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
      if (url === '/api/v1/facturacion/lotes/activo') {
        return Promise.resolve({ data: { activo: false, lote: null } });
      }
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

describe('MainLayout global batch lock, polling, inactivity & completion', () => {
  const mockCheckApiStatus = vi.fn();
  const mockFetchAuxiliares = vi.fn();
  const mockFetchSystemModules = vi.fn();
  const mockLogin = vi.fn();
  const mockLogout = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
    useFacturacionLoteStore.getState().resetAll();

    useAppStore.setState({
      checkApiStatus: mockCheckApiStatus,
      fetchAuxiliares: mockFetchAuxiliares,
      fetchSystemModules: mockFetchSystemModules,
    });

    useAuthStore.setState({
      user: {
        id: 1,
        nombre_completo: 'Admin Principal',
        rol: { nombre: 'Administrador' },
        es_externo: false,
      },
      login: mockLogin,
      logout: mockLogout,
    });

    axiosClient.post.mockResolvedValue({ data: {} });
  });

  it('auto-resumes polling on mount and on re-login when an active batch exists', async () => {
    const activeLote = {
      id: 42,
      estado: 'PROCESANDO',
      es_externo: false,
      environment: 'produccion',
      total_items: 3200,
      procesadas: 1240,
      emitidas_count: 1238,
      fallidas_count: 2,
      porcentaje: 38,
      iniciado_por_usuario_id: 1,
      iniciado_por_nombre: 'Admin Principal',
      puede_cancelar: true,
    };

    axiosClient.get.mockImplementation((url) => {
      if (url === '/api/v1/facturacion/lotes/activo') {
        return Promise.resolve({ data: { activo: true, lote: activeLote } });
      }
      if (url === '/api/v1/system/arca/status') {
        return Promise.resolve({ data: { alerta_vencimiento: false } });
      }
      return Promise.resolve({ data: {} });
    });

    const { rerender } = renderLayout(['/clientes']);

    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });
    expect(screen.getByTestId('batch-progress-text')).toHaveTextContent(
      /1\.240 \/ 3\.200 facturas - 38%/
    );

    // Simulate re-login as external user while batch is still active
    axiosClient.get.mockImplementation((url) => {
      if (url === '/api/v1/facturacion/lotes/activo') {
        return Promise.resolve({
          data: {
            activo: true,
            lote: {
              id: 42,
              estado: 'PROCESANDO',
              es_externo: true,
              puede_cancelar: false,
              mensaje: 'Proceso de facturación en curso.',
            },
          },
        });
      }
      return Promise.resolve({ data: {} });
    });

    act(() => {
      useFacturacionLoteStore.getState().resetAll();
      useAuthStore.setState({
        user: {
          id: 77,
          nombre_completo: 'Socio Externo',
          rol: { nombre: 'Comercializador' },
          es_externo: true,
        },
        login: mockLogin,
        logout: mockLogout,
      });
    });
    rerender(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/creditos']}>
          <MainLayout />
        </MemoryRouter>
      </QueryClientProvider>
    );

    await waitFor(() => {
      expect(screen.getByText(/Proceso de Facturación en Curso/i)).toBeInTheDocument();
    });
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    expect(screen.queryByText(/Admin Principal/)).not.toBeInTheDocument();
  });

  it('immediately opens global blocking overlay when triggerLockFrom423 (423 interceptor) fires', async () => {
    let resolvePoll;
    let pollCallCount = 0;
    axiosClient.get.mockImplementation((url) => {
      if (url === '/api/v1/facturacion/lotes/activo') {
        pollCallCount += 1;
        if (pollCallCount === 1) {
          return Promise.resolve({ data: { activo: false, lote: null } });
        }
        return new Promise((resolve) => {
          resolvePoll = resolve;
        });
      }
      if (url === '/api/v1/system/arca/status') {
        return Promise.resolve({ data: { alerta_vencimiento: false } });
      }
      return Promise.resolve({ data: {} });
    });

    renderLayout(['/clientes']);

    await waitFor(() => {
      expect(pollCallCount).toBe(1);
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Simulate Axios 423 response handler calling triggerLockFrom423()
    act(() => {
      useFacturacionLoteStore.getState().triggerLockFrom423();
    });

    // Modal mounts immediately in safe loading state while poll resolves
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(
      screen.getByText(/Sincronizando estado de facturación en curso/i)
    ).toBeInTheDocument();

    await act(async () => {
      resolvePoll({
        data: {
          activo: true,
          lote: {
            id: 95,
            estado: 'PROCESANDO',
            es_externo: false,
            environment: 'mock',
            total_items: 100,
            procesadas: 25,
            emitidas_count: 25,
            fallidas_count: 0,
            porcentaje: 25,
            iniciado_por_usuario_id: 1,
            iniciado_por_nombre: 'Admin Principal',
            puede_cancelar: true,
          },
        },
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId('batch-progress-text')).toHaveTextContent(
        /25 \/ 100 facturas - 25%/
      );
    });
  });

  it('pauses 30-min inactivity auto-logout while batch modal is open, keeps 14-min token refresh active, and resumes logout timer after close', async () => {
    vi.useFakeTimers();
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {});

    let batchActive = true;
    axiosClient.get.mockImplementation((url) => {
      if (url === '/api/v1/facturacion/lotes/activo') {
        return Promise.resolve({
          data: batchActive
            ? {
                activo: true,
                lote: {
                  id: 300,
                  estado: 'PROCESANDO',
                  es_externo: false,
                  environment: 'produccion',
                  total_items: 5000,
                  procesadas: 1000,
                  emitidas_count: 1000,
                  fallidas_count: 0,
                  porcentaje: 20,
                  iniciado_por_usuario_id: 2,
                  iniciado_por_nombre: 'Otro Usuario',
                  puede_cancelar: false,
                },
              }
            : { activo: false, lote: null },
        });
      }
      if (url === '/api/v1/system/arca/status') {
        return Promise.resolve({ data: { alerta_vencimiento: false } });
      }
      return Promise.resolve({ data: {} });
    });

    axiosClient.post.mockImplementation((url) => {
      if (url === '/api/auth/refresh') {
        return Promise.resolve({
          data: {
            access_token: 'refreshed-jwt',
            user: useAuthStore.getState().user,
          },
        });
      }
      return Promise.resolve({ data: {} });
    });

    try {
      renderLayout(['/clientes']);

      // Flush initial mount poll
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10);
      });
      expect(screen.getByRole('dialog')).toBeInTheDocument();

      // Advance 35 minutes while modal is open: inactivity logout MUST NOT fire, refresh MUST fire
      act(() => {
        vi.advanceTimersByTime(35 * 60 * 1000);
      });
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(mockLogout).not.toHaveBeenCalled();
      expect(alertSpy).not.toHaveBeenCalled();
      expect(axiosClient.post).toHaveBeenCalledWith('/api/auth/refresh');

      // Finish batch on non-/facturacion route as non-initiator -> auto-unlocks and resumes 30-min timer
      batchActive = false;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
      });
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

      // 29 minutes after unlock: still logged in
      act(() => {
        vi.advanceTimersByTime(29 * 60 * 1000);
      });
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(mockLogout).not.toHaveBeenCalled();

      // Crossing 30 minutes after unlock: auto-logout triggers
      act(() => {
        vi.advanceTimersByTime(2 * 60 * 1000);
      });
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(axiosClient.post).toHaveBeenCalledWith('/api/auth/logout');
      expect(mockLogout).toHaveBeenCalledTimes(1);
      expect(alertSpy).toHaveBeenCalledWith(
        expect.stringMatching(/expirado por inactividad/i)
      );
    } finally {
      alertSpy.mockRestore();
      vi.useRealTimers();
    }
  });

  it('auto-unlocks non-initiator on non-/facturacion route and external users with generic toast and no error details', async () => {
    vi.useFakeTimers();
    try {
      // 1. Internal non-initiator on /clientes
      useAuthStore.setState({
        user: {
          id: 5,
          nombre_completo: 'Operador Cobranzas',
          rol: { nombre: 'Operador de Cobranzas' },
          es_externo: false,
        },
        login: mockLogin,
        logout: mockLogout,
      });

      let batchActive = true;
      axiosClient.get.mockImplementation((url) => {
        if (url === '/api/v1/facturacion/lotes/activo') {
          return Promise.resolve({
            data: batchActive
              ? {
                  activo: true,
                  lote: {
                    id: 401,
                    estado: 'PROCESANDO',
                    es_externo: false,
                    environment: 'mock',
                    total_items: 50,
                    procesadas: 25,
                    emitidas_count: 25,
                    fallidas_count: 0,
                    porcentaje: 50,
                    iniciado_por_usuario_id: 1,
                    iniciado_por_nombre: 'Admin Principal',
                    puede_cancelar: false,
                  },
                }
              : { activo: false, lote: null },
          });
        }
        return Promise.resolve({ data: {} });
      });

      const { unmount } = renderLayout(['/clientes']);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10);
      });
      expect(screen.getByRole('dialog')).toBeInTheDocument();

      batchActive = false;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1600);
      });

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(screen.getByTestId('facturacion-completion-toast')).toHaveTextContent(
        /facturación masiva ha finalizado/i
      );
      expect(axiosClient.get).not.toHaveBeenCalledWith('/api/v1/facturacion/lotes/401');
      unmount();

      // 2. External user even on /facturacion route
      useFacturacionLoteStore.getState().resetAll();
      vi.clearAllMocks();
      useAuthStore.setState({
        user: {
          id: 88,
          nombre_completo: 'Analista Externo',
          rol: { nombre: 'Analista Externo' },
          es_externo: true,
        },
        login: mockLogin,
        logout: mockLogout,
      });

      batchActive = true;
      renderLayout(['/facturacion']);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10);
      });
      expect(screen.getByRole('dialog')).toBeInTheDocument();

      batchActive = false;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1600);
      });

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(screen.getByTestId('facturacion-completion-toast')).toHaveTextContent(
        /facturación masiva ha finalizado/i
      );
      expect(axiosClient.get).not.toHaveBeenCalledWith('/api/v1/facturacion/lotes/401');
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps summary modal open until Cerrar for initiator on any route and for internal user on /facturacion', async () => {
    vi.useFakeTimers();
    try {
      // Case A: Initiator on /clientes
      let batchActive = true;
      axiosClient.get.mockImplementation((url) => {
        if (url === '/api/v1/facturacion/lotes/activo') {
          return Promise.resolve({
            data: batchActive
              ? {
                  activo: true,
                  lote: {
                    id: 501,
                    estado: 'PROCESANDO',
                    es_externo: false,
                    environment: 'produccion',
                    total_items: 10,
                    procesadas: 5,
                    emitidas_count: 5,
                    fallidas_count: 0,
                    porcentaje: 50,
                    iniciado_por_usuario_id: 1,
                    iniciado_por_nombre: 'Admin Principal',
                    puede_cancelar: true,
                  },
                }
              : { activo: false, lote: null },
          });
        }
        if (url === '/api/v1/facturacion/lotes/501') {
          return Promise.resolve({
            data: {
              id: 501,
              estado: 'COMPLETADO_CON_ERRORES',
              es_externo: false,
              environment: 'produccion',
              iniciado_por_usuario_id: 1,
              iniciado_por_nombre: 'Admin Principal',
              emitidas_count: 9,
              fallidas_count: 1,
              canceladas_pendientes_count: 0,
              errores: [{ cobranza_id: 99, error: 'CUIT inválido' }],
            },
          });
        }
        return Promise.resolve({ data: {} });
      });

      const { unmount } = renderLayout(['/clientes']);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10);
      });
      expect(screen.getByRole('dialog')).toBeInTheDocument();

      batchActive = false;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1600);
      });

      expect(screen.getByRole('dialog')).toBeInTheDocument();
      expect(screen.getByText(/Facturación Completada con Errores/i)).toBeInTheDocument();
      expect(screen.getByTestId('batch-errors-list')).toHaveTextContent('Cobranza #99: CUIT inválido');

      // Clicking Cerrar closes summary modal
      act(() => {
        screen.getByRole('button', { name: /^Cerrar$/i }).click();
      });
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      unmount();

      // Case B: Non-initiator internal user on /facturacion
      useFacturacionLoteStore.getState().resetAll();
      useAuthStore.setState({
        user: {
          id: 2,
          nombre_completo: 'Finanzas Viewer',
          rol: { nombre: 'Responsable de Finanzas' },
          es_externo: false,
        },
        login: mockLogin,
        logout: mockLogout,
      });

      batchActive = true;
      renderLayout(['/facturacion']);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10);
      });

      batchActive = false;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1600);
      });

      expect(screen.getByRole('dialog')).toBeInTheDocument();
      expect(screen.getByTestId('summary-emitidas-count')).toHaveTextContent('9');
      expect(screen.getByRole('button', { name: /^Cerrar$/i })).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });
});
