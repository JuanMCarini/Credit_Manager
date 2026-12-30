import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { vi } from 'vitest';
import axiosClient from '../api/axiosClient';
import { useAuthStore } from '../store/useAuthStore';
import ClientCCModal from './ClientCCModal';

vi.mock('../api/axiosClient', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  },
}));

const CC_FIXTURE = [
  {
    credito_id: 201,
    id_externo: 'EXT-201',
    nro_cuota: 1,
    vencimiento: '28/12/2099',
    dueno: 'Empresa',
    capital: 10000,
    interes: 2000,
    int_punitorio: 0,
    iva: 420,
    total_esperado: 12420,
    total_cobrado: 0,
    saldo_pendiente: 12420,
    estado: 'PENDIENTE',
    estado_credito: 'ACTIVO',
    detalle_cobranzas: [
      {
        id: 88,
        tipo: 'COMUN',
        fecha: '01/06/2026',
        capital: 1000,
        interes: 200,
        iva: 42,
        total: 1242,
      },
    ],
  },
  {
    credito_id: 201,
    id_externo: 'EXT-201',
    nro_cuota: 99,
    vencimiento: '30/12/2099',
    dueno: 'Empresa',
    capital: 0,
    interes: 0,
    int_punitorio: 1500,
    iva: 0,
    total_esperado: 1500,
    total_cobrado: 0,
    saldo_pendiente: 1500,
    estado: 'PENALTY',
    estado_credito: 'ACTIVO',
    detalle_cobranzas: [],
  },
];

const renderCCModal = (props = {}) => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ClientCCModal
        cuil="20301112223"
        clientName="Perez Juan"
        onClose={vi.fn()}
        {...props}
      />
    </QueryClientProvider>
  );
};

describe('ClientCCModal — Socio / Directorio vs Auditor / Solo Lectura', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    axiosClient.get.mockResolvedValue({ data: CC_FIXTURE });
  });

  it('habilita Fecha Eval y Cancelación Anticipada en memoria para Socio / Directorio, ocultando cobro, baja y punitorio', async () => {
    const user = userEvent.setup();
    useAuthStore.setState({
      user: {
        id: 77,
        nombre_completo: 'Socio Directorio',
        rol: { nombre: 'Socio / Directorio' },
        es_externo: false,
      },
      token: 'fake-jwt',
    });

    const { container } = renderCCModal();

    expect(await screen.findByText('PENDIENTE')).toBeInTheDocument();

    // Fecha Eval habilitada y recarga por GET al cambiar
    expect(screen.getByText('Fecha Eval:')).toBeInTheDocument();
    const dateInputs = container.querySelectorAll('input[type="date"]');
    expect(dateInputs).toHaveLength(1);
    const fechaEvalInput = dateInputs[0];
    expect(fechaEvalInput).not.toBeDisabled();

    fireEvent.change(fechaEvalInput, { target: { value: '2026-07-15' } });
    await waitFor(() => {
      expect(axiosClient.get).toHaveBeenCalledWith(
        '/api/v1/clientes/20301112223/cuenta_corriente?fecha_corte=2026-07-15'
      );
    });

    // Switch Cancelación Anticipada habilitado
    const anticipadaLabel = screen.getByText('Cancelación Anticipada');
    expect(anticipadaLabel).toBeInTheDocument();
    const anticipadaCheckbox = container.querySelector('input[type="checkbox"]');
    expect(anticipadaCheckbox).toBeInTheDocument();
    expect(anticipadaCheckbox).not.toBeDisabled();
    expect(anticipadaCheckbox).not.toBeChecked();

    // Controles de escritura ocultos (Fecha Pago, Tipo, Cobrar, Eliminar Cobranza, Crear penalty)
    expect(screen.queryByText('Fecha Pago:')).not.toBeInTheDocument();
    expect(screen.queryByText('Tipo:')).not.toBeInTheDocument();
    expect(screen.queryByTitle('Cobrar Cuota')).not.toBeInTheDocument();
    expect(screen.queryByTitle('Eliminar Cobranza')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Crear' })).not.toBeInTheDocument();
    expect(screen.queryByText('PENALTY')).not.toBeInTheDocument();

    // Al activar Cancelación Anticipada, recalcula en memoria (cuota futura quita interés/IVA y aparece fila PENALTY sin botón Crear)
    const pendienteRowBefore = screen.getByText('PENDIENTE').closest('tr');
    expect(within(pendienteRowBefore).getAllByText(/12\.420,00/).length).toBeGreaterThanOrEqual(2);

    await user.click(anticipadaCheckbox);
    expect(anticipadaCheckbox).toBeChecked();

    const pendienteRowAfter = screen.getByText('PENDIENTE').closest('tr');
    expect(within(pendienteRowAfter).queryByText(/12\.420,00/)).not.toBeInTheDocument();
    expect(within(pendienteRowAfter).getAllByText(/10\.000,00/).length).toBeGreaterThanOrEqual(2);

    const penaltyBadge = screen.getByText('PENALTY');
    expect(penaltyBadge).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Crear' })).not.toBeInTheDocument();

    // Simulación puramente en memoria: sin mutaciones HTTP
    expect(axiosClient.post).not.toHaveBeenCalled();
    expect(axiosClient.put).not.toHaveBeenCalled();
    expect(axiosClient.patch).not.toHaveBeenCalled();
    expect(axiosClient.delete).not.toHaveBeenCalled();
  });

  it('oculta Cancelación Anticipada cuando readOnly=true incluso para Socio / Directorio', async () => {
    useAuthStore.setState({
      user: {
        id: 77,
        nombre_completo: 'Socio Directorio',
        rol: { nombre: 'Socio / Directorio' },
        es_externo: false,
      },
      token: 'fake-jwt',
    });

    const { container } = renderCCModal({ readOnly: true });
    expect(await screen.findByText('PENDIENTE')).toBeInTheDocument();
    expect(screen.getByText('Fecha Eval:')).toBeInTheDocument();
    expect(screen.queryByText('Cancelación Anticipada')).not.toBeInTheDocument();
    expect(container.querySelectorAll('input[type="checkbox"]')).toHaveLength(0);
  });

  it('conserva sin cambios el comportamiento de Auditor / Solo Lectura (sin Cancelación Anticipada ni escritura)', async () => {
    useAuthStore.setState({
      user: {
        id: 55,
        nombre_completo: 'Auditor Solo Lectura',
        rol: { nombre: 'Auditor / Solo Lectura' },
        es_externo: false,
      },
      token: 'fake-jwt',
    });

    const { container } = renderCCModal();

    expect(await screen.findByText('PENDIENTE')).toBeInTheDocument();
    expect(screen.getByText('Fecha Eval:')).toBeInTheDocument();
    expect(screen.queryByText('Cancelación Anticipada')).not.toBeInTheDocument();
    expect(container.querySelectorAll('input[type="checkbox"]')).toHaveLength(0);
    expect(screen.queryByText('Fecha Pago:')).not.toBeInTheDocument();
    expect(screen.queryByTitle('Cobrar Cuota')).not.toBeInTheDocument();
    expect(screen.queryByTitle('Eliminar Cobranza')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Crear' })).not.toBeInTheDocument();
  });
});
