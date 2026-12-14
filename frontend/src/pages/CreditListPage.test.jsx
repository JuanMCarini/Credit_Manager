import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { vi } from 'vitest';
import axiosClient from '../api/axiosClient';
import { useAuthStore } from '../store/useAuthStore';
import CreditListPage from './CreditListPage';
import LegajoModal from '../components/LegajoModal';
import ClientCCModal from '../components/ClientCCModal';
import CreditShiftVencimientosModal from '../components/CreditShiftVencimientosModal';

vi.mock('../api/axiosClient', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  },
}));

const sampleCreditos = [
  {
    ID: 101,
    'ID Externo': 'EXT-101',
    'Socio Originador': 'Socio A',
    'Cliente CUIL': '20111222334',
    Capital: 100000,
    Plazo: 12,
    'TNA con IVA': 0.5,
    'ID Tasa Comision': 'T1',
    'Tipo Crédito': 'SISTEMA FRANCES',
    Estado: 'RECHAZADO',
    'Saldo en Mora': 0,
    'Días de Mora': 0,
    'Fecha Emisión': '01/05/2026',
    'Primer Vencimiento': '28/06/2026',
    'Día Vto': 28,
  },
  {
    ID: 102,
    'ID Externo': 'EXT-102',
    'Socio Originador': 'Socio A',
    'Cliente CUIL': '20111222334',
    Capital: 120000,
    Plazo: 12,
    'TNA con IVA': 0.5,
    'ID Tasa Comision': 'T1',
    'Tipo Crédito': 'SISTEMA FRANCES',
    Estado: 'ACTIVO',
    'Saldo en Mora': 5000,
    'Días de Mora': 10,
    'Fecha Emisión': '01/05/2026',
    'Primer Vencimiento': '28/06/2026',
    'Día Vto': 28,
  },
  {
    ID: 103,
    'ID Externo': 'EXT-103',
    'Socio Originador': 'Socio A',
    'Cliente CUIL': '27222333445',
    Capital: 80000,
    Plazo: 6,
    'TNA con IVA': 0.45,
    'ID Tasa Comision': 'T1',
    'Tipo Crédito': 'SISTEMA FRANCES',
    Estado: 'APROBADO',
    'Saldo en Mora': 0,
    'Días de Mora': 0,
    'Fecha Emisión': '02/05/2026',
    'Primer Vencimiento': '28/06/2026',
    'Día Vto': 28,
  },
  {
    ID: 104,
    'ID Externo': 'EXT-104',
    'Socio Originador': 'Socio A',
    'Cliente CUIL': '27222333445',
    Capital: 60000,
    Plazo: 6,
    'TNA con IVA': 0.45,
    'ID Tasa Comision': 'T1',
    'Tipo Crédito': 'SISTEMA FRANCES',
    Estado: 'CANCELADO',
    'Saldo en Mora': 0,
    'Días de Mora': 0,
    'Fecha Emisión': '03/05/2026',
    'Primer Vencimiento': '28/06/2026',
    'Día Vto': 28,
  },
  {
    ID: 105,
    'ID Externo': 'EXT-105',
    'Socio Originador': 'Socio A',
    'Cliente CUIL': '27222333445',
    Capital: 90000,
    Plazo: 6,
    'TNA con IVA': 0.45,
    'ID Tasa Comision': 'T1',
    'Tipo Crédito': 'SISTEMA FRANCES',
    Estado: 'FIRMADO',
    'Saldo en Mora': 0,
    'Días de Mora': 0,
    'Fecha Emisión': '04/05/2026',
    'Primer Vencimiento': '28/06/2026',
    'Día Vto': 28,
  },
];

function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  });
}

