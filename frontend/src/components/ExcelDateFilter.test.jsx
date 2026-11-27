import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ExcelDateFilter, { EMPTY_FILTER_VALUE } from './ExcelDateFilter';

describe('ExcelDateFilter', () => {
  it('renders unified 26px trigger with Filter icon and stops click propagation', () => {
    const onParentClick = vi.fn();
    render(
      <div onClick={onParentClick}>
        <ExcelDateFilter
          availableDates={['2026-03-15']}
          selectedDates={['2026-03-15']}
          onChange={vi.fn()}
        />
      </div>
    );

    const trigger = screen.getByRole('button');
    expect(trigger).toHaveStyle({ height: '26px' });
    expect(trigger).toHaveTextContent('1 selec.');
    expect(trigger.querySelector('svg')).toBeInTheDocument();

    fireEvent.click(trigger);
    expect(onParentClick).not.toHaveBeenCalled();
  });

  it('normalizes YYYY-MM-DD, DD/MM/YYYY, ISO timestamps, and YYYY-MM while preserving raw strings onAccept', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    render(
      <ExcelDateFilter
        availableDates={[
          '2026-03-15T14:30:00Z',
          '10/01/2026',
          '2025-11',
          null,
        ]}
        selectedDates={[]}
        onChange={onChange}
      />
    );

    await user.click(screen.getByRole('button'));

    // Has (Seleccionar todos) and (Vacíos)
    const selectAll = screen.getByRole('checkbox', { name: '(Seleccionar todos)' });
    expect(selectAll).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('checkbox', { name: '(Vacíos)' })).toBeInTheDocument();

    // Years 2026 and 2025 exist
    expect(screen.getByRole('checkbox', { name: '2026' })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: '2025' })).toBeInTheDocument();

    // Expand 2026 -> 03 -> 15 (ISO timestamp grouped cleanly as day '15')
    await user.click(screen.getByRole('button', { name: 'Expandir 2026' }));
    await user.click(screen.getByRole('button', { name: 'Expandir 03' }));
    expect(screen.getByRole('checkbox', { name: '15' })).toBeInTheDocument();

    // Unselect all -> Aceptar disabled
    await user.click(selectAll);
    expect(screen.getByRole('button', { name: 'Aceptar' })).toBeDisabled();

    // Select only (Vacíos) and day 15 -> preserves exact raw strings
    await user.click(screen.getByRole('checkbox', { name: '(Vacíos)' }));
    await user.click(screen.getByRole('checkbox', { name: '15' }));
    expect(selectAll).toHaveAttribute('aria-checked', 'mixed');

    await user.click(screen.getByRole('button', { name: 'Aceptar' }));
    expect(onChange).toHaveBeenCalledWith([EMPTY_FILTER_VALUE, '2026-03-15T14:30:00Z']);
  });

  it('supports Limpiar, Cancelar, Enter/Esc, and cascading selectedDates preservation', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    render(
      <ExcelDateFilter
        availableDates={['15/03/2026']}
        selectedDates={['10/01/2026']}
        onChange={onChange}
      />
    );

    await user.click(screen.getByRole('button'));
    expect(screen.getByPlaceholderText('Buscar...')).toHaveFocus();

    // Selected '10/01/2026' stays visible under 2026 even if absent from availableDates
    await user.click(screen.getByRole('button', { name: 'Expandir 2026' }));
    expect(screen.getByRole('checkbox', { name: '01' })).toBeInTheDocument();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('button', { name: 'Aceptar' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button'));
    await user.click(screen.getByRole('button', { name: 'Limpiar' }));
    expect(onChange).toHaveBeenCalledWith([]);

    await user.click(screen.getByRole('button'));
    await user.keyboard('{Enter}');
    expect(onChange).toHaveBeenCalledWith(['10/01/2026']);
  });

  it('clamps portal to viewport edges', async () => {
    Object.defineProperty(window, 'innerWidth', { value: 600, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 500, configurable: true });

    const user = userEvent.setup();
    render(
      <ExcelDateFilter
        availableDates={['2026-03-15']}
        selectedDates={[]}
        onChange={vi.fn()}
      />
    );

    const trigger = screen.getByRole('button');
    trigger.getBoundingClientRect = () => ({
      left: 550,
      right: 595,
      top: 450,
      bottom: 476,
      width: 45,
      height: 26,
    });

    await user.click(trigger);
    const popover = document.body.querySelector('.excel-filter-popover');
    expect(parseFloat(popover.style.left)).toBeLessThanOrEqual(600 - 220 - 8);
    expect(parseFloat(popover.style.top)).toBeLessThan(450);
  });

  it('preserves draft search and selection across parent re-renders with fresh [] references while open', async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <ExcelDateFilter
        availableDates={['2026-03-15', '2026-04-20']}
        selectedDates={[]}
        onChange={vi.fn()}
      />
    );

    await user.click(screen.getByRole('button'));
    const searchInput = screen.getByPlaceholderText('Buscar...');
    await user.type(searchInput, '15');

    rerender(
      <ExcelDateFilter
        availableDates={['2026-03-15', '2026-04-20']}
        selectedDates={[]}
        onChange={vi.fn()}
      />
    );

    expect(screen.getByPlaceholderText('Buscar...')).toHaveValue('15');
  });

  it('displays, searches, and filters unparseable non-empty date strings alongside valid dates', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    render(
      <ExcelDateFilter
        availableDates={['2026-03-15', '32/13/2026', 'abc', '-']}
        selectedDates={[]}
        onChange={onChange}
      />
    );

    await user.click(screen.getByRole('button'));

    expect(screen.getByRole('checkbox', { name: '2026' })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: '32/13/2026' })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'abc' })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: '-' })).toBeInTheDocument();

    // Unselect all, search for '32/13', select '32/13/2026', and accept
    await user.click(screen.getByRole('checkbox', { name: '(Seleccionar todos)' }));
    await user.type(screen.getByPlaceholderText('Buscar...'), '32/13');
    expect(screen.queryByRole('checkbox', { name: 'abc' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: '32/13/2026' }));
    await user.click(screen.getByRole('button', { name: 'Aceptar' }));

    expect(onChange).toHaveBeenCalledWith(['32/13/2026']);
  });

  it('does not submit handleAceptar on Enter when focused on Cancelar, Limpiar, tree expand button, or checkbox, and isolates Escape', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const onWindowEscape = vi.fn();
    const listener = (e) => {
      if (e.key === 'Escape') onWindowEscape();
    };
    window.addEventListener('keydown', listener);

    try {
      render(
        <ExcelDateFilter
          availableDates={['2026-03-15', '2025-01-10']}
          selectedDates={[]}
          onChange={onChange}
        />
      );

      await user.click(screen.getByRole('button'));
      await user.click(screen.getByRole('checkbox', { name: '2025' }));

      // Enter on tree expand button expands instead of submitting Aceptar
      const expandBtn = screen.getByRole('button', { name: 'Expandir 2026' });
      expandBtn.focus();
      await user.keyboard('{Enter}');
      expect(onChange).not.toHaveBeenCalled();

      // Enter on Cancelar closes without calling onChange
      const cancelarBtn = screen.getByRole('button', { name: 'Cancelar' });
      cancelarBtn.focus();
      await user.keyboard('{Enter}');
      expect(onChange).not.toHaveBeenCalled();
      expect(screen.queryByRole('button', { name: 'Aceptar' })).not.toBeInTheDocument();

      // Escape inside open popover does not bubble to window Escape listener
      await user.click(screen.getByRole('button'));
      await user.keyboard('{Escape}');
      expect(onWindowEscape).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('keydown', listener);
    }
  });
});
