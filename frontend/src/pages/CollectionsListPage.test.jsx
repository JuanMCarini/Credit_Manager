import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { vi } from 'vitest';
import axiosClient, { downloadFile } from '../api/axiosClient';
import { useAuthStore } from '../store/useAuthStore';
import CollectionsListPage from './CollectionsListPage';

vi.mock('../api/axiosClient', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  },
  downloadFile: vi.fn(),
}));

const sampleProcesos = [
  {
    ID: 10,
    Tipo: 'MASIVO_CSV',
    Estado: 'COMPLETADO',
    Descripción: 'lote_junio.xlsx',
    'Fecha de Cobro': '2026-06-28',
    'Fecha Ejecución': '2026-06-28 10:00:00',
    Capital: 1000,
    Interes: 200,
    IVA: 42,
    Total: 1242,
    'Tiene Snapshot': false,
  },
  {
    ID: 11,
    Tipo: 'INDIVIDUAL',
    Estado: 'REVERTIDO',
    Descripción: 'cobranza_erronea',
    'Fecha de Cobro': '2026-06-27',
    'Fecha Ejecución': '2026-06-27 09:00:00',
    Capital: 500,
    Interes: 100,
    IVA: 21,
    Total: 621,
    'Motivo Reversión': 'Planilla duplicada',
    'Usuario Reversión': 'Operador Cobranzas',
    'Fecha Reversión': '2026-06-27T15:30:00Z',
    'Tiene Snapshot': true,
  },
  {
    ID: 12,
    Tipo: 'MASIVO_CSV',
    Estado: 'FALLIDO',
    Descripción: 'archivo_invalido.xlsx',
    'Fecha de Cobro': '-',
    'Fecha Ejecución': '2026-06-26 11:00:00',
    Capital: 0,
    Interes: 0,
    IVA: 0,
    Total: 0,
    'Tiene Snapshot': false,
  },
  {
    ID: 13,
    Tipo: 'MASIVO_CSV',
    Estado: 'PENDIENTE',
    Descripción: 'lote_vacio.xlsx',
    'Fecha de Cobro': '-',
    'Fecha Ejecución': '2026-06-25 08:00:00',
    Capital: 0,
    Interes: 0,
    IVA: 0,
    Total: 0,
    'Tiene Snapshot': false,
  },
  {
    ID: 14,
    Tipo: 'LIQUIDACIONES_MASIVAS',
    Estado: 'PENDIENTE',
    Descripción: 'Liquidación excluida',
    'Fecha de Cobro': '-',
    'Fecha Ejecución': '2026-06-25 09:00:00',
    Capital: 100,
    Interes: 10,
    IVA: 2.1,
    Total: 112.1,
    'Tiene Snapshot': false,
  },
];

const emptyCobranzasPage = {
  items: [],
  total: 0,
  available_tipos: [],
  available_vto_dates: [],
  available_pago_dates: [],
  available_credito_ids: [],
  available_proceso_ids: [],
  global_totals: { capital: 0, interes: 0, iva: 0, total: 0 },
};

function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  });
}

