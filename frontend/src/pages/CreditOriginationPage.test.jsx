import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { vi } from 'vitest';
import CreditOriginationPage from './CreditOriginationPage';
import axiosClient from '../api/axiosClient';
import { useAuthStore } from '../store/useAuthStore';
import useAppStore from '../store/useAppStore';

vi.mock('../api/axiosClient', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
  },
}));

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={['/alta-credito']}>
      <CreditOriginationPage />
    </MemoryRouter>
  );

describe('CreditOriginationPage external Comercializador Step 5 actions', () => {
  const socioAsignado = { id: 2, razon_social: 'Mutual AMUF', dia_corte: 28 };

  const baseCliente = {
    cuil: '20301111111',
    documento: '30111111',
    nombre: 'Juan',
    apellido: 'Perez',
    cbu: '0110599520000001234567',
    empleador_id: 10,
    estado: 'ACTIVO',
    referidos: [],
  };

  beforeEach(() => {
    vi.clearAllMocks();
    window.scrollTo = vi.fn();

    useAuthStore.setState({
      user: {
        id: 50,
        nombre_completo: 'Carlos Comercializador',
        rol: { nombre: 'Comercializador' },
        es_externo: true,
        socios_asignados: [{ id: 2, razon_social: 'Mutual AMUF' }],
      },
    });
  });

  const setupApiMocks = () => {
    axiosClient.get.mockImplementation((url) => {
      if (url === '/api/v1/clientes/20301111111') {
        return Promise.resolve({ data: baseCliente });
      }
      if (url.includes('/validar_politicas')) {
        return Promise.resolve({ data: { valid: true } });
      }
      if (url.endsWith('/bcra')) {
        return Promise.resolve({ data: { Estado: 'Sin Deudas' } });
      }
      if (url.endsWith('/riesgo')) {
        return Promise.resolve({ data: { puntaje_total: 10, nivel_riesgo: 'BAJO', detalles: [] } });
      }
      if (url.endsWith('/historial-creditos')) {
        return Promise.resolve({ data: { items: [] } });
      }
      if (url.endsWith('/perfil_transaccional')) {
        return Promise.resolve({
          data: {
            sueldo_bruto: 500000,
            sueldo_neto: 400000,
            asignacion_familiar: 0,
            horas_extras: 0,
            vacaciones: 0,
            otros: 0,
            descuentos_voluntarios: 0,
          },
        });
      }
      if (url.includes('/cuota_afectable')) {
        return Promise.resolve({
          data: { base: 400000, cupo: 100000, maximos: [] },
        });
      }
      if (url.startsWith('/api/v1/creditos/simular-cuotas')) {
        return Promise.resolve({
          data: [
            {
              nro_cuota: 1,
              fecha_vencimiento: '2027-01-28',
              capital: 50000,
              interes: 2000,
              iva: 420,
            },
          ],
        });
      }
      return Promise.resolve({ data: {} });
    });

    axiosClient.put.mockImplementation((url) => {
      if (url === '/api/v1/clientes/20301111111') {
        return Promise.resolve({ data: { ...baseCliente, repet: false } });
      }
      return Promise.resolve({ data: {} });
    });

    axiosClient.post.mockImplementation((url) => {
      if (url.endsWith('/perfil_transaccional')) {
        return Promise.resolve({ data: { status: 'ok' } });
      }
      if (url === '/api/v1/creditos/originacion') {
        return Promise.resolve({
          data: { status: 'success', credito_id: 999, estado: 'CARGANDO' },
        });
      }
      return Promise.resolve({ data: {} });
    });
  };

  const advanceToStep5 = async (user, capitalNeto = '95000') => {
    // Paso 1: Buscar cliente
    await user.type(screen.getByPlaceholderText('Ingrese DNI o CUIL'), '20301111111');
    await user.click(screen.getByRole('button', { name: /Buscar/i }));

    // Paso 2: Actualizar datos cliente
    const continuarBtn = await screen.findByRole('button', { name: /Actualizar Datos y Continuar/i });
    await user.click(continuarBtn);

    // Paso 3: Perfil Transaccional
    const guardarPerfilBtn = await screen.findByRole('button', { name: /Guardar Perfil y Continuar/i });
    await user.click(guardarPerfilBtn);

    // Paso 4: Condiciones del Crédito
    await screen.findByText(/Paso 4: Condiciones del Crédito/i);
    const capitalInput = screen.getByPlaceholderText('$ 0,00');
    await user.type(capitalInput, capitalNeto);

    const selects = screen.getAllByRole('combobox');
    const tasaSelect = selects[1];
    await user.selectOptions(tasaSelect, '10');

    await user.click(screen.getByRole('button', { name: /Simular Crédito/i }));
    await screen.findByText(/Paso 5: Simulación y Transferencias/i);
  };

  it('enables Step 5 buttons and creates CARGANDO credit when gasto_1_socio_id belongs to an unassigned Socio', async () => {
    const user = userEvent.setup();
    setupApiMocks();

    useAppStore.setState({
      nacionalidades: [{ id: 1, nombre: 'Argentina' }],
      provincias: [{ id: 1, nombre: 'Buenos Aires' }],
      empleadores: [{ id: 10, razon_social: 'Empleador AMUF', socio_comercial_id: 2 }],
      socios: [socioAsignado],
      tasasYComisiones: [
        {
          id: 10,
          estado: 'ACTIVA',
          socio_originador_id: 2,
          plazo: 6,
          gracia: 2,
          tna_c_iva: 0.6,
          gasto_1_porcentaje: 0.05,
          gasto_1_socio_id: 1, // Socio externo no presente en store.socios
          gasto_1_socio: {
            id: 1,
            razon_social: 'Yoyo S.A.',
            cuit: '30000000000',
            cbu: '0110599520000009999999',
          },
          gasto_2_porcentaje: 0,
          gasto_2_socio_id: null,
          gasto_2_socio: null,
          porcentaje_sellado: 0,
        },
      ],
    });

    renderPage();
    await advanceToStep5(user);

    const previewBtn = screen.getByRole('button', { name: 'Descargar Legajo (Borrador)' });
    const createBtn = screen.getByRole('button', { name: 'Crear Solicitud (CARGANDO)' });

    expect(previewBtn).toBeEnabled();
    expect(createBtn).toBeEnabled();
    expect(screen.getByText('Yoyo S.A.')).toBeInTheDocument();

    await user.click(createBtn);

    await waitFor(() => {
      expect(axiosClient.post).toHaveBeenCalledWith(
        '/api/v1/creditos/originacion',
        expect.objectContaining({
          cliente_cuil: '20301111111',
          capital: 100000,
          socio_originador_id: 2,
          comision_id: 10,
          transferencias: [
            {
              cbu: '0110599520000001234567',
              cuit: '20301111111',
              razon_social: 'Juan Perez',
              monto: 95000,
            },
            {
              cbu: '0110599520000009999999',
              cuit: '30000000000',
              razon_social: 'Yoyo S.A.',
              monto: 5000,
            },
          ],
        })
      );
    });

    expect(await screen.findByText(/Solicitud #999/i)).toBeInTheDocument();
  });

  it('enables Step 5 buttons with fallback transfer row when gasto_1_porcentaje > 0 and gasto_1_socio_id is null', async () => {
    const user = userEvent.setup();
    setupApiMocks();

    useAppStore.setState({
      nacionalidades: [{ id: 1, nombre: 'Argentina' }],
      provincias: [{ id: 1, nombre: 'Buenos Aires' }],
      empleadores: [{ id: 10, razon_social: 'Empleador AMUF', socio_comercial_id: 2 }],
      socios: [socioAsignado],
      tasasYComisiones: [
        {
          id: 10,
          estado: 'ACTIVA',
          socio_originador_id: 2,
          plazo: 6,
          gracia: 2,
          tna_c_iva: 0.6,
          gasto_1_porcentaje: 0.05,
          gasto_1_socio_id: null,
          gasto_2_porcentaje: 0,
          gasto_2_socio_id: null,
          porcentaje_sellado: 0,
        },
      ],
    });

    renderPage();
    await advanceToStep5(user);

    const previewBtn = screen.getByRole('button', { name: 'Descargar Legajo (Borrador)' });
    const createBtn = screen.getByRole('button', { name: 'Crear Solicitud (CARGANDO)' });

    expect(previewBtn).toBeEnabled();
    expect(createBtn).toBeEnabled();
    expect(screen.getByText('Gasto de Otorgamiento 1')).toBeInTheDocument();
  });

  it('ignores negative fee rates, computes cent-exact Capital del Crédito, sanitizes "None" cuit, and keeps buttons enabled', async () => {
    const user = userEvent.setup();
    setupApiMocks();

    useAppStore.setState({
      nacionalidades: [{ id: 1, nombre: 'Argentina' }],
      provincias: [{ id: 1, nombre: 'Buenos Aires' }],
      empleadores: [{ id: 10, razon_social: 'Empleador AMUF', socio_comercial_id: 2 }],
      socios: [socioAsignado],
      tasasYComisiones: [
        {
          id: 10,
          estado: 'ACTIVA',
          socio_originador_id: 2,
          plazo: 6,
          gracia: 1,
          tna_c_iva: 1.57,
          gasto_1_porcentaje: 0.14,
          gasto_1_socio_id: 10,
          gasto_1_socio: {
            id: 10,
            razon_social: 'AMJAR',
            cuit: 'None',
            cbu: '',
          },
          gasto_2_porcentaje: -0.01,
          gasto_2_socio_id: null,
          gasto_2_socio: null,
          porcentaje_sellado: 0,
        },
      ],
    });

    renderPage();
    await advanceToStep5(user, '390000');

    const summaryCapital = screen.getByText(/Capital del Crédito:/i).parentElement;
    const summaryTerceros = screen.getByText(/Terceros:/i).parentElement;
    expect(summaryCapital).toHaveTextContent(/453\.488,37/);
    expect(summaryTerceros).toHaveTextContent(/63\.488,37/);
    expect(screen.queryByText('None')).not.toBeInTheDocument();

    const previewBtn = screen.getByRole('button', { name: 'Descargar Legajo (Borrador)' });
    const createBtn = screen.getByRole('button', { name: 'Crear Solicitud (CARGANDO)' });
    expect(previewBtn).toBeEnabled();
    expect(createBtn).toBeEnabled();

    await user.click(createBtn);

    await waitFor(() => {
      expect(axiosClient.post).toHaveBeenCalledWith(
        '/api/v1/creditos/originacion',
        expect.objectContaining({
          capital: 453488.37,
          transferencias: [
            {
              cbu: '0110599520000001234567',
              cuit: '20301111111',
              razon_social: 'Juan Perez',
              monto: 390000,
            },
            {
              cbu: '',
              cuit: '',
              razon_social: 'AMJAR',
              monto: 63488.37,
            },
          ],
        })
      );
    });
  });
});
