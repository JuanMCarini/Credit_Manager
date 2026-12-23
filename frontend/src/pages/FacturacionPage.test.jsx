import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { vi } from 'vitest';
import Swal from 'sweetalert2';
import * as XLSX from 'xlsx';
import axiosClient from '../api/axiosClient';
import FacturacionPage from './FacturacionPage';
import { useAuthStore } from '../store/useAuthStore';
import { useFacturacionLoteStore } from '../store/useFacturacionLoteStore';

vi.mock('xlsx', () => ({
  utils: {
    json_to_sheet: vi.fn(() => ({})),
    book_new: vi.fn(() => ({})),
    book_append_sheet: vi.fn(),
  },
  writeFile: vi.fn(),
}));

vi.mock('sweetalert2', () => ({
  default: {
    fire: vi.fn(),
  },
}));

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

const makePendienteRow = (id) => ({
  id,
  fecha: '2026-12-18',
  cliente: `CLIENTE ${id}`,
  socio_originador: 'Socio Demo',
  vencimiento_cuota: '2026-12-18',
  proceso_nombre: 'Debito Directo',
  tipo_cobranza: 'COMUN',
  capital: 1000,
  interes: 200,
  iva: 42,
  importe_total: 1242,
});

describe('FacturacionPage Cargar todos, Swal confirmation & Cerrar refresh', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
    useFacturacionLoteStore.getState().resetAll();
    useAuthStore.setState({
      user: {
        id: 1,
        nombre_completo: 'Admin Principal',
        rol: { nombre: 'Administrador' },
        es_externo: false,
      },
      token: 'test-token',
    });
  });

  it('shows Cargar todos button when totalItems > cargados and loads all remaining pages on click', async () => {
    const page0Items = [1, 2, 3, 4, 5].map(makePendienteRow);
    const page1Items = [6, 7, 8].map(makePendienteRow);

    axiosClient.get.mockImplementation((url, config) => {
      if (url === '/api/v1/facturacion/ultima-fecha') {
        return Promise.resolve({ data: { ultima_fecha: '2026-12-10' } });
      }
      if (url === '/api/v1/system/arca/status') {
        return Promise.resolve({
          data: {
            environment: 'mock',
            punto_venta_default: 1,
            condicion_iva_emisor: 'RESPONSABLE_INSCRIPTO',
            arca_online: true,
          },
        });
      }
      if (url === '/api/v1/facturacion/pendientes') {
        const skip = config?.params?.skip ?? 0;
        if (skip === 0) {
          return Promise.resolve({ data: { total: 8, items: page0Items } });
        }
        return Promise.resolve({ data: { total: 8, items: page1Items } });
      }
      return Promise.resolve({ data: {} });
    });

    const user = userEvent.setup();
    renderFacturacionPage();

    await waitFor(() => {
      expect(screen.getByText(/Cobranzas Pendientes \(5\)/i)).toBeInTheDocument();
    });
    expect(screen.getByText(/^Mostrando 5 de 8$/i)).toBeInTheDocument();

    const loadAllBtn = screen.getByRole('button', { name: /Cargar todos/i });
    expect(loadAllBtn).toBeEnabled();

    await user.click(loadAllBtn);

    await waitFor(() => {
      expect(screen.getByText(/Cobranzas Pendientes \(8\)/i)).toBeInTheDocument();
    });
    expect(
      screen.queryByRole('button', { name: /Cargar todos/i })
    ).not.toBeInTheDocument();
  });

  it.each([
    {
      env: 'mock',
      expectedTitleMatch: /MODO MOCK/i,
      expectedConfirmBtn: /Sí, iniciar facturación \(Mock\)/i,
      expectedConfirmarReal: false,
    },
    {
      env: 'homologacion',
      expectedTitleMatch: /HOMOLOGACIÓN/i,
      expectedConfirmBtn: /Sí, emitir facturas reales en ARCA/i,
      expectedConfirmarReal: true,
    },
    {
      env: 'produccion',
      expectedTitleMatch: /PRODUCCIÓN/i,
      expectedConfirmBtn: /Sí, emitir facturas reales en ARCA/i,
      expectedConfirmarReal: true,
    },
  ])(
    'shows Swal.fire confirmation (and unloaded warning) in $env, posts /procesar, and opens batch modal',
    async ({ env, expectedTitleMatch, expectedConfirmBtn, expectedConfirmarReal }) => {
      const items = [101, 102].map(makePendienteRow);

      axiosClient.get.mockImplementation((url) => {
        if (url === '/api/v1/facturacion/ultima-fecha') {
          return Promise.resolve({ data: { ultima_fecha: null } });
        }
        if (url === '/api/v1/system/arca/status') {
          return Promise.resolve({
            data: {
              environment: env,
              punto_venta_default: 3,
              condicion_iva_emisor: 'RESPONSABLE_INSCRIPTO',
              arca_online: true,
            },
          });
        }
        if (url === '/api/v1/facturacion/pendientes') {
          // 2 cargados de 12 totales -> debe advertir sobre los 10 sin cargar
          return Promise.resolve({ data: { total: 12, items } });
        }
        return Promise.resolve({ data: {} });
      });

      Swal.fire.mockResolvedValueOnce({ isConfirmed: true });
      axiosClient.post.mockResolvedValueOnce({
        data: {
          lote_id: 700,
          lote: {
            id: 700,
            estado: 'PENDIENTE',
            es_externo: false,
            environment: env,
            total_items: 2,
            procesadas: 0,
            emitidas_count: 0,
            fallidas_count: 0,
            porcentaje: 0,
            iniciado_por_usuario_id: 1,
            iniciado_por_nombre: 'Admin Principal',
            puede_cancelar: true,
          },
        },
      });

      const user = userEvent.setup();
      renderFacturacionPage();

      await waitFor(() => {
        expect(screen.getByText(/Cobranzas Pendientes \(2\)/i)).toBeInTheDocument();
      });

      const processBtn = screen.getByRole('button', { name: /Procesar Facturación/i });
      expect(processBtn).toBeEnabled();
      await user.click(processBtn);

      await waitFor(() => {
        expect(Swal.fire).toHaveBeenCalledTimes(1);
      });
      const swalArg = Swal.fire.mock.calls[0][0];
      expect(swalArg.title).toMatch(expectedTitleMatch);
      expect(swalArg.confirmButtonText).toMatch(expectedConfirmBtn);
      expect(swalArg.icon).toBe('warning');
      expect(swalArg.html).toMatch(/cobranzas pendientes que no fueron cargadas/i);
      expect(swalArg.html).toMatch(/Cargar todos/i);

      await waitFor(() => {
        expect(axiosClient.post).toHaveBeenCalledWith(
          '/api/v1/facturacion/procesar',
          expect.objectContaining({
            cobranza_ids: [101, 102],
            punto_venta: 3,
            tipo_comprobante: 6,
            confirmar_real: expectedConfirmarReal,
          })
        );
      });

      const loteState = useFacturacionLoteStore.getState();
      expect(loteState.isLocked).toBe(true);
      expect(loteState.activo).toBe(true);
      expect(loteState.lote?.id).toBe(700);
    }
  );

  it('refreshes pendientes and ultima-fecha when summary Cerrar triggers dismissSummary()', async () => {
    let pendientesCalls = 0;
    let ultimaFechaCalls = 0;

    axiosClient.get.mockImplementation((url) => {
      if (url === '/api/v1/facturacion/ultima-fecha') {
        ultimaFechaCalls += 1;
        return Promise.resolve({
          data: {
            ultima_fecha: ultimaFechaCalls === 1 ? '2026-12-10' : '2026-12-20',
          },
        });
      }
      if (url === '/api/v1/system/arca/status') {
        return Promise.resolve({
          data: {
            environment: 'mock',
            punto_venta_default: 1,
            condicion_iva_emisor: 'RESPONSABLE_INSCRIPTO',
            arca_online: true,
          },
        });
      }
      if (url === '/api/v1/facturacion/pendientes') {
        pendientesCalls += 1;
        if (pendientesCalls === 1) {
          return Promise.resolve({ data: { total: 1, items: [makePendienteRow(501)] } });
        }
        return Promise.resolve({ data: { total: 0, items: [] } });
      }
      return Promise.resolve({ data: {} });
    });

    renderFacturacionPage();

    await waitFor(() => {
      expect(screen.getByText(/Cobranzas Pendientes \(1\)/i)).toBeInTheDocument();
    });
    expect(pendientesCalls).toBe(1);
    expect(ultimaFechaCalls).toBe(1);

    // Simular cierre del modal de resumen (click en Cerrar -> dismissSummary)
    act(() => {
      useFacturacionLoteStore.setState({
        summaryLote: { id: 800, estado: 'COMPLETADO' },
      });
      useFacturacionLoteStore.getState().dismissSummary();
    });

    await waitFor(() => {
      expect(screen.getByText(/Cobranzas Pendientes \(0\)/i)).toBeInTheDocument();
    });
    expect(pendientesCalls).toBeGreaterThanOrEqual(2);
    expect(ultimaFechaCalls).toBe(2);
  });
});

