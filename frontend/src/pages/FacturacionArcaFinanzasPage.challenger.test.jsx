import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { vi } from 'vitest';
import axiosClient from '../api/axiosClient';
import FacturacionArcaFinanzasPage from './FacturacionArcaFinanzasPage';

vi.mock('../api/axiosClient', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
  },
  downloadFile: vi.fn(),
}));

describe('FacturacionArcaFinanzasPage Contabilium modal race/staleness probe', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('syncs configured defaults into the Contabilium modal even if opened before refreshArcaStatus resolves', async () => {
    let resolveStatus;
    const pendingStatus = new Promise((resolve) => {
      resolveStatus = resolve;
    });

    axiosClient.get.mockImplementation((url) => {
      if (url === '/api/v1/facturacion/tipos-comprobante') {
        return Promise.resolve({ data: [] });
      }
      if (url === '/api/v1/facturacion/receptores') {
        return Promise.resolve({ data: { receptores: [], provincias: [] } });
      }
      if (url === '/api/v1/facturacion/emitidas') {
        return Promise.resolve({
          data: {
            items: [],
            kpis: {
              total_facturado_neto: 0,
              total_iva_debito: 0,
              total_notas_credito: 0,
              cantidad_comprobantes: 0,
            },
          },
        });
      }
      if (url === '/api/v1/system/arca/status') {
        return pendingStatus;
      }
      return Promise.resolve({ data: {} });
    });

    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <FacturacionArcaFinanzasPage />
      </MemoryRouter>
    );

    const csvBtn = await screen.findByRole('button', {
      name: /Descargar CSV \(Contabilium\)/i,
    });
    // User clicks before /api/v1/system/arca/status?check_online=true finishes
    await user.click(csvBtn);

    const cuentaInput = await screen.findByLabelText(/Código Cuenta Contable/i);
    const formaInput = screen.getByLabelText(/Forma de Pago/i);
    expect(cuentaInput.value).toBe('1.1.1.24');

    // Now /api/v1/system/arca/status resolves with custom persisted defaults
    resolveStatus({
      data: {
        environment: 'produccion',
        punto_venta_default: 4,
        condicion_iva_emisor: 'RESPONSABLE_INSCRIPTO',
        arca_online: true,
        contabilium_cuenta_contable_default: '4.1.2.05',
        contabilium_forma_pago_default: 'Transferencia',
      },
    });

    await waitFor(() => {
      expect(cuentaInput.value).toBe('4.1.2.05');
      expect(formaInput.value).toBe('Transferencia');
    });
  });
});
