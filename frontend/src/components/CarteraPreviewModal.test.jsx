import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { vi } from 'vitest';
import axiosClient from '../api/axiosClient';
import CarteraPreviewModal from './CarteraPreviewModal';

vi.mock('../api/axiosClient', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    patch: vi.fn(),
  },
}));

const PREVIEW_RESPONSE = {
  creditos: [
    {
      id: 1,
      id_externo: 'EXT-1',
      cliente_nombre: 'Perez Juan',
      fecha_emision: '2026-05-01',
      capital_vendido: 10000,
      plazo: 6,
      cuotas_compradas: 6,
      valor_actual: 9500,
    },
  ],
  cuotas: [
    {
      credito_id_externo: 'EXT-1',
      nro_cuota: 1,
      fecha_vencimiento: '2026-06-01',
      capital: 2000,
      interes: 300,
      iva: 63,
      total: 2363,
      valor_actual: 2100,
      comprada: true,
    },
  ],
  resumen: [
    {
      mes: '2026-06',
      cantidad_cuotas: 1,
      capital_total: 2000,
      interes_total: 300,
      iva_total: 63,
      monto_total: 2363,
      valor_actual: 2100,
    },
  ],
};

describe('CarteraPreviewModal — isReadOnly on PENDIENTE', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    axiosClient.get.mockResolvedValue({ data: PREVIEW_RESPONSE });
  });

  it('oculta Guardar Cambios y muestra únicamente Cerrar cuando isReadOnly={true} incluso con estado PENDIENTE', async () => {
    render(
      <CarteraPreviewModal
        isReadOnly={true}
        cartera={{
          id: 15,
          nombre: 'Cartera Compra Pendiente',
          tipo_operacion: 'COMPRA',
          fecha_compra: '2026-05-01',
          tna_descuento: 0.45,
          socio: 'Socio Demo',
          recurso: true,
          iva: true,
          estado: 'PENDIENTE',
        }}
        onClose={vi.fn()}
        onSuccess={vi.fn()}
      />
    );

    await waitFor(() => {
      expect(axiosClient.get).toHaveBeenCalledWith('/api/v1/carteras/compra/15/preview');
    });

    expect(await screen.findByRole('button', { name: 'Cerrar' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Guardar Cambios/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancelar' })).not.toBeInTheDocument();
  });
});
