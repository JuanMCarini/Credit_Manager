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

let mockAuthUser = { rol: 'Administrador', email: 'admin@test.com' };

vi.mock('../store/useAuthStore', () => ({
  useAuthStore: () => ({
    user: mockAuthUser,
  }),
}));

describe('ArcaConfigPage Contabilium default configuration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthUser = { rol: 'Administrador', email: 'admin@test.com' };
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

  it('renders read-only X.509, fiscal, FCE MiPyME, and Contabilium summary for Socio / Directorio without CSR/CRT/key/save/test controls', async () => {
    mockAuthUser = {
      rol: { nombre: 'Socio / Directorio' },
      email: 'socio@test.com',
      es_externo: false,
    };

    axiosClient.get.mockImplementation((url) => {
      if (url === '/api/v1/system/arca/status') {
        return Promise.resolve({
          data: {
            environment: 'homologacion',
            cuit: '30712345678',
            punto_venta_default: 4,
            dias_alerta_vencimiento: 7,
            condicion_iva_emisor: 'RESPONSABLE_INSCRIPTO',
            condicion_iva_emisor_label: 'IVA Responsable Inscripto',
            nro_iibb: '901-123456-7',
            inicio_actividades: '15/03/2021',
            cbu_fce_default: '0720000720000000123456',
            fce_sistema_circulacion: 'SCA',
            contabilium_cuenta_contable_default: '4.1.1.01',
            contabilium_forma_pago_default: 'Transferencia',
            estado_vigencia: 'VIGENTE',
            subject: 'CN=yoyo-wsfe, O=Yoyo S.A.',
            fecha_emision: '2026-01-01T10:00:00Z',
            fecha_vencimiento: '2027-01-01T10:00:00Z',
            dias_restantes: 365,
            has_csr: true,
            has_private_key: true,
            has_certificate: true,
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

    const { container } = render(
      <MemoryRouter>
        <ArcaConfigPage />
      </MemoryRouter>
    );

    // Vigencia X.509 visible
    expect(await screen.findByText('Estado del Certificado Digital X.509')).toBeInTheDocument();
    expect(screen.getByText('Vigente')).toBeInTheDocument();
    expect(screen.getByText('CN=yoyo-wsfe, O=Yoyo S.A.')).toBeInTheDocument();
    expect(screen.getByText('365 días')).toBeInTheDocument();

    // Resumen solo lectura de Parámetros Fiscales, FCE MiPyME y Contabilium
    expect(screen.getByText('901-123456-7')).toBeInTheDocument();
    expect(screen.getByText('15/03/2021')).toBeInTheDocument();
    expect(screen.getByText('0720000720000000123456')).toBeInTheDocument();
    expect(screen.getByText('SCA')).toBeInTheDocument();
    expect(screen.getByText('4.1.1.01')).toBeInTheDocument();
    expect(screen.getByText('Transferencia')).toBeInTheDocument();

    // Controles de mutación y descarga de claves completamente ausentes
    expect(screen.queryByRole('button', { name: /Generar y Descargar \.csr/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Descargar arca\.csr actual/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Respaldar arca\.key/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Validar y Guardar Certificado/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Guardar Configuración/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Probar Conexión con ARCA/i })).not.toBeInTheDocument();
    expect(container.querySelectorAll('input[type="file"]')).toHaveLength(0);
    expect(container.querySelectorAll('form')).toHaveLength(0);
  });
});
