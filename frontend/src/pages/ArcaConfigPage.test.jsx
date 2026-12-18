import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { vi } from 'vitest';
import axiosClient from '../api/axiosClient';
import ArcaConfigPage from './ArcaConfigPage';

vi.mock('../api/axiosClient', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
  },
}));

vi.mock('../store/useAuthStore', () => ({
  useAuthStore: () => ({
    user: { rol: 'Administrador', email: 'admin@test.com' },
  }),
}));

describe('ArcaConfigPage Contabilium default configuration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    axiosClient.get.mockImplementation((url) => {
      if (url === '/api/v1/system/arca/status') {
        return Promise.resolve({
          data: {
            environment: 'mock',
            cuit: '30712345678',
            punto_venta_default: 3,
            dias_alerta_vencimiento: 5,
            condicion_iva_emisor: 'RESPONSABLE_INSCRIPTO',
            nro_iibb: '30712345678',
            inicio_actividades: '01/01/2020',
            cbu_fce_default: '',
            fce_sistema_circulacion: 'ADC',
            contabilium_cuenta_contable_default: '1.1.1.24',
            contabilium_forma_pago_default: 'Default: Banco a conciliar',
            estado_vigencia: 'SIN_CERTIFICADO',
          },
        });
      }
      if (url === '/api/v1/system/company') {
        return Promise.resolve({
          data: { cuit: '30712345678', razon_social: 'Yoyo S.A.' },
        });
      }
      return Promise.resolve({ data: {} });
    });
    axiosClient.put.mockResolvedValue({
      data: {
        status: 'success',
        message: 'Parámetros de facturación ARCA actualizados correctamente.',
      },
    });
  });

  it('loads and saves contabilium_cuenta_contable_default and contabilium_forma_pago_default symmetrically', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <ArcaConfigPage />
      </MemoryRouter>
    );

    const cuentaInput = await screen.findByLabelText(/CodigoCuentaContable por defecto/i);
    const formaPagoInput = await screen.findByLabelText(/Forma de Pago por defecto/i);

    await waitFor(() => {
      expect(cuentaInput.value).toBe('1.1.1.24');
      expect(formaPagoInput.value).toBe('Default: Banco a conciliar');
    });

    await user.clear(cuentaInput);
    await user.type(cuentaInput, '4.1.1.01');
    await user.clear(formaPagoInput);
    await user.type(formaPagoInput, 'Transferencia');

    const saveBtn = screen.getByRole('button', { name: /Guardar Configuración/i });
    await user.click(saveBtn);

    await waitFor(() => {
      expect(axiosClient.put).toHaveBeenCalledWith(
        '/api/v1/system/arca/config',
        expect.objectContaining({
          contabilium_cuenta_contable_default: '4.1.1.01',
          contabilium_forma_pago_default: 'Transferencia',
        })
      );
    });

    expect(
      await screen.findByText(/Parámetros de facturación ARCA actualizados correctamente/i)
    ).toBeInTheDocument();

    // Verify empty string values can also be saved symmetrically without reverting to defaults
    await user.clear(cuentaInput);
    await user.clear(formaPagoInput);
    await user.click(saveBtn);

    await waitFor(() => {
      expect(axiosClient.put).toHaveBeenLastCalledWith(
        '/api/v1/system/arca/config',
        expect.objectContaining({
          contabilium_cuenta_contable_default: '',
          contabilium_forma_pago_default: '',
        })
      );
    });
  });
});
