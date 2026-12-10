import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { vi } from 'vitest';
import axiosClient from '../../api/axiosClient';
import MovimientoModal from './MovimientoModal';
import BancosTab from './BancosTab';

vi.mock('../../api/axiosClient', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  },
}));

const cuentasMock = [
  {
    id: 1,
    nombre: 'Cuenta Corriente',
    tipo_cuenta: 'Cuenta Corriente',
    banco: { nombre_banco: 'Banco Test' },
  },
];

const clasificacionesMock = [
  { id: 10, name: 'Gastos Bancarios' },
];

const conceptosMock = [
  {
    id: 1,
    name: 'EGRESO NO CLASIFICADO',
    tipo_movimiento: 'Egreso',
    clasificacion_id: null,
    rol_sistema: 'EGRESO_NO_CLASIFICADO',
  },
  {
    id: 2,
    name: 'Comisiones Bancarias',
    tipo_movimiento: 'Egreso',
    clasificacion_id: 10,
    rol_sistema: null,
  },
];

const unclassifiedMovimiento = {
  id: 100,
  cuenta_id: 1,
  fecha: '2026-09-01',
  monto: 1500,
  nro_comprobante: '001',
  concepto_id: 1,
  descripcion: 'Comision Mantenimiento - Ref: 999',
  info_adicional: 'Ref: 999',
  saldo_disponible: 0,
  cheque_id: null,
  concepto: {
    id: 1,
    name: 'EGRESO NO CLASIFICADO',
    rol_sistema: 'EGRESO_NO_CLASIFICADO',
    tipo_movimiento: 'Egreso',
    clasificacion: null,
  },
};

function setupAxiosMocks() {
  axiosClient.get.mockImplementation((url) => {
    if (url === '/api/finanzas/cuentas') {
      return Promise.resolve({ data: cuentasMock });
    }
    if (url === '/api/finanzas/conceptos') {
      return Promise.resolve({ data: conceptosMock });
    }
    if (url === '/api/finanzas/clasificaciones') {
      return Promise.resolve({ data: clasificacionesMock });
    }
    if (url === '/api/finanzas/cuentas/1/kpis') {
      return Promise.resolve({ data: { saldo: 10000, saldo_fci: 0, saldo_plazo_fijo: 0 } });
    }
    if (url === '/api/finanzas/movimientos') {
      return Promise.resolve({
        data: {
          items: [unclassifiedMovimiento],
          total: 1,
          available_dates: ['2026-09-01'],
          available_conceptos: ['EGRESO NO CLASIFICADO'],
          available_clasificaciones: [],
        },
      });
    }
    return Promise.resolve({ data: [] });
  });
  axiosClient.put.mockResolvedValue({ data: { ok: true } });
  axiosClient.post.mockResolvedValue({ data: { ok: true } });
}

describe('Guardar relación para futuras importaciones default behavior', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupAxiosMocks();
  });

  it('MovimientoModal keeps guardarRelacion unchecked by default for unclassified movements and respects opt-in', async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();
    const onClose = vi.fn();

    render(
      <MovimientoModal
        isOpen={true}
        onClose={onClose}
        onSaved={onSaved}
        movimiento={unclassifiedMovimiento}
        cuentaIdDefault="1"
      />
    );

    const checkbox = await screen.findByRole('checkbox', {
      name: /Guardar relación en tabla de Relaciones para futuras importaciones/i,
    });
    expect(checkbox).not.toBeChecked();

    const selects = screen.getAllByRole('combobox');
    await waitFor(() => {
      expect(screen.getByRole('option', { name: /Comisiones Bancarias/i })).toBeInTheDocument();
    });
    await user.selectOptions(selects[1], '2');
    await user.click(screen.getByRole('button', { name: /Guardar Movimiento/i }));

    await waitFor(() => {
      expect(axiosClient.put).toHaveBeenCalledTimes(1);
    });
    expect(axiosClient.put).toHaveBeenCalledWith(
      '/api/finanzas/movimientos/100',
      expect.objectContaining({
        concepto_id: 2,
        guardar_relacion: false,
      })
    );

    // Re-check opt-in behavior on a second submission
    axiosClient.put.mockClear();
    await user.click(checkbox);
    expect(checkbox).toBeChecked();
    expect(screen.getByDisplayValue('Comision Mantenimiento')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Guardar Movimiento/i }));
    await waitFor(() => {
      expect(axiosClient.put).toHaveBeenCalledWith(
        '/api/finanzas/movimientos/100',
        expect.objectContaining({
          concepto_id: 2,
          guardar_relacion: true,
          detalle_foraneo: 'Comision Mantenimiento',
        })
      );
    });
  });

  it('BancosTab bulk assignment keeps guardar relacion unchecked by default and resets after cancel/apply', async () => {
    const user = userEvent.setup();
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
      },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <BancosTab />
      </QueryClientProvider>
    );

    await screen.findByText('Comision Mantenimiento - Ref: 999');

    // Select the unclassified row checkbox (index 0 is select-all in thead, index 1 is row)
    const rowCheckboxes = screen.getAllByRole('checkbox');
    await user.click(rowCheckboxes[1]);

    const bulkCheckbox = await screen.findByRole('checkbox', {
      name: /Guardar relación para futuras importaciones/i,
    });
    expect(bulkCheckbox).not.toBeChecked();

    const bulkConceptSelect = screen.getByDisplayValue('Seleccione concepto a asignar...');
    await user.selectOptions(bulkConceptSelect, '2');
    await user.click(screen.getByRole('button', { name: 'Aplicar Concepto' }));

    await waitFor(() => {
      expect(axiosClient.put).toHaveBeenCalledWith('/api/finanzas/movimientos/bulk-concepto', {
        movimiento_ids: [100],
        concepto_id: 2,
        guardar_relacion: false,
      });
    });

    // Select again, manually check the box, cancel, and re-select -> must reset to unchecked
    const rowCheckboxesAfterApply = screen.getAllByRole('checkbox');
    await user.click(rowCheckboxesAfterApply[1]);
    const bulkCheckboxSecond = await screen.findByRole('checkbox', {
      name: /Guardar relación para futuras importaciones/i,
    });
    expect(bulkCheckboxSecond).not.toBeChecked();
    await user.click(bulkCheckboxSecond);
    expect(bulkCheckboxSecond).toBeChecked();

    await user.click(screen.getByRole('button', { name: 'Cancelar' }));
    const rowCheckboxesAfterCancel = screen.getAllByRole('checkbox');
    await user.click(rowCheckboxesAfterCancel[1]);

    const bulkCheckboxThird = await screen.findByRole('checkbox', {
      name: /Guardar relación para futuras importaciones/i,
    });
    expect(bulkCheckboxThird).not.toBeChecked();
  });
});
