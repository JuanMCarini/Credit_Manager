import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import axiosClient from '../api/axiosClient';
import CreditEditEstadoModal from './CreditEditEstadoModal';

vi.mock('../api/axiosClient', () => ({
  default: {
    get: vi.fn(),
    patch: vi.fn(),
  },
}));

describe('CreditEditEstadoModal RECHAZADO lifecycle', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    axiosClient.get.mockResolvedValue({ data: [] });
    axiosClient.patch.mockResolvedValue({ data: { status: 'success', message: 'Estado actualizado' } });
  });

  it('fetches transferencias on mount and requires non-empty motivo when RECHAZADO is selected', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onSuccess = vi.fn();

    render(
      <CreditEditEstadoModal
        creditoId={42}
        currentEstado="ACTIVO"
        onClose={onClose}
        onSuccess={onSuccess}
      />
    );

    await waitFor(() => {
      expect(axiosClient.get).toHaveBeenCalledWith('/api/v1/creditos/42/transferencias');
    });

    await user.selectOptions(screen.getByLabelText(/Nuevo Estado/i), 'RECHAZADO');
    expect(screen.getByText(/Obligatorio para RECHAZADO/i)).toBeInTheDocument();

    // Whitespace-only motivo must fail inline validation
    await user.type(screen.getByLabelText(/Motivo \/ Observación/i), '   ');
    await user.click(screen.getByRole('button', { name: /Actualizar/i }));

    expect(
      screen.getByText(/Debe ingresar un motivo obligatorio para rechazar el crédito/i)
    ).toBeInTheDocument();
    expect(axiosClient.patch).not.toHaveBeenCalled();
    expect(onSuccess).not.toHaveBeenCalled();
  });

  it('shows transfer preservation/upload-block warning banner when transferencias exist and state is RECHAZADO', async () => {
    const user = userEvent.setup();
    axiosClient.get.mockResolvedValueOnce({
      data: [
        { id: 10, monto: 50000, banco: 'Banco Demo' },
        { id: 11, monto: 5000, razon_social: 'Sellado' },
      ],
    });

    render(
      <CreditEditEstadoModal
        creditoId={55}
        currentEstado="APROBADO"
        onClose={vi.fn()}
        onSuccess={vi.fn()}
      />
    );

    await waitFor(() => {
      expect(axiosClient.get).toHaveBeenCalledWith('/api/v1/creditos/55/transferencias');
    });

    // Not shown before selecting RECHAZADO
    expect(screen.queryByText(/Transferencias registradas/i)).not.toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText(/Nuevo Estado/i), 'RECHAZADO');

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(/Transferencias registradas \(2\)/i);
    expect(alert).toHaveTextContent(/se conservarán como historial/i);
    expect(alert).toHaveTextContent(/bloqueada la carga de nuevos comprobantes/i);
  });

  it('does not show transfer warning banner when credit has zero transferencias', async () => {
    const user = userEvent.setup();
    axiosClient.get.mockResolvedValueOnce({ data: [] });

    render(
      <CreditEditEstadoModal
        creditoId={56}
        currentEstado="APROBADO"
        onClose={vi.fn()}
        onSuccess={vi.fn()}
      />
    );

    await waitFor(() => {
      expect(axiosClient.get).toHaveBeenCalledWith('/api/v1/creditos/56/transferencias');
    });

    await user.selectOptions(screen.getByLabelText(/Nuevo Estado/i), 'RECHAZADO');
    expect(screen.queryByText(/Transferencias registradas/i)).not.toBeInTheDocument();
  });

  it('submits RECHAZADO with trimmed motivo and surfaces backend error messages cleanly', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onSuccess = vi.fn();

    axiosClient.patch.mockRejectedValueOnce({
      response: {
        data: {
          detail: 'No se puede rechazar el crédito porque posee cobranzas registradas.',
        },
      },
    });

    render(
      <CreditEditEstadoModal
        creditoId={77}
        currentEstado="ACTIVO"
        onClose={onClose}
        onSuccess={onSuccess}
      />
    );

    await user.selectOptions(screen.getByLabelText(/Nuevo Estado/i), 'RECHAZADO');
    await user.type(screen.getByLabelText(/Motivo \/ Observación/i), '  Desistimiento del cliente  ');
    await user.click(screen.getByRole('button', { name: /Actualizar/i }));

    await waitFor(() => {
      expect(axiosClient.patch).toHaveBeenCalledWith('/api/v1/creditos/77/estado', {
        estado: 'RECHAZADO',
        motivo: 'Desistimiento del cliente',
      });
    });

    expect(
      await screen.findByText(/No se puede rechazar el crédito porque posee cobranzas registradas\./i)
    ).toBeInTheDocument();
    expect(onSuccess).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    // Retry succeeding
    axiosClient.patch.mockResolvedValueOnce({ data: { status: 'success' } });
    await user.click(screen.getByRole('button', { name: /Actualizar/i }));

    await waitFor(() => {
      expect(onSuccess).toHaveBeenCalledTimes(1);
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });
});