describe('CreditListPage RECHAZADO lifecycle', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.setState({ user: { id: 1, rol: 'Administrador' }, token: 'test-token' });
    axiosClient.get.mockImplementation((url) => {
      if (url === '/api/v1/creditos') {
        return Promise.resolve({ data: { items: sampleCreditos, total: sampleCreditos.length } });
      }
      if (url.endsWith('/transferencias')) {
        return Promise.resolve({ data: [] });
      }
      return Promise.resolve({ data: [] });
    });
    axiosClient.delete.mockResolvedValue({ data: { status: 'success' } });
    axiosClient.patch.mockResolvedValue({ data: { status: 'success' } });
  });

  it('keeps RECHAZADO visible, disables Correr Vencimientos, and enables Eliminar for APROBADO, FIRMADO, RECHAZADO', async () => {
    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter>
          <CreditListPage />
        </MemoryRouter>
      </QueryClientProvider>
    );

    const ext101 = await screen.findByText('EXT-101');
    const rechazadoRow = ext101.closest('tr');
    const activoRow = screen.getByText('EXT-102').closest('tr');
    const aprobadoRow = screen.getByText('EXT-103').closest('tr');
    const canceladoRow = screen.getByText('EXT-104').closest('tr');
    const firmadoRow = screen.getByText('EXT-105').closest('tr');

    expect(within(rechazadoRow).getByText('RECHAZADO')).toBeInTheDocument();

    // Correr Vencimientos disabled on RECHAZADO & CANCELADO, enabled on ACTIVO
    const shiftRechazado = within(rechazadoRow).getByTitle(/No disponible para créditos en estado RECHAZADO/i);
    const shiftCancelado = within(canceladoRow).getByTitle(/Crédito cancelado/i);
    const shiftActivo = within(activoRow).getByTitle(/Correr Vencimientos/i);
    expect(shiftRechazado).toBeDisabled();
    expect(shiftCancelado).toBeDisabled();
    expect(shiftActivo).not.toBeDisabled();

    // Eliminar enabled on RECHAZADO, APROBADO, FIRMADO; disabled on ACTIVO & CANCELADO with updated tooltip
    expect(within(rechazadoRow).getByTitle('Eliminar')).not.toBeDisabled();
    expect(within(aprobadoRow).getByTitle('Eliminar')).not.toBeDisabled();
    expect(within(firmadoRow).getByTitle('Eliminar')).not.toBeDisabled();

    const delActivo = within(activoRow).getByTitle('Solo se puede eliminar en estado APROBADO, FIRMADO o RECHAZADO');
    const delCancelado = within(canceladoRow).getByTitle('Solo se puede eliminar en estado APROBADO, FIRMADO o RECHAZADO');
    expect(delActivo).toBeDisabled();
    expect(delCancelado).toBeDisabled();
  });

  it('invalidates both creditos and clientes query keys on DELETE and on CreditEditEstadoModal success', async () => {
    const user = userEvent.setup();
    const queryClient = createQueryClient();
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {});

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <CreditListPage />
        </MemoryRouter>
      </QueryClientProvider>
    );

    const rechazadoRow = (await screen.findByText('EXT-101')).closest('tr');
    await user.click(within(rechazadoRow).getByTitle('Eliminar'));

    await waitFor(() => {
      expect(axiosClient.delete).toHaveBeenCalledWith('/api/v1/creditos/101');
    });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['creditos'] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['clientes'] });

    invalidateSpy.mockClear();

    // Open CreditEditEstadoModal on ACTIVO credit and transition to RECHAZADO
    const activoRow = screen.getByText('EXT-102').closest('tr');
    await user.click(within(activoRow).getByTitle('Editar Estado'));

    await waitFor(() => {
      expect(axiosClient.get).toHaveBeenCalledWith('/api/v1/creditos/102/transferencias');
    });

    const modalHeading = await screen.findByText(/Editar Estado \(Crédito #102\)/i);
    const modal = modalHeading.closest('.glass-panel');

    await user.selectOptions(within(modal).getByLabelText(/Nuevo Estado/i), 'RECHAZADO');
    await user.type(within(modal).getByLabelText(/Motivo \/ Observación/i), 'Rechazo operativo');
    await user.click(within(modal).getByRole('button', { name: 'Actualizar' }));

    await waitFor(() => {
      expect(axiosClient.patch).toHaveBeenCalledWith('/api/v1/creditos/102/estado', {
        estado: 'RECHAZADO',
        motivo: 'Rechazo operativo',
      });
    });

    await waitFor(() => {
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['creditos'] });
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['clientes'] });
    });

    confirmSpy.mockRestore();
    alertSpy.mockRestore();
  });
});

