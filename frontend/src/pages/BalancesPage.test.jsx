import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import axiosClient, { downloadFile } from '../api/axiosClient';
import BalancesPage from './BalancesPage';

vi.mock('../api/axiosClient', () => ({
  default: {
    get: vi.fn(),
  },
  downloadFile: vi.fn(),
}));

const sampleRows = [
  {
    'ID Credito': 101,
    Proveedor: 'Proveedor A',
    Originador: 'Originador X',
    'CUIL Cliente': '20111222334',
    'ID Cartera': 1,
    'Nro. Cuota': 1,
    'Fecha Vencimiento': '2026-09-30',
    'Estado Credito': 'ACTIVO',
    'Días de Mora': 0,
    'Tramo de Mora': 'Al día',
    Capital: 5000,
    Interés: 500,
    IVA: 105,
    Total: 5605,
  },
  {
    'ID Credito': 102,
    Proveedor: 'Proveedor B',
    Originador: 'Originador Y',
    'CUIL Cliente': '27222333445',
    'ID Cartera': 2,
    'Nro. Cuota': 1,
    'Fecha Vencimiento': '2026-09-10',
    'Estado Credito': 'MOROSO',
    'Días de Mora': 20,
    'Tramo de Mora': '1 - 30 días',
    Capital: 7000,
    Interés: 700,
    IVA: 147,
    Total: 7847,
  },
];

