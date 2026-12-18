import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { vi } from 'vitest';
import axiosClient from '../api/axiosClient';
import FacturacionPage from './FacturacionPage';

vi.mock('../api/axiosClient', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
  },
  downloadFile: vi.fn(),
}));

const renderFacturacionPage = () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <FacturacionPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
};

describe('FacturacionPage live ARCA online status and emission blocking', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows green ARCA En Línea badge and enables Procesar Facturación when online, and blocks it when offline until refreshed', async () => {
    let isOnline = false;
    axiosClient.get.mockImplementation((url) => {
      if (url === '/api/v1/facturacion/ultima-fecha') {
        return Promise.resolve({ data: { ultima_fecha: null } });
      }
      if (url === '/api/v1/facturacion/pendientes') {
        return Promise.resolve({
          data: {
            total: 1,
            items: [
              {
                id: 101,
                fecha: '2026-12-18',
                cliente: 'JUAN PEREZ',
                socio_originador: 'Socio Demo',
                vencimiento_cuota: '2026-12-18',
                proceso_nombre: 'Debito Directo',
                tipo_cobranza: 'CUOTA',
                capital: 1000,
                interes: 200,
                iva: 42,
                importe_total: 1242,
              },
            ],
          },
        });
      }
      if (url === '/api/v1/system/arca/status') {
        return Promise.resolve({
          data: {
            environment: 'produccion',
            punto_venta_default: 4,
            condicion_iva_emisor: 'RESPONSABLE_INSCRIPTO',
            arca_online: isOnline,
            arca_estado_conexion: isOnline ? 'ONLINE' : 'OFFLINE',
            arca_detalle_conexion: isOnline
              ? 'Servidores ARCA operativos'
              : 'WSFEv1 inaccesible',
          },
        });
      }
      return Promise.resolve({ data: {} });
    });

    const user = userEvent.setup();
    renderFacturacionPage();

    const pill = await screen.findByTestId('arca-online-status-pill');
    await waitFor(() => {
      expect(pill).toHaveTextContent(/ARCA Caído · Producción/i);
    });
    expect(screen.getByRole('alert')).toHaveTextContent(/ARCA no se encuentra disponible/i);

    const processBtn = await screen.findByRole('button', { name: /Procesar Facturación/i });
    await waitFor(() => {
      expect(screen.getByText(/Cobranzas Pendientes \(1\)/i)).toBeInTheDocument();
    });
    expect(processBtn).toBeDisabled();

    // Recover ARCA and click refresh
    isOnline = true;
    const refreshBtn = screen.getByRole('button', { name: /Actualizar estado de conexión ARCA/i });
    await user.click(refreshBtn);

    await waitFor(() => {
      expect(pill).toHaveTextContent(/ARCA En Línea · Producción/i);
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(processBtn).toBeEnabled();
  });
});
