import React from 'react';
import { render, screen, waitFor, within, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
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

describe('CreditOriginationPage edit flow (R2) and Step 4 card exclusion (R3)', () => {
  const socioAsignado = { id: 2, razon_social: 'Mutual AMUF', dia_corte: 28 };
  const baseTasa = {
    id: 10,
    estado: 'ACTIVA',
    socio_originador_id: 2,
    plazo: 6,
    gracia: 2,
    tna_c_iva: 0.6,
    gasto_1_porcentaje: 0.05,
    gasto_1_socio_id: 1,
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
  };

  const baseCliente = {
    cuil: '20301111111',
    documento: '30111111',
    nombre: 'Juan',
    apellido: 'Perez',
    telefono: '1155550000',
    cbu: '0110599520000001234567',
    empleador_id: 10,
    id_provincia: null,
    id_nacionalidad: '',
    calle_nro: '',
    sexo: '',
    fecha_nacimiento: '',
    fecha_ingreso: '',
    estado: 'ACTIVO',
    tiene_deuda_activa: true,
    referidos: [],
  };

  const makeCreditRow = (overrides = {}) => ({
    ID: 1092,
    'ID Externo': 'EXT-1092',
    'Socio Originador': 'Mutual AMUF',
    'Cliente CUIL': '20301111111',
    Capital: 100000,
    Plazo: 6,
    'TNA con IVA': 0.6,
    'ID Tasa Comision': 10,
    'Tipo Crédito': 'SISTEMA FRANCES',
    Estado: 'PENDIENTE_ANALISIS',
    'Fecha Emisión': '2026-12-01',
    'Documentos Count': 2,
    'Ultimo Motivo': null,
    'Creado Por Usuario ID': 50,
    ...overrides,
  });

  const setupStore = () => {
    useAppStore.setState({
      nacionalidades: [{ id: 1, nombre: 'Argentina' }],
      provincias: [{ id: 1, nombre: 'Buenos Aires' }],
      empleadores: [{ id: 10, razon_social: 'Empleador AMUF', socio_comercial_id: 2 }],
      socios: [socioAsignado],
      tasasYComisiones: [baseTasa],
    });
  };

  const setupEditMocks = ({
    creditRow = makeCreditRow(),
    historialItems = [
      {
        id: 1092,
        tipo_credito: 'SISTEMA FRANCES',
        fecha_emision: '2026-12-01',
        plazo: 6,
        estado: creditRow.Estado,
        cuotas_adeudadas: 0,
        capital_adeudado: 0,
        monto_total: 0,
      },
      {
        id: 1058,
        tipo_credito: 'SISTEMA FRANCES',
        fecha_emision: '2026-10-01',
        plazo: 12,
        estado: 'ACTIVO',
        cuotas_adeudadas: 4,
        capital_adeudado: 40000,
        monto_total: 48000,
      },
    ],
    simulateBackendExclude = true,
  } = {}) => {
    axiosClient.get.mockImplementation((url, config) => {
      if (url === '/api/v1/creditos') {
        return Promise.resolve({ data: { items: [creditRow], total: 1 } });
      }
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
        const excludeId = config?.params?.exclude_credito_id;
        const filtered =
          simulateBackendExclude && excludeId != null
            ? historialItems.filter((item) => String(item.id) !== String(excludeId))
            : historialItems;
        return Promise.resolve({ data: { items: filtered, total: filtered.length } });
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
          data: { base: 400000, cupo: 100000, maximos: [{ id: 10, plazo: 6, gracia: 2, tna_c_iva: 0.6, cap_neto_max: 200000 }] },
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
      if (url.endsWith('/documentos')) {
        return Promise.resolve({
          data: [
            {
              id: 1,
              nombre_archivo: 'dni.pdf',
              fecha_subida: '2026-12-01T10:00:00Z',
              es_legajo_firmado: false,
            },
          ],
        });
      }
      if (url.endsWith('/transferencias')) {
        return Promise.resolve({ data: [] });
      }
      return Promise.resolve({ data: {} });
    });

    axiosClient.put.mockImplementation((url, payload) => {
      if (url === '/api/v1/clientes/20301111111') {
        return Promise.resolve({ data: { ...payload, repet: false } });
      }
      if (url === `/api/v1/creditos/${creditRow.ID}/solicitud`) {
        return Promise.resolve({ data: { status: 'success', estado: creditRow.Estado } });
      }
      return Promise.resolve({ data: {} });
    });

    axiosClient.post.mockImplementation((url) => {
      if (url.endsWith('/perfil_transaccional')) {
        return Promise.resolve({ data: { status: 'ok' } });
      }
      return Promise.resolve({ data: {} });
    });
  };

  beforeEach(() => {
    vi.clearAllMocks();
    window.scrollTo = vi.fn();
    setupStore();
  });

  it.each([
    { rol: 'Analista Externo', es_externo: true, id: 11 },
    { rol: 'Gerente Externo', es_externo: true, id: 12 },
    { rol: 'Comercializador', es_externo: true, id: 50 },
    { rol: 'Administrador', es_externo: false, id: 1 },
    { rol: 'Oficial de Crédito', es_externo: false, id: 2 },
  ])('inicia edición directamente en Paso 2 y oculta Paso 1 por completo para rol $rol', async (userConfig) => {
    useAuthStore.setState({ user: { ...userConfig, nombre_completo: 'Test User' }, token: 't' });
    setupEditMocks({ creditRow: makeCreditRow({ Estado: 'OBSERVADO' }) });

    render(
      <MemoryRouter initialEntries={['/alta-credito?editId=1092']}>
        <CreditOriginationPage />
      </MemoryRouter>
    );

    expect(screen.queryByText(/Paso 1: Buscar Cliente/i)).not.toBeInTheDocument();
    expect(await screen.findByText(/Paso 2: Actualización Obligatoria: Juan Perez/i)).toBeInTheDocument();
    expect(screen.queryByText(/Paso 1: Buscar Cliente/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Volver a la búsqueda/i })).not.toBeInTheDocument();
  });

  it('inicia en Paso 2 sin renderizar ClientForm vacío mientras loadingEditInit está activo y también soporta location.state.editCredito', async () => {
    useAuthStore.setState({ user: { id: 11, rol: 'Analista Externo', es_externo: true }, token: 't' });

    let resolveCreds;
    axiosClient.get.mockImplementation((url) => {
      if (url === '/api/v1/creditos') {
        return new Promise((resolve) => {
          resolveCreds = resolve;
        });
      }
      if (url === '/api/v1/clientes/20301111111') {
        return Promise.resolve({ data: baseCliente });
      }
      return Promise.resolve({ data: { items: [] } });
    });

    render(
      <MemoryRouter initialEntries={[{ pathname: '/alta-credito', state: { editCredito: { ID: 1092 } } }]}>
        <CreditOriginationPage />
      </MemoryRouter>
    );

    expect(screen.getByText(/Cargando datos de la solicitud #1092/i)).toBeInTheDocument();
    expect(screen.queryByText(/Paso 1: Buscar Cliente/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Paso 2:/i)).not.toBeInTheDocument();

    resolveCreds({ data: { items: [makeCreditRow()], total: 1 } });

    expect(await screen.findByText(/Paso 2: Actualización Obligatoria: Juan Perez/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Volver a la búsqueda/i })).not.toBeInTheDocument();
  });

  it('completa flujo 2 -> 3 -> 4 -> 5 para Analista Externo, sanitiza cliente, preserva socio/tasa, excluye crédito en edición en Paso 4 y guarda solicitud', async () => {
    const user = userEvent.setup();
    useAuthStore.setState({ user: { id: 11, rol: 'Analista Externo', es_externo: true }, token: 't' });
    setupEditMocks({
      creditRow: makeCreditRow({ Estado: 'PENDIENTE_ANALISIS', 'Creado Por Usuario ID': 50 }),
      // Simular que historial-creditos devuelve ambos incluso sin filtro para validar el filtrado defensivo en UI también
      simulateBackendExclude: false,
    });

    const { container } = render(
      <MemoryRouter initialEntries={['/alta-credito?editId=1092']}>
        <CreditOriginationPage />
      </MemoryRouter>
    );

    await screen.findByText(/Paso 2: Actualización Obligatoria: Juan Perez/i);

    const telefonoInput = container.querySelector('input[name="telefono"]');
    await user.clear(telefonoInput);
    await user.type(telefonoInput, '1199998888');

    await user.click(screen.getByRole('button', { name: /Actualizar Datos y Continuar/i }));

    await waitFor(() => {
      expect(axiosClient.put).toHaveBeenCalledWith(
        '/api/v1/clientes/20301111111',
        expect.objectContaining({
          telefono: '1199998888',
          id_provincia: null,
          id_nacionalidad: null,
          calle_nro: null,
          sexo: null,
          fecha_nacimiento: null,
          fecha_ingreso: null,
        })
      );
    });

    expect(axiosClient.get).toHaveBeenCalledWith('/api/v1/clientes/20301111111/validar_politicas?socio_id=2');
    expect(axiosClient.get).toHaveBeenCalledWith('/api/v1/clientes/20301111111/historial-creditos', {
      params: { exclude_credito_id: 1092 },
    });

    // Paso 3
    const guardarPerfilBtn = await screen.findByRole('button', { name: /Guardar Perfil y Continuar/i });
    // Simular actualización del store mientras el usuario está en Paso 3: no debe retroceder a Paso 2
    act(() => {
      useAppStore.setState((prev) => ({ ...prev, socios: [...prev.socios] }));
    });
    await user.click(guardarPerfilBtn);

    // Paso 4
    await screen.findByText(/Paso 4: Condiciones del Crédito/i);

    await waitFor(() => {
      expect(axiosClient.get).toHaveBeenCalledWith(
        '/api/v1/clientes/20301111111/cuota_afectable?socio_id=2&exclude_credito_id=1092'
      );
    });

    // Verifica que socio_id y tasa_id fueron preservados (no reseteados)
    const step4Selects = screen.getAllByRole('combobox');
    expect(step4Selects[0]).toHaveValue('2');
    expect(step4Selects[1]).toHaveValue('10');

    // R3: Verifica tarjeta "Situación Crediticia con la Empresa" excluye #1092 y muestra #1058
    const empresaCard = screen.getByText(/Situación Crediticia con la Empresa/i).closest('div');
    expect(within(empresaCard).queryByText('#1092')).not.toBeInTheDocument();
    expect(within(empresaCard).getByText('#1058')).toBeInTheDocument();

    // Verifica navegación hacia atrás 4 -> 3 -> 2 sin mostrar nunca Paso 1 ni Volver a la búsqueda
    await user.click(screen.getByRole('button', { name: /Volver al perfil transaccional/i }));
    await screen.findByText(/Paso 3: Perfil Transaccional/i);
    await user.click(screen.getByRole('button', { name: /Volver a los datos/i }));
    await screen.findByText(/Paso 2: Actualización Obligatoria: Juan Perez/i);
    expect(screen.queryByText(/Paso 1: Buscar Cliente/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Volver a la búsqueda/i })).not.toBeInTheDocument();

    // Avanzar nuevamente a Paso 4 y simular hacia Paso 5
    await user.click(screen.getByRole('button', { name: /Actualizar Datos y Continuar/i }));
    await user.click(await screen.findByRole('button', { name: /Guardar Perfil y Continuar/i }));
    await screen.findByText(/Paso 4: Condiciones del Crédito/i);

    await user.click(screen.getByRole('button', { name: /Simular Crédito/i }));
    await screen.findByText(/Paso 5: Simulación y Transferencias/i);

    await user.click(screen.getByRole('button', { name: /Guardar Cambios en Solicitud/i }));

    await waitFor(() => {
      expect(axiosClient.put).toHaveBeenCalledWith(
        '/api/v1/creditos/1092/solicitud',
        expect.objectContaining({
          capital: 100000,
          socio_originador_id: 2,
          comision_id: 10,
        })
      );
    });

    // Resumen post-edición externo renderiza limpio sin pasos 2-5 debajo
    expect(await screen.findByText(/Solicitud #1092 — Juan Perez/i)).toBeInTheDocument();
    expect(screen.queryByText(/Paso 5: Simulación y Transferencias/i)).not.toBeInTheDocument();

    // En PENDIENTE_ANALISIS para Analista Externo, LegajoModal abre en allowUploadOnly (sin botón eliminar)
    await user.click(screen.getByRole('button', { name: /Cargar Documentos del Legajo/i }));
    expect(await screen.findByText('dni.pdf')).toBeInTheDocument();
    expect(screen.queryByTitle('Eliminar')).not.toBeInTheDocument();
  });

  it('muestra mensaje vacío en tarjeta Empresa de Paso 4 cuando el crédito en edición es el único crédito del cliente', async () => {
    const user = userEvent.setup();
    useAuthStore.setState({ user: { id: 12, rol: 'Gerente Externo', es_externo: true }, token: 't' });
    setupEditMocks({
      creditRow: makeCreditRow({ Estado: 'ANALIZADO' }),
      historialItems: [
        {
          id: 1092,
          tipo_credito: 'SISTEMA FRANCES',
          fecha_emision: '2026-12-01',
          plazo: 6,
          estado: 'ANALIZADO',
          cuotas_adeudadas: 0,
          capital_adeudado: 0,
          monto_total: 0,
        },
      ],
    });

    render(
      <MemoryRouter initialEntries={['/alta-credito?editId=1092']}>
        <CreditOriginationPage />
      </MemoryRouter>
    );

    await screen.findByText(/Paso 2: Actualización Obligatoria/i);
    await user.click(screen.getByRole('button', { name: /Actualizar Datos y Continuar/i }));
    await user.click(await screen.findByRole('button', { name: /Guardar Perfil y Continuar/i }));

    await screen.findByText(/Paso 4: Condiciones del Crédito/i);
    const empresaCard = screen.getByText(/Situación Crediticia con la Empresa/i).closest('div');
    expect(within(empresaCard).getByText(/No se encontraron créditos registrados con la empresa para este cliente\./i)).toBeInTheDocument();
    expect(within(empresaCard).queryByText('#1092')).not.toBeInTheDocument();
  });

  it('aplica LegajoModal readOnly cuando Analista Externo edita CARGANDO ajeno y cuando edita FIRMADO', async () => {
    const user = userEvent.setup();
    useAuthStore.setState({ user: { id: 11, rol: 'Analista Externo', es_externo: true }, token: 't' });
    setupEditMocks({
      creditRow: makeCreditRow({ Estado: 'CARGANDO', 'Creado Por Usuario ID': 99 }),
    });

    const { unmount } = render(
      <MemoryRouter initialEntries={['/alta-credito?editId=1092']}>
        <CreditOriginationPage />
      </MemoryRouter>
    );

    await screen.findByText(/Paso 2: Actualización Obligatoria/i);
    await user.click(screen.getByRole('button', { name: /Actualizar Datos y Continuar/i }));
    await user.click(await screen.findByRole('button', { name: /Guardar Perfil y Continuar/i }));
    await screen.findByText(/Paso 4: Condiciones del Crédito/i);
    await user.click(screen.getByRole('button', { name: /Simular Crédito/i }));
    await screen.findByText(/Paso 5: Simulación y Transferencias/i);
    await user.click(screen.getByRole('button', { name: /Guardar Cambios en Solicitud/i }));

    await screen.findByText(/Solicitud #1092 — Juan Perez/i);
    await user.click(screen.getByRole('button', { name: /Cargar Documentos del Legajo/i }));
    expect(await screen.findByText(/Modo solo lectura: no es posible subir ni eliminar archivos/i)).toBeInTheDocument();

    unmount();

    setupEditMocks({
      creditRow: makeCreditRow({ Estado: 'FIRMADO', 'Creado Por Usuario ID': 11 }),
    });

    render(
      <MemoryRouter initialEntries={['/alta-credito?editId=1092']}>
        <CreditOriginationPage />
      </MemoryRouter>
    );

    await screen.findByText(/Paso 2: Actualización Obligatoria/i);
    await user.click(screen.getByRole('button', { name: /Actualizar Datos y Continuar/i }));
    await user.click(await screen.findByRole('button', { name: /Guardar Perfil y Continuar/i }));
    await screen.findByText(/Paso 4: Condiciones del Crédito/i);
    await user.click(screen.getByRole('button', { name: /Simular Crédito/i }));
    await screen.findByText(/Paso 5: Simulación y Transferencias/i);
    await user.click(screen.getByRole('button', { name: /Guardar Cambios en Solicitud/i }));

    await screen.findByText(/Solicitud #1092 — Juan Perez/i);
    await user.click(screen.getByRole('button', { name: /Cargar Documentos del Legajo/i }));
    expect(await screen.findByText(/Modo solo lectura: no es posible subir ni eliminar archivos/i)).toBeInTheDocument();
  });

  it('permite a rol interno Oficial de Crédito editar desde Paso 2 y redirige a /creditos al guardar', async () => {
    const user = userEvent.setup();
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {});
    useAuthStore.setState({ user: { id: 2, rol: 'Oficial de Crédito', es_externo: false }, token: 't' });
    setupEditMocks({
      creditRow: makeCreditRow({ Estado: 'FIRMADO', 'Creado Por Usuario ID': 50 }),
    });

    render(
      <MemoryRouter initialEntries={['/alta-credito?editId=1092']}>
        <Routes>
          <Route path="/alta-credito" element={<CreditOriginationPage />} />
          <Route path="/creditos" element={<div>Listado Créditos Destino</div>} />
        </Routes>
      </MemoryRouter>
    );

    await screen.findByText(/Paso 2: Actualización Obligatoria/i);
    expect(screen.queryByText(/Paso 1: Buscar Cliente/i)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Actualizar Datos y Continuar/i }));
    await user.click(await screen.findByRole('button', { name: /Guardar Perfil y Continuar/i }));
    await screen.findByText(/Paso 4: Condiciones del Crédito/i);
    await user.click(screen.getByRole('button', { name: /Simular Crédito/i }));
    await screen.findByText(/Paso 5: Simulación y Transferencias/i);
    await user.click(screen.getByRole('button', { name: /Guardar Cambios en Solicitud/i }));

    expect(await screen.findByText('Listado Créditos Destino')).toBeInTheDocument();
    expect(alertSpy).toHaveBeenCalledWith('Solicitud #1092 actualizada con éxito.');
    alertSpy.mockRestore();
  });

  it('recupera socio_id, tasa_id y capital_neto ajustado cuando socios/tasas cargan asincrónicamente tras loadForEdit (location.state.editCredito) y preserva tasa por cap_neto_max con exclude_credito_id', async () => {
    const user = userEvent.setup();
    useAuthStore.setState({ user: { id: 12, rol: 'Gerente Externo', es_externo: true }, token: 't' });
    useAppStore.setState({
      nacionalidades: [{ id: 1, nombre: 'Argentina' }],
      provincias: [{ id: 1, nombre: 'Buenos Aires' }],
      empleadores: [],
      socios: [],
      tasasYComisiones: [],
    });

    setupEditMocks({ creditRow: makeCreditRow({ Estado: 'OBSERVADO', 'Creado Por Usuario ID': 50 }) });
    const baseGetMock = axiosClient.get.getMockImplementation();
    axiosClient.get.mockImplementation((url, config) => {
      if (url.includes('/cuota_afectable')) {
        const hasExclude = url.includes('exclude_credito_id=1092');
        return Promise.resolve({
          data: {
            base: 400000,
            cupo: hasExclude ? 50000 : 15000,
            maximos: [
              { id: 10, plazo: 6, gracia: 2, tna_c_iva: 0.6, cap_neto_max: hasExclude ? 120000 : 50000 },
            ],
          },
        });
      }
      return baseGetMock(url, config);
    });

    render(
      <MemoryRouter initialEntries={[{ pathname: '/alta-credito', state: { editCredito: { ID: 1092 } } }]}>
        <Routes>
          <Route path="/alta-credito" element={<CreditOriginationPage />} />
        </Routes>
      </MemoryRouter>
    );

    await screen.findByText(/Paso 2: Actualización Obligatoria: Juan Perez/i);
    expect(screen.queryByText(/Paso 1: Buscar Cliente/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Volver a la búsqueda/i })).not.toBeInTheDocument();

    act(() => {
      useAppStore.setState({
        empleadores: [{ id: 10, razon_social: 'Empleador AMUF', socio_comercial_id: 2 }],
        socios: [socioAsignado],
        tasasYComisiones: [baseTasa],
      });
    });

    await user.click(screen.getByRole('button', { name: /Actualizar Datos y Continuar/i }));
    await user.click(await screen.findByRole('button', { name: /Guardar Perfil y Continuar/i }));

    await screen.findByText(/Paso 4: Condiciones del Crédito/i);

    await waitFor(() => {
      expect(axiosClient.get).toHaveBeenCalledWith(
        '/api/v1/clientes/20301111111/cuota_afectable?socio_id=2&exclude_credito_id=1092'
      );
    });

    const step4Selects = screen.getAllByRole('combobox');
    expect(step4Selects[0]).toHaveValue('2');
    expect(step4Selects[1]).toHaveValue('10');

    const empresaCard = screen.getByText(/Situación Crediticia con la Empresa/i).closest('div');
    expect(within(empresaCard).queryByText('#1092')).not.toBeInTheDocument();
    expect(within(empresaCard).getByText('#1058')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Simular Crédito/i }));
    await screen.findByText(/Paso 5: Simulación y Transferencias/i);
    await user.click(screen.getByRole('button', { name: /Guardar Cambios en Solicitud/i }));

    await waitFor(() => {
      expect(axiosClient.put).toHaveBeenCalledWith(
        '/api/v1/creditos/1092/solicitud',
        expect.objectContaining({
          capital: 100000,
          socio_originador_id: 2,
          comision_id: 10,
        })
      );
    });
  });
});