describe('FacturacionPage Lotes y Anulaciones tab (M3)', () => {
  const sampleLotes = [
    {
      id: 42,
      tipo_lote: 'EMISION',
      motivo: null,
      origen_label: null,
      estado: 'COMPLETADO',
      environment: 'mock',
      punto_venta: 1,
      tipo_comprobante: 6,
      fecha_emision: '2026-12-20',
      iniciado_por_nombre: 'Admin Principal',
      emitidas_count: 10,
      fallidas_count: 0,
      canceladas_pendientes_count: 0,
      lote_abortado: false,
    },
    {
      id: 43,
      tipo_lote: 'EMISION',
      motivo: null,
      origen_label: null,
      estado: 'CANCELADO',
      environment: 'mock',
      punto_venta: 2,
      tipo_comprobante: 11,
      fecha_emision: '2026-12-21',
      iniciado_por_nombre: 'Admin Principal',
      emitidas_count: 4,
      fallidas_count: 1,
      canceladas_pendientes_count: 5,
      lote_abortado: false,
    },
    {
      id: 44,
      tipo_lote: 'EMISION',
      motivo: null,
      origen_label: null,
      estado: 'ABORTADO_ARCA',
      environment: 'mock',
      punto_venta: 1,
      tipo_comprobante: 6,
      fecha_emision: '2026-12-21',
      iniciado_por_nombre: 'Finanzas User',
      emitidas_count: 2,
      fallidas_count: 3,
      canceladas_pendientes_count: 5,
      lote_abortado: true,
      motivo_aborto: '3 errores consecutivos de ARCA',
    },
    {
      id: 45,
      tipo_lote: 'ANULACION_NC',
      motivo: 'Corrección de importe',
      lote_origen_id: 42,
      origen_label: 'Lote #42',
      estado: 'COMPLETADO_CON_ERRORES',
      environment: 'mock',
      punto_venta: 0,
      tipo_comprobante: 0,
      fecha_emision: '2026-12-22',
      iniciado_por_nombre: 'Admin Principal',
      emitidas_count: 8,
      fallidas_count: 2,
      canceladas_pendientes_count: 0,
      lote_abortado: false,
    },
  ];

  const sampleProcesos = [
    { ID: 15, Tipo: 'MASIVO_CSV', Estado: 'COMPLETADO', Descripción: 'Cobranza Diciembre', 'Fecha Ejecución': '2026-12-18' },
    { ID: 16, Tipo: 'INDIVIDUAL', Estado: 'REVERTIDO', Descripción: 'Revertido', 'Fecha Ejecución': '2026-12-19' },
    { ID: 17, Tipo: 'LIQUIDACIONES_MASIVAS', Estado: 'COMPLETADO', Descripción: 'Liq', 'Fecha Ejecución': '2026-12-19' },
  ];

  const setupBaseMocks = ({ lotes = sampleLotes, procesos = sampleProcesos, env = 'mock' } = {}) => {
    axiosClient.get.mockImplementation((url) => {
      if (url === '/api/v1/facturacion/ultima-fecha') {
        return Promise.resolve({ data: { ultima_fecha: '2026-12-18' } });
      }
      if (url === '/api/v1/system/arca/status') {
        return Promise.resolve({
          data: {
            environment: env,
            punto_venta_default: 1,
            condicion_iva_emisor: 'RESPONSABLE_INSCRIPTO',
            arca_online: true,
          },
        });
      }
      if (url === '/api/v1/facturacion/pendientes') {
        return Promise.resolve({ data: { total: 0, items: [] } });
      }
      if (url === '/api/v1/facturacion/lotes') {
        return Promise.resolve({ data: { items: lotes, total: lotes.length } });
      }
      if (url === '/api/v1/procesos') {
        return Promise.resolve({ data: procesos });
      }
      if (url === '/api/v1/facturacion/lotes/45') {
        return Promise.resolve({
          data: {
            ...sampleLotes[3],
            motivo_aborto: null,
            errores: [
              {
                comprobante_original: '0001-00000009',
                cobranza_id: 901,
                error: 'Timeout ARCA',
              },
            ],
          },
        });
      }
      return Promise.resolve({ data: {} });
    });
  };

  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
    useFacturacionLoteStore.getState().resetAll();
    useAuthStore.setState({
      user: {
        id: 1,
        nombre_completo: 'Admin Principal',
        rol: { nombre: 'Administrador' },
        es_externo: false,
      },
      token: 'test-token',
    });
  });

  it('renders batch history with heterogeneous 0/0 as Múltiples · NC, eligible processes, and Ver errores modal + Excel/CSV export', async () => {
    setupBaseMocks();
    const user = userEvent.setup();
    renderFacturacionPage();

    await user.click(await screen.findByRole('button', { name: /Lotes y Anulaciones/i }));

    // Processes dropdown excludes REVERTIDO and LIQUIDACIONES_MASIVAS
    const procSelect = await screen.findByLabelText(/Proceso de Cobranza/i);
    expect(within(procSelect).getByText(/Lote #15 - MASIVO_CSV/i)).toBeInTheDocument();
    expect(within(procSelect).queryByText(/Lote #16/i)).not.toBeInTheDocument();
    expect(within(procSelect).queryByText(/Lote #17/i)).not.toBeInTheDocument();

    // Table renders EMISION + ANULACION_NC rows
    expect(await screen.findByText(/Múltiples · NC/i)).toBeInTheDocument();
    expect(screen.getByText(/Corrección de importe/i)).toBeInTheDocument();

    // EMISION rows (including CANCELADO and ABORTADO_ARCA) have "Anular con NC"; ANULACION_NC row does not
    const row42 = screen.getByText('#42').closest('tr');
    const row43 = screen.getByText('#43').closest('tr');
    const row44 = screen.getByText('#44').closest('tr');
    const row45 = screen.getByText('#45').closest('tr');
    expect(within(row42).getByRole('button', { name: /Anular con NC/i })).toBeInTheDocument();
    expect(within(row43).getByRole('button', { name: /Anular con NC/i })).toBeInTheDocument();
    expect(within(row44).getByRole('button', { name: /Anular con NC/i })).toBeInTheDocument();
    expect(within(row45).queryByRole('button', { name: /Anular con NC/i })).not.toBeInTheDocument();

    // Open Ver errores on row #45
    const createObjectUrlSpy = vi
      .spyOn(window.URL, 'createObjectURL')
      .mockReturnValue('blob:lote-err');
    const revokeObjectUrlSpy = vi
      .spyOn(window.URL, 'revokeObjectURL')
      .mockImplementation(() => {});
    const origCreateEl = document.createElement.bind(document);
    const createElSpy = vi.spyOn(document, 'createElement').mockImplementation((tag) => {
      const el = origCreateEl(tag);
      if (tag === 'a') vi.spyOn(el, 'click').mockImplementation(() => {});
      return el;
    });

    await user.click(within(row45).getByRole('button', { name: /Ver errores/i }));

    const errDialog = await screen.findByRole('dialog');
    expect(errDialog).toHaveTextContent(/Errores del Lote #45/i);
    expect(errDialog).toHaveTextContent(/Comprobante 0001-00000009 \(Cobranza #901\): Timeout ARCA/i);

    await user.click(within(errDialog).getByRole('button', { name: /Exportar Errores \(Excel\)/i }));
    expect(XLSX.writeFile).toHaveBeenCalledWith(expect.anything(), 'errores_anulacion_lote_45.xlsx');

    await user.click(within(errDialog).getByRole('button', { name: /Exportar Errores \(CSV\)/i }));
    expect(createObjectUrlSpy).toHaveBeenCalled();

    await user.click(within(errDialog).getByRole('button', { name: /^Cerrar$/i }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    createElSpy.mockRestore();
    createObjectUrlSpy.mockRestore();
    revokeObjectUrlSpy.mockRestore();
  });

  it('validates reactive fecha_emision range and environment mismatch, then starts ANULACION_NC batch on confirm', async () => {
    setupBaseMocks({ env: 'produccion' });
    axiosClient.post.mockImplementation((url) => {
      if (url === '/api/v1/facturacion/anular-masivo/preview') {
        return Promise.resolve({
          data: {
            cantidad_facturas: 10,
            importe_total: 12420.0,
            cobranzas_a_reabrir: 10,
            omitted_sin_factura: 1,
            omitted_ya_anuladas: 2,
            environment: 'produccion',
            permite_confirmar_real: true,
            fecha_emision_evaluada: '2026-12-23',
            fecha_emision_sugerida: '2026-12-23',
            fecha_minima_valida: '2026-12-20',
            fecha_maxima_valida: '2026-12-23',
            entorno_valido: true,
            entorno_error: null,
            fecha_valida: true,
            fecha_error: null,
            desglose_por_tipo: [
              {
                punto_venta: 1,
                tipo_comprobante_origen: 6,
                tipo_nc: 8,
                nombre_nc: 'Nota de Crédito B',
                cantidad: 10,
                importe_total: 12420.0,
              },
            ],
          },
        });
      }
      if (url === '/api/v1/facturacion/anular-masivo') {
        return Promise.resolve({
          data: {
            lote_id: 901,
            lote: {
              id: 901,
              tipo_lote: 'ANULACION_NC',
              motivo: 'Error en PV',
              estado: 'PENDIENTE',
              environment: 'produccion',
              total_items: 10,
              procesadas: 0,
              emitidas_count: 0,
              fallidas_count: 0,
              porcentaje: 0,
              puede_cancelar: true,
            },
          },
        });
      }
      return Promise.resolve({ data: {} });
    });

    const user = userEvent.setup();
    renderFacturacionPage();

    await user.click(await screen.findByRole('button', { name: /Lotes y Anulaciones/i }));
    const row42 = (await screen.findByText('#42')).closest('tr');
    await user.click(within(row42).getByRole('button', { name: /Anular con NC/i }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByTestId('preview-cantidad-facturas')).toHaveTextContent('10');
    expect(within(dialog).getByTestId('preview-cobranzas-reabrir')).toHaveTextContent('10');
    expect(within(dialog).getByTestId('preview-env-badge')).toHaveTextContent(/Producción/i);
    expect(dialog).toHaveTextContent(/facturada = False/i);
    expect(dialog).toHaveTextContent(/1 sin factura emitida/i);
    expect(dialog).toHaveTextContent(/2 ya anuladas al 100%/i);

    const submitBtn = within(dialog).getByRole('button', {
      name: /Confirmar y Emitir Notas de Crédito/i,
    });
    expect(submitBtn).toBeEnabled();

    // Reactive client-side validation for out-of-range fecha_emision
    const dateInput = within(dialog).getByLabelText(/Fecha de Emisión NC/i);
    fireEvent.change(dateInput, { target: { value: '2026-12-15' } });
    expect(within(dialog).getByRole('alert')).toHaveTextContent(/2026-12-20/);
    expect(submitBtn).toBeDisabled();

    // Restore valid date, enter motivo, and submit
    fireEvent.change(dateInput, { target: { value: '2026-12-22' } });
    expect(submitBtn).toBeEnabled();

    await user.type(within(dialog).getByLabelText(/Motivo de anulación/i), 'Error en PV');
    await user.click(submitBtn);

    await waitFor(() => {
      expect(axiosClient.post).toHaveBeenCalledWith(
        '/api/v1/facturacion/anular-masivo',
        {
          lote_origen_id: 42,
          fecha_emision: '2026-12-22',
          motivo: 'Error en PV',
          confirmar_real: true,
        }
      );
    });

    const storeState = useFacturacionLoteStore.getState();
    expect(storeState.isLocked).toBe(true);
    expect(storeState.lote?.id).toBe(901);
    expect(storeState.lote?.tipo_lote).toBe('ANULACION_NC');
  });

  it('blocks submission on environment mismatch and enforces role permissions + invalidates facturacion-lotes on close', async () => {
    setupBaseMocks();
    axiosClient.post.mockResolvedValueOnce({
      data: {
        cantidad_facturas: 3,
        importe_total: 3000,
        cobranzas_a_reabrir: 3,
        omitted_sin_factura: 0,
        omitted_ya_anuladas: 0,
        environment: 'produccion',
        fecha_emision_evaluada: '2026-12-23',
        fecha_emision_sugerida: '2026-12-23',
        fecha_minima_valida: '2026-12-13',
        fecha_maxima_valida: '2026-12-23',
        entorno_valido: false,
        entorno_error: 'No se puede mezclar entornos: comprobantes MOCK en entorno produccion.',
        fecha_valida: true,
        desglose_por_tipo: [],
      },
    });

    const user = userEvent.setup();
    renderFacturacionPage();

    await user.click(await screen.findByRole('button', { name: /Lotes y Anulaciones/i }));
    const procSelect = await screen.findByLabelText(/Proceso de Cobranza/i);
    await user.selectOptions(procSelect, '15');
    await user.click(screen.getByRole('button', { name: /Anular Proceso con NC/i }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('alert')).toHaveTextContent(/No se puede mezclar entornos/i);
    expect(
      within(dialog).getByRole('button', { name: /Confirmar y Emitir Notas de Crédito/i })
    ).toBeDisabled();
    await user.click(within(dialog).getByRole('button', { name: /^Cancelar$/i }));

    // Cache invalidation of ['facturacion-lotes'] on dismissSummary()
    const lotesCallsBefore = axiosClient.get.mock.calls.filter(
      ([u]) => u === '/api/v1/facturacion/lotes'
    ).length;
    act(() => {
      useFacturacionLoteStore.setState({ summaryLote: { id: 901, estado: 'COMPLETADO' } });
      useFacturacionLoteStore.getState().dismissSummary();
    });
    await waitFor(() => {
      const lotesCallsAfter = axiosClient.get.mock.calls.filter(
        ([u]) => u === '/api/v1/facturacion/lotes'
      ).length;
      expect(lotesCallsAfter).toBeGreaterThan(lotesCallsBefore);
    });

    // Non-privileged role (Auditor) cannot trigger Anular Proceso con NC or Anular con NC
    act(() => {
      useAuthStore.setState({
        user: {
          id: 7,
          nombre_completo: 'Auditor Solo Lectura',
          rol: { nombre: 'Auditor' },
          es_externo: false,
        },
        token: 'aud-token',
      });
    });
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /Anular Proceso con NC/i })).not.toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: /Anular con NC/i })).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(/solo para Administrador, Gerente o Responsable de Finanzas/i);
  });
});