function renderPage(queryClient = createQueryClient()) {
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <CollectionsListPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('CollectionsListPage Procesos de Ingesta & Reversión UI', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    downloadFile.mockResolvedValue();
    axiosClient.put.mockResolvedValue({ data: { status: 'success', message: 'Proceso actualizado' } });
    axiosClient.delete.mockResolvedValue({ data: { status: 'success' } });
    axiosClient.get.mockImplementation((url) => {
      if (url === '/api/v1/cobranzas') {
        return Promise.resolve({ data: emptyCobranzasPage });
      }
      if (url === '/api/v1/procesos') {
        return Promise.resolve({ data: sampleProcesos });
      }
      return Promise.resolve({ data: {} });
    });
  });

  it.each(['Operador de Cobranzas', 'Administrador', 'Gerente'])(
    'renders Revertir Proceso only on COMPLETADO, hides delete on COMPLETADO/REVERTIDO, and uses read-only Estado in Edit modal for %s',
    async (rol) => {
      const user = userEvent.setup();
      useAuthStore.setState({ user: { id: 1, rol, nombre: 'Tester' }, token: 'tok' });

      renderPage();
      await user.click(screen.getByRole('button', { name: /Procesos de Ingesta/i }));

      const compRow = (await screen.findByText('lote_junio.xlsx')).closest('tr');
      const revRow = screen.getByText('cobranza_erronea').closest('tr');
      const fallRow = screen.getByText('archivo_invalido.xlsx').closest('tr');
      const pendRow = screen.getByText('lote_vacio.xlsx').closest('tr');

      // LIQUIDACIONES_* excluded from Procesos de Ingesta tab
      expect(screen.queryByText('Liquidación excluida')).not.toBeInTheDocument();

      // Revertir Proceso button ONLY on COMPLETADO
      expect(within(compRow).getByRole('button', { name: /Revertir Proceso/i })).toBeInTheDocument();
      expect(within(revRow).queryByRole('button', { name: /Revertir Proceso/i })).not.toBeInTheDocument();
      expect(within(fallRow).queryByRole('button', { name: /Revertir Proceso/i })).not.toBeInTheDocument();
      expect(within(pendRow).queryByRole('button', { name: /Revertir Proceso/i })).not.toBeInTheDocument();

      // Delete (🗑️) hidden on COMPLETADO & REVERTIDO, visible on FALLIDO & empty PENDIENTE
      expect(within(compRow).queryByTitle('Eliminar Proceso')).not.toBeInTheDocument();
      expect(within(revRow).queryByTitle('Eliminar Proceso')).not.toBeInTheDocument();
      expect(within(fallRow).getByTitle('Eliminar Proceso')).toBeInTheDocument();
      expect(within(pendRow).getByTitle('Eliminar Proceso')).toBeInTheDocument();

      // Edit modal has read-only Estado (no <select>) and submits only descripcion
      await user.click(within(compRow).getByTitle('Editar Descripción'));
      const editHeading = await screen.findByText(/Editar Proceso #10/i);
      const editModal = editHeading.closest('.glass-panel');

      expect(within(editModal).queryByRole('combobox')).not.toBeInTheDocument();
      expect(within(editModal).getByText('COMPLETADO')).toBeInTheDocument();

      const descInput = within(editModal).getByLabelText(/Descripción \/ Observaciones/i);
      await user.clear(descInput);
      await user.type(descInput, 'Descripción editada');
      await user.click(within(editModal).getByRole('button', { name: /Guardar Cambios/i }));

      await waitFor(() => {
        expect(axiosClient.put).toHaveBeenCalledWith('/api/v1/procesos/10', {
          descripcion: 'Descripción editada',
        });
      });
    }
  );

  it.each(['Oficial de Crédito', 'Auditor / Solo Lectura'])(
    'hides write actions (Revertir Proceso, Editar, Eliminar) for read-only role %s',
    async (rol) => {
      const user = userEvent.setup();
      useAuthStore.setState({ user: { id: 2, rol, nombre: 'Reader' }, token: 'tok' });

      renderPage();
      await user.click(screen.getByRole('button', { name: /Procesos de Ingesta/i }));

      const compRow = (await screen.findByText('lote_junio.xlsx')).closest('tr');
      const revRow = screen.getByText('cobranza_erronea').closest('tr');
      const fallRow = screen.getByText('archivo_invalido.xlsx').closest('tr');

      expect(within(compRow).queryByRole('button', { name: /Revertir Proceso/i })).not.toBeInTheDocument();
      expect(within(compRow).queryByTitle('Editar Descripción')).not.toBeInTheDocument();
      expect(within(fallRow).queryByTitle('Eliminar Proceso')).not.toBeInTheDocument();

      // Read-only snapshot/export actions remain available
      expect(within(revRow).getByTitle('Ver Snapshot / Detalle')).toBeInTheDocument();
      expect(within(revRow).getByTitle('Exportar Snapshot (.xlsx)')).toBeInTheDocument();
    }
  );

  it('blocks submission in ProcesoDetalleModal revert mode when puede_revertir is false', async () => {
    const user = userEvent.setup();
    useAuthStore.setState({ user: { id: 1, rol: 'Operador de Cobranzas' }, token: 'tok' });

    axiosClient.get.mockImplementation((url) => {
      if (url === '/api/v1/cobranzas') return Promise.resolve({ data: emptyCobranzasPage });
      if (url === '/api/v1/procesos') return Promise.resolve({ data: sampleProcesos });
      if (url === '/api/v1/procesos/10/detalle') {
        return Promise.resolve({
          data: {
            proceso_id: 10,
            tipo: 'MASIVO_CSV',
            estado: 'COMPLETADO',
            descripcion: 'lote_junio.xlsx',
            fecha_ejecucion: '2026-06-28T10:00:00',
            puede_revertir: false,
            motivos_bloqueo: ['Comprobante ARCA vigente sin Nota de Crédito total: 0001-00000501'],
            warnings: [],
            snapshot: {
              totales: {
                capital: 1000,
                interes: 200,
                iva: 42,
                total: 1242,
                cantidad_cobranzas: 1,
                cantidad_cuotas_afectadas: 1,
                cantidad_creditos_afectados: 1,
                cantidad_clientes_afectados: 1,
              },
              items: [],
            },
          },
        });
      }
      return Promise.resolve({ data: {} });
    });

    renderPage();
    await user.click(screen.getByRole('button', { name: /Procesos de Ingesta/i }));

    const compRow = (await screen.findByText('lote_junio.xlsx')).closest('tr');
    await user.click(within(compRow).getByRole('button', { name: /Revertir Proceso/i }));

    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText(/Reversión Bloqueada/i)).toBeInTheDocument();
    expect(within(dialog).getByText(/0001-00000501/i)).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/Motivo de Reversión/i)).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: /Confirmar Reversión/i })).toBeDisabled();
    expect(axiosClient.post).not.toHaveBeenCalled();
  });

  it('requires non-empty motivo, submits POST /revertir, and displays historical RECURSO warnings', async () => {
    const user = userEvent.setup();
    const queryClient = createQueryClient();
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');
    useAuthStore.setState({ user: { id: 1, rol: 'Operador de Cobranzas' }, token: 'tok' });

    const warningText =
      'Proceso RECURSO histórico sin vínculo (proceso_id) en anticipos_socios: el anticipo asociado no pudo revertirse automáticamente y debe verificarse manualmente.';

    axiosClient.get.mockImplementation((url) => {
      if (url === '/api/v1/cobranzas') return Promise.resolve({ data: emptyCobranzasPage });
      if (url === '/api/v1/procesos') return Promise.resolve({ data: sampleProcesos });
      if (url === '/api/v1/procesos/10/detalle') {
        return Promise.resolve({
          data: {
            proceso_id: 10,
            tipo: 'RECURSO',
            estado: 'COMPLETADO',
            descripcion: 'Fideicomiso Test',
            fecha_ejecucion: '2026-06-28T10:00:00',
            puede_revertir: true,
            motivos_bloqueo: [],
            warnings: [warningText],
            snapshot: {
              fecha_cobro_min: '2026-06-28',
              fecha_cobro_max: '2026-06-28',
              totales: {
                capital: 100,
                interes: 20,
                iva: 4.2,
                total: 124.2,
                cantidad_cobranzas: 1,
                cantidad_cuotas_afectadas: 1,
                cantidad_creditos_afectados: 1,
                cantidad_clientes_afectados: 1,
              },
              items: [
                {
                  cobranza_id: 50,
                  cuota_id: 5,
                  credito_id: 2,
                  id_externo: 'EXT-2',
                  cliente_cuil: '20999999999',
                  cliente_nombre: 'Perez, Juan',
                  nro_cuota: 1,
                  fecha_vencimiento: '2026-06-28',
                  fecha_cobro: '2026-06-28',
                  tipo_cobranza: 'RECURSO',
                  capital: 100,
                  interes: 20,
                  iva: 4.2,
                  total: 124.2,
                  es_penalty: false,
                },
              ],
            },
          },
        });
      }
      return Promise.resolve({ data: {} });
    });

    axiosClient.post.mockResolvedValueOnce({
      data: {
        status: 'success',
        message: 'Proceso #10 revertido exitosamente.',
        proceso_id: 10,
        estado: 'REVERTIDO',
        cobranzas_eliminadas: 1,
        penalties_eliminados: 0,
        facturas_desvinculadas: 0,
        anticipos_revertidos: 0,
        warnings: [warningText],
        snapshot: {
          totales: { capital: 100, interes: 20, iva: 4.2, total: 124.2, cantidad_cobranzas: 1 },
          items: [],
          warnings: [warningText],
          auditoria_reversion: {
            motivo: 'Error de imputación',
            usuario_id: 1,
            usuario_nombre: 'Operador',
            fecha_reversion: '2026-12-14T19:00:00Z',
          },
        },
      },
    });

    renderPage(queryClient);
    await user.click(screen.getByRole('button', { name: /Procesos de Ingesta/i }));

    const compRow = (await screen.findByText('lote_junio.xlsx')).closest('tr');
    await user.click(within(compRow).getByRole('button', { name: /Revertir Proceso/i }));

    const dialog = await screen.findByRole('dialog');
    const confirmBtn = await within(dialog).findByRole('button', { name: /Confirmar Reversión/i });
    const motivoInput = within(dialog).getByLabelText(/Motivo de Reversión/i);

    // Empty / whitespace motivo blocks submission
    expect(confirmBtn).toBeDisabled();
    await user.type(motivoInput, '   ');
    expect(confirmBtn).toBeDisabled();

    await user.clear(motivoInput);
    await user.type(motivoInput, 'Error de imputación');
    expect(confirmBtn).not.toBeDisabled();

    await user.click(confirmBtn);

    await waitFor(() => {
      expect(axiosClient.post).toHaveBeenCalledWith('/api/v1/procesos/10/revertir', {
        motivo: 'Error de imputación',
      });
    });

    // Explicit warning and success status remain visible
    expect(await within(dialog).findByText(/Proceso #10 revertido exitosamente\./i)).toBeInTheDocument();
    expect(within(dialog).getByText(new RegExp('Proceso RECURSO histórico sin vínculo', 'i'))).toBeInTheDocument();

    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['cobranzas'] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['procesos_list'] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['creditos'] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['clientes'] });
  });

  it('displays read-only audit metadata and items in snapshot mode for REVERTIDO and triggers .xlsx export', async () => {
    const user = userEvent.setup();
    useAuthStore.setState({ user: { id: 2, rol: 'Auditor / Solo Lectura' }, token: 'tok' });

    axiosClient.get.mockImplementation((url) => {
      if (url === '/api/v1/cobranzas') return Promise.resolve({ data: emptyCobranzasPage });
      if (url === '/api/v1/procesos') return Promise.resolve({ data: sampleProcesos });
      if (url === '/api/v1/procesos/11/detalle') {
        return Promise.resolve({
          data: {
            proceso_id: 11,
            tipo: 'INDIVIDUAL',
            estado: 'REVERTIDO',
            descripcion: 'cobranza_erronea',
            fecha_ejecucion: '2026-06-27T09:00:00',
            puede_revertir: false,
            motivos_bloqueo: ['El proceso ya se encuentra en estado REVERTIDO.'],
            warnings: [],
            snapshot: {
              fecha_cobro_min: '2026-06-27',
              fecha_cobro_max: '2026-06-27',
              totales: {
                capital: 500,
                interes: 100,
                iva: 21,
                total: 621,
                cantidad_cobranzas: 1,
                cantidad_cuotas_afectadas: 1,
                cantidad_creditos_afectados: 1,
                cantidad_clientes_afectados: 1,
              },
              items: [
                {
                  cobranza_id: 77,
                  cuota_id: 12,
                  credito_id: 9,
                  id_externo: 'EXT-9',
                  cliente_cuil: '20111222334',
                  cliente_nombre: 'Gomez, Ana',
                  nro_cuota: 2,
                  fecha_vencimiento: '2026-06-27',
                  fecha_cobro: '2026-06-27',
                  tipo_cobranza: 'COMUN',
                  capital: 500,
                  interes: 100,
                  iva: 21,
                  total: 621,
                  es_penalty: false,
                },
              ],
              auditoria_reversion: {
                motivo: 'Planilla duplicada',
                usuario_id: 1,
                usuario_nombre: 'Operador Cobranzas',
                fecha_reversion: '2026-06-27T15:30:00Z',
              },
            },
          },
        });
      }
      return Promise.resolve({ data: {} });
    });

    renderPage();
    await user.click(screen.getByRole('button', { name: /Procesos de Ingesta/i }));

    const revRow = (await screen.findByText('cobranza_erronea')).closest('tr');
    await user.click(within(revRow).getByTitle('Ver Snapshot / Detalle'));

    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText(/Snapshot \/ Detalle del Proceso #11/i)).toBeInTheDocument();
    expect(within(dialog).getByText('Auditoría de Reversión')).toBeInTheDocument();
    expect(within(dialog).getByText('Planilla duplicada')).toBeInTheDocument();
    expect(within(dialog).getByText('Operador Cobranzas')).toBeInTheDocument();
    expect(within(dialog).getByText('Gomez, Ana')).toBeInTheDocument();
    expect(within(dialog).queryByLabelText(/Motivo de Reversión/i)).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: /Confirmar Reversión/i })).not.toBeInTheDocument();

    // Export from modal
    await user.click(within(dialog).getByRole('button', { name: /Exportar Excel \(\.xlsx\)/i }));
    await waitFor(() => {
      expect(downloadFile).toHaveBeenCalledWith(
        '/api/v1/procesos/11/export',
        {},
        'proceso_11_snapshot.xlsx'
      );
    });
  });

  it('oculta el botón Eliminar Cobranza en la tabla principal de cobranzas para Socio / Directorio', async () => {
    useAuthStore.setState({
      user: {
        id: 77,
        nombre_completo: 'Socio Directorio',
        rol: { nombre: 'Socio / Directorio' },
        es_externo: false,
      },
      token: 'tok',
    });

    axiosClient.get.mockImplementation((url) => {
      if (url === '/api/v1/cobranzas') {
        return Promise.resolve({
          data: {
            items: [
              {
                ID: 901,
                'Proceso ID': 10,
                'Cliente CUIL': '20301112223',
                'Credito ID': 55,
                'Cuota Nro': 1,
                'Fecha Vencimiento': '2026-06-28',
                Tipo: 'COMUN',
                Capital: 1000,
                Interes: 200,
                IVA: 42,
                Total: 1242,
                'Fecha Emision': '2026-06-28',
              },
            ],
            total: 1,
            available_tipos: ['COMUN'],
            available_vto_dates: ['2026-06-28'],
            available_pago_dates: ['2026-06-28'],
            available_credito_ids: [55],
            available_proceso_ids: [10],
            global_totals: { capital: 1000, interes: 200, iva: 42, total: 1242 },
          },
        });
      }
      if (url === '/api/v1/procesos') {
        return Promise.resolve({ data: sampleProcesos });
      }
      return Promise.resolve({ data: {} });
    });

    renderPage();

    expect(await screen.findByText('20301112223')).toBeInTheDocument();
    expect(screen.queryByTitle('Eliminar Cobranza')).not.toBeInTheDocument();
  });
});