describe('BalancesPage delinquency filters and columns', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    axiosClient.get.mockResolvedValue({ data: sampleRows });
    downloadFile.mockResolvedValue();
  });

  it('omits moroso and dias_mora params by default and renders delinquency columns including 0 days', async () => {
    const user = userEvent.setup();
    render(<BalancesPage />);

    await user.click(screen.getByRole('button', { name: /Consultar Reporte/i }));

    await waitFor(() => {
      expect(axiosClient.get).toHaveBeenCalledTimes(1);
    });
    const url = axiosClient.get.mock.calls[0][0];
    const query = new URLSearchParams(url.split('?')[1]);
    expect(query.has('moroso')).toBe(false);
    expect(query.has('dias_mora_min')).toBe(false);
    expect(query.has('dias_mora_max')).toBe(false);

    expect(screen.getByRole('columnheader', { name: /Estado Crédito/i })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: /Días de Mora/i })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: /Tramo de Mora/i })).toBeInTheDocument();

    expect(screen.getByText('Al día')).toBeInTheDocument();
    expect(screen.getByText('1 - 30 días')).toBeInTheDocument();
    expect(screen.getByText('0')).toBeInTheDocument();
    expect(screen.getByText('20')).toBeInTheDocument();
  });

  it('supports selecting Morosos and No Morosos (disabling and resetting tramo)', async () => {
    const user = userEvent.setup();
    render(<BalancesPage />);

    const estadoMoraSelect = screen.getByLabelText('Estado Mora');
    const tramoSelect = screen.getByLabelText('Tramo de Morosidad');

    await user.selectOptions(estadoMoraSelect, 'true');
    await user.click(screen.getByRole('button', { name: /Consultar Reporte/i }));

    await waitFor(() => expect(axiosClient.get).toHaveBeenCalledTimes(1));
    let query = new URLSearchParams(axiosClient.get.mock.calls[0][0].split('?')[1]);
    expect(query.get('moroso')).toBe('true');

    await user.selectOptions(tramoSelect, '1-30');
    expect(tramoSelect).toHaveValue('1-30');

    await user.selectOptions(estadoMoraSelect, 'false');
    expect(tramoSelect).toBeDisabled();
    expect(tramoSelect).toHaveValue('');

    await user.click(screen.getByRole('button', { name: /Consultar Reporte/i }));
    await waitFor(() => expect(axiosClient.get).toHaveBeenCalledTimes(2));
    query = new URLSearchParams(axiosClient.get.mock.calls[1][0].split('?')[1]);
    expect(query.get('moroso')).toBe('false');
    expect(query.has('dias_mora_min')).toBe(false);
    expect(query.has('dias_mora_max')).toBe(false);
  });

  it('auto-selects Morosos when picking a tramo (1-30 and 1-60) for both query and Excel export', async () => {
    const user = userEvent.setup();
    render(<BalancesPage />);

    const estadoMoraSelect = screen.getByLabelText('Estado Mora');
    const tramoSelect = screen.getByLabelText('Tramo de Morosidad');

    await user.selectOptions(tramoSelect, '1-30');
    expect(estadoMoraSelect).toHaveValue('true');

    await user.click(screen.getByRole('button', { name: /Consultar Reporte/i }));
    await waitFor(() => expect(axiosClient.get).toHaveBeenCalledTimes(1));
    let query = new URLSearchParams(axiosClient.get.mock.calls[0][0].split('?')[1]);
    expect(query.get('moroso')).toBe('true');
    expect(query.get('dias_mora_min')).toBe('1');
    expect(query.get('dias_mora_max')).toBe('30');

    await user.click(screen.getByRole('button', { name: /Descargar Excel/i }));
    await waitFor(() => expect(downloadFile).toHaveBeenCalledTimes(1));
    const excelParams = downloadFile.mock.calls[0][1];
    expect(excelParams.get('moroso')).toBe('true');
    expect(excelParams.get('dias_mora_min')).toBe('1');
    expect(excelParams.get('dias_mora_max')).toBe('30');

    await user.selectOptions(tramoSelect, '1-60');
    await user.click(screen.getByRole('button', { name: /Consultar Reporte/i }));
    await waitFor(() => expect(axiosClient.get).toHaveBeenCalledTimes(2));
    query = new URLSearchParams(axiosClient.get.mock.calls[1][0].split('?')[1]);
    expect(query.get('moroso')).toBe('true');
    expect(query.get('dias_mora_min')).toBe('1');
    expect(query.get('dias_mora_max')).toBe('60');
  });

  it('handles custom delinquency range inputs and validates min <= max', async () => {
    const user = userEvent.setup();
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {});
    render(<BalancesPage />);

    const tramoSelect = screen.getByLabelText('Tramo de Morosidad');
    await user.selectOptions(tramoSelect, 'custom');

    const minInput = screen.getByLabelText('Días de mora desde');
    const maxInput = screen.getByLabelText('Días de mora hasta');

    await user.type(minInput, '90');
    await user.type(maxInput, '30');
    await user.click(screen.getByRole('button', { name: /Consultar Reporte/i }));

    expect(alertSpy).toHaveBeenCalledWith('El mínimo de días de mora no puede ser mayor que el máximo.');
    expect(axiosClient.get).not.toHaveBeenCalled();

    await user.clear(minInput);
    await user.type(minInput, '15');
    await user.clear(maxInput);
    await user.type(maxInput, '45');
    await user.click(screen.getByRole('button', { name: /Consultar Reporte/i }));

    await waitFor(() => expect(axiosClient.get).toHaveBeenCalledTimes(1));
    const query = new URLSearchParams(axiosClient.get.mock.calls[0][0].split('?')[1]);
    expect(query.get('moroso')).toBe('true');
    expect(query.get('dias_mora_min')).toBe('15');
    expect(query.get('dias_mora_max')).toBe('45');

    alertSpy.mockRestore();
  });

  it('supports grouping by Tramo de Mora and Estado Crédito', async () => {
    const user = userEvent.setup();
    axiosClient.get.mockResolvedValueOnce({
      data: [
        {
          'Tramo de Mora': '1 - 30 días',
          'Estado Credito': 'MOROSO',
          Capital: 7000,
          Interés: 700,
          IVA: 147,
          Total: 7847,
        },
      ],
    });
    render(<BalancesPage />);

    await user.click(screen.getByLabelText('Tramo de Mora'));
    await user.click(screen.getByLabelText('Estado Crédito'));
    await user.click(screen.getByRole('button', { name: /Consultar Reporte/i }));

    await waitFor(() => expect(axiosClient.get).toHaveBeenCalledTimes(1));
    const query = new URLSearchParams(axiosClient.get.mock.calls[0][0].split('?')[1]);
    expect(query.get('agrupar')).toBe('true');
    expect(query.get('agrupadores')).toBe('tramo_mora,estado_credito');

    expect(screen.getByRole('columnheader', { name: /Tramo de Mora/i })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: /Estado Crédito/i })).toBeInTheDocument();
    expect(screen.getByText('1 - 30 días')).toBeInTheDocument();
    expect(screen.getByText('MOROSO')).toBeInTheDocument();
  });

  it('sorts Tramo de Mora chronologically (asc, desc) and orders filter dropdown options chronologically', async () => {
    const user = userEvent.setup();
    const scrambledRows = [
      { 'Tramo de Mora': '181 - 365 días', Capital: 1000, Interés: 100, IVA: 21, Total: 1121 },
      { 'Tramo de Mora': 'Al día', Capital: 2000, Interés: 200, IVA: 42, Total: 2242 },
      { 'Tramo de Mora': '61 - 90 días', Capital: 3000, Interés: 300, IVA: 63, Total: 3363 },
      { 'Tramo de Mora': '> 365 días', Capital: 4000, Interés: 400, IVA: 84, Total: 4484 },
      { 'Tramo de Mora': '1 - 30 días', Capital: 5000, Interés: 500, IVA: 105, Total: 5605 },
      { 'Tramo de Mora': '91 - 180 días', Capital: 6000, Interés: 600, IVA: 126, Total: 6726 },
      { 'Tramo de Mora': '31 - 60 días', Capital: 7000, Interés: 700, IVA: 147, Total: 7847 },
    ];
    const expectedAsc = [
      'Al día',
      '1 - 30 días',
      '31 - 60 días',
      '61 - 90 días',
      '91 - 180 días',
      '181 - 365 días',
      '> 365 días',
    ];

    axiosClient.get.mockResolvedValueOnce({ data: scrambledRows });
    const { container } = render(<BalancesPage />);

    await user.click(screen.getByLabelText('Tramo de Mora'));
    await user.click(screen.getByRole('button', { name: /Consultar Reporte/i }));

    await waitFor(() => expect(axiosClient.get).toHaveBeenCalledTimes(1));

    const header = screen.getByRole('columnheader', { name: /Tramo de Mora/i });

    // Click once -> ascending chronological order
    await user.click(header);
    const getRowTramos = () =>
      Array.from(container.querySelectorAll('tbody tr')).map(
        (tr) => tr.querySelector('td')?.textContent
      );
    expect(getRowTramos()).toEqual(expectedAsc);

    // Click twice -> descending chronological order
    await user.click(header);
    expect(getRowTramos()).toEqual([...expectedAsc].reverse());

    // Open Tramo de Mora list filter dropdown -> options ordered chronologically
    const filterTrigger = within(header).getByTitle('Filtrar...');
    await user.click(filterTrigger);

    const optionLabels = screen
      .getAllByRole('checkbox')
      .map((el) => el.getAttribute('aria-label'))
      .filter((label) => label && label !== '(Seleccionar todos)');

    expect(optionLabels).toEqual(expectedAsc);
  });
});