describe('CreditOriginationPage registrar solicitud rechazada', () => {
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
    window.alert = vi.fn();
    useAuthStore.setState({
      user: {
        id: 1,
        nombre_completo: 'Oficial Interno',
        rol: { nombre: 'Oficial de Crédito' },
        es_externo: false,
      },
    });
    useAppStore.setState({
      empleadores: [{ id: 10, razon_social: 'Empleador AMUF', socio_comercial_id: 2 }],
      socios: [socioAsignado],
      tasasYComisiones: [],
    });
  });

  it('permite registrar una solicitud RECHAZADA con motivo obligatorio desde Paso 2 sin simular cuotas y vuelve al Paso 1', async () => {
    const user = userEvent.setup();

    axiosClient.get.mockImplementation((url) => {
      if (url === '/api/v1/clientes/20301111111') {
        return Promise.resolve({ data: baseCliente });
      }
      return Promise.resolve({ data: {} });
    });

    axiosClient.post.mockImplementation((url) => {
      if (url === '/api/v1/creditos/originacion/rechazo') {
        return Promise.resolve({
          data: { status: 'success', credito_id: 777, estado: 'RECHAZADO' },
        });
      }
      return Promise.resolve({ data: {} });
    });

    renderPage();

    // Paso 1: Buscar cliente existente
    await user.type(screen.getByPlaceholderText('Ingrese DNI o CUIL'), '20301111111');
    await user.click(screen.getByRole('button', { name: /Buscar/i }));

    // Paso 2: Abrir modal de rechazo directo
    const openBtn = await screen.findByRole('button', { name: /Registrar Solicitud Rechazada/i });
    await user.click(openBtn);

    const dialog = await screen.findByRole('dialog');

    // Validación de motivo obligatorio
    await user.click(within(dialog).getByRole('button', { name: 'Confirmar Rechazo' }));
    expect(
      await within(dialog).findByText(/Debe ingresar un motivo obligatorio para registrar el rechazo/i)
    ).toBeInTheDocument();
    expect(axiosClient.post).not.toHaveBeenCalled();

    // Ingresar motivo y confirmar rechazo
    await user.type(
      within(dialog).getByLabelText(/Motivo del Rechazo/i),
      'Situación 4 en BCRA'
    );
    await user.click(within(dialog).getByRole('button', { name: 'Confirmar Rechazo' }));

    await waitFor(() => {
      expect(axiosClient.post).toHaveBeenCalledWith(
        '/api/v1/creditos/originacion/rechazo',
        expect.objectContaining({
          cliente_cuil: '20301111111',
          motivo: 'Situación 4 en BCRA',
          socio_originador_id: 2,
          capital: 0,
        })
      );
    });

    expect(window.alert).toHaveBeenCalledWith(
      expect.stringContaining('Solicitud rechazada #777')
    );
    expect(await screen.findByText(/Paso 1: Buscar Cliente/i)).toBeInTheDocument();
  });
});