describe('LegajoModal RECHAZADO transfer upload block', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    axiosClient.get.mockImplementation((url) => {
      if (url.endsWith('/documentos')) {
        return Promise.resolve({
          data: [
            {
              id: 9,
              nombre_archivo: 'comprobante_historico.pdf',
              fecha_subida: '2026-05-01T10:00:00Z',
              transferencia_id: 33,
            },
          ],
        });
      }
      if (url.endsWith('/transferencias')) {
        return Promise.resolve({
          data: [{ id: 33, monto: 50000, banco: 'Banco Demo' }],
        });
      }
      return Promise.resolve({ data: [] });
    });
  });

  it('shows RECHAZADO history/block notice and disables transferencia selector while keeping docs visible', async () => {
    render(<LegajoModal creditoId={101} creditoEstado="RECHAZADO" onClose={vi.fn()} />);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/Crédito en estado RECHAZADO/i);
    expect(alert).toHaveTextContent(/se conservan como historial/i);

    const select = screen.getByLabelText(/Vincular a Transferencia/i);
    expect(select).toBeDisabled();

    expect(await screen.findByText('comprobante_historico.pdf')).toBeInTheDocument();
    expect(screen.getByText(/Vinculado a Transf\. #33/i)).toBeInTheDocument();
  });
});

describe('ClientCCModal ANULADA installment handling', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    axiosClient.get.mockResolvedValue({
      data: [
        {
          credito_id: 101,
          id_externo: 'EXT-101',
          nro_cuota: 1,
          vencimiento: '28/06/2026',
          dueno: 'Empresa',
          capital: 10000,
          interes: 2000,
          int_punitorio: 0,
          iva: 420,
          total_esperado: 12420,
          total_cobrado: 0,
          saldo_pendiente: 0,
          estado: 'ANULADA',
          estado_credito: 'RECHAZADO',
          detalle_cobranzas: [],
        },
        {
          credito_id: 102,
          id_externo: 'EXT-102',
          nro_cuota: 1,
          vencimiento: '28/07/2026',
          dueno: 'Empresa',
          capital: 15000,
          interes: 3000,
          int_punitorio: 0,
          iva: 630,
          total_esperado: 18630,
          total_cobrado: 0,
          saldo_pendiente: 18630,
          estado: 'PENDIENTE',
          estado_credito: 'ACTIVO',
          detalle_cobranzas: [],
        },
      ],
    });
  });

  it('renders dash for saldo_pendiente, hides Cobrar Cuota button, and applies status-anulada badge', async () => {
    render(
      <QueryClientProvider client={createQueryClient()}>
        <ClientCCModal cuil="20111222334" clientName="Test Client" onClose={vi.fn()} />
      </QueryClientProvider>
    );

    const anuladaBadge = await screen.findByText('ANULADA');
    expect(anuladaBadge).toHaveClass('status-badge', 'status-anulada');

    const anuladaRow = anuladaBadge.closest('tr');
    expect(within(anuladaRow).getByText('-')).toBeInTheDocument();
    expect(within(anuladaRow).queryByTitle('Cobrar Cuota')).not.toBeInTheDocument();

    const pendienteRow = screen.getByText('PENDIENTE').closest('tr');
    expect(within(pendienteRow).getByTitle('Cobrar Cuota')).toBeInTheDocument();
  });
});

describe('CreditShiftVencimientosModal ANULADA defensive exclusion', () => {
  it('excludes ANULADA cuotas from cuotasElegibles', async () => {
    axiosClient.get.mockResolvedValueOnce({
      data: [
        { nro_cuota: 1, estado: 'ANULADA', vencimiento: '28/06/2026' },
        { nro_cuota: 2, estado: 'CANCELADA', vencimiento: '28/07/2026' },
      ],
    });

    render(
      <CreditShiftVencimientosModal
        credito={{ id: 101, estado: 'RECHAZADO', diaVto: 28 }}
        onClose={vi.fn()}
        onSuccess={vi.fn()}
      />
    );

    expect(
      await screen.findByText(/Este crédito no tiene cuotas pendientes o en mora para modificar/i)
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Confirmar Corrimiento/i })).toBeDisabled();
  });
});
