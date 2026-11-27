import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ExcelListFilter, { EMPTY_FILTER_VALUE } from './ExcelListFilter';

describe('ExcelListFilter', () => {
  it('renders unified 26px button trigger with Filter icon and prevents parent click propagation', () => {
    const onParentClick = vi.fn();
    render(
      <div onClick={onParentClick}>
        <ExcelListFilter
          availableOptions={['Activo', 'Pendiente']}
          selectedOptions={['Activo']}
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

  it('supports (Seleccionar todos) indeterminate state, search, and disables Aceptar when 0 checked', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    render(
      <ExcelListFilter
        availableOptions={['Activo', 'Pendiente', 'Cancelado']}
        selectedOptions={[]}
        onChange={onChange}
      />
    );

    await user.click(screen.getByRole('button'));

    const selectAll = screen.getByRole('checkbox', { name: '(Seleccionar todos)' });
    expect(selectAll).toHaveAttribute('aria-checked', 'true');

    // Uncheck one -> indeterminate
    await user.click(screen.getByRole('checkbox', { name: 'Cancelado' }));
    expect(selectAll).toHaveAttribute('aria-checked', 'mixed');

    // Uncheck all via (Seleccionar todos) -> Aceptar disabled
    await user.click(selectAll); // selects all filtered
    expect(selectAll).toHaveAttribute('aria-checked', 'true');
    await user.click(selectAll); // unselects all
    expect(selectAll).toHaveAttribute('aria-checked', 'false');

    const aceptarBtn = screen.getByRole('button', { name: 'Aceptar' });
    expect(aceptarBtn).toBeDisabled();

    // Enter does not submit when 0 checked
    await user.keyboard('{Enter}');
    expect(onChange).not.toHaveBeenCalled();

    // Check one, focus search input, and press Enter -> commits selection
    await user.click(screen.getByRole('checkbox', { name: 'Activo' }));
    expect(aceptarBtn).not.toBeDisabled();
    screen.getByPlaceholderText('Filtrar...').focus();
    await user.keyboard('{Enter}');
    expect(onChange).toHaveBeenCalledWith(['Activo']);
  });

  it('handles (Vacíos) sentinel for null/undefined/empty values and accent-insensitive search', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    render(
      <ExcelListFilter
        availableOptions={[null, '', 'Activo', 'Pendiente']}
        selectedOptions={[]}
        onChange={onChange}
      />
    );

    await user.click(screen.getByRole('button'));
    const searchInput = screen.getByPlaceholderText('Filtrar...');
    expect(searchInput).toHaveFocus();

    // Uncheck all first, then search for "vacios" and select only (Vacíos)
    await user.click(screen.getByRole('checkbox', { name: '(Seleccionar todos)' }));

    await user.type(searchInput, 'vacios');
    expect(screen.getByRole('checkbox', { name: '(Vacíos)' })).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: 'Activo' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('checkbox', { name: '(Vacíos)' }));

    await user.click(screen.getByRole('button', { name: 'Aceptar' }));
    expect(onChange).toHaveBeenCalledWith([EMPTY_FILTER_VALUE]);
  });

  it('supports Limpiar, Cancelar, Esc, and preserves selectedOptions during cascade', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    render(
      <ExcelListFilter
        availableOptions={['Activo']}
        selectedOptions={['Pendiente']}
        onChange={onChange}
      />
    );

    await user.click(screen.getByRole('button'));
    expect(screen.getByRole('checkbox', { name: 'Pendiente' })).toBeInTheDocument();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('button', { name: 'Aceptar' })).not.toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button'));
    await user.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(screen.queryByRole('button', { name: 'Aceptar' })).not.toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button'));
    await user.click(screen.getByRole('button', { name: 'Limpiar' }));
    expect(onChange).toHaveBeenCalledWith([]);
  });

  it('clamps portal position horizontally and flips vertically near viewport edges', async () => {
    Object.defineProperty(window, 'innerWidth', { value: 800, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 500, configurable: true });

    const user = userEvent.setup();
    render(
      <ExcelListFilter
        availableOptions={['A', 'B']}
        selectedOptions={[]}
        onChange={vi.fn()}
      />
    );

    const trigger = screen.getByRole('button');
    trigger.getBoundingClientRect = () => ({
      left: 740,
      right: 790,
      top: 440,
      bottom: 466,
      width: 50,
      height: 26,
    });

    await user.click(trigger);
    const popover = document.body.querySelector('.excel-filter-popover');
    expect(popover).not.toBeNull();
    const left = parseFloat(popover.style.left);
    const top = parseFloat(popover.style.top);
    expect(left).toBeLessThanOrEqual(800 - 220 - 8);
    expect(top).toBeLessThan(440);
  });

  it('preserves draft search and selection across parent re-renders with fresh [] references while open', async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <ExcelListFilter
        availableOptions={['Activo', 'Pendiente', 'Moroso']}
        selectedOptions={[]}
        onChange={vi.fn()}
      />
    );

    await user.click(screen.getByRole('button'));
    const searchInput = screen.getByPlaceholderText('Filtrar...');
    await user.type(searchInput, 'Mor');
    await user.click(screen.getByRole('checkbox', { name: 'Moroso' }));
    expect(screen.getByRole('checkbox', { name: 'Moroso' })).toHaveAttribute('aria-checked', 'false');

    // Simulate parent re-render allocating fresh array literals
    rerender(
      <ExcelListFilter
        availableOptions={['Activo', 'Pendiente', 'Moroso']}
        selectedOptions={[]}
        onChange={vi.fn()}
      />
    );

    expect(screen.getByPlaceholderText('Filtrar...')).toHaveValue('Mor');
    expect(screen.getByRole('checkbox', { name: 'Moroso' })).toHaveAttribute('aria-checked', 'false');
  });

  it('does not trigger handleAceptar when pressing Enter on Cancelar, Limpiar, or checkboxes, and isolates Escape from window listeners', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const onWindowEscape = vi.fn();
    const listener = (e) => {
      if (e.key === 'Escape') onWindowEscape();
    };
    window.addEventListener('keydown', listener);

    try {
      render(
        <ExcelListFilter
          availableOptions={['A', 'B']}
          selectedOptions={[]}
          onChange={onChange}
        />
      );

      await user.click(screen.getByRole('button'));
      await user.click(screen.getByRole('checkbox', { name: 'A' }));

      // Enter on checkbox does NOT call handleAceptar
      const checkboxB = screen.getByRole('checkbox', { name: 'B' });
      checkboxB.focus();
      await user.keyboard('{Enter}');
      expect(onChange).not.toHaveBeenCalled();

      // Enter on Cancelar cancels without calling onChange
      const cancelarBtn = screen.getByRole('button', { name: 'Cancelar' });
      cancelarBtn.focus();
      await user.keyboard('{Enter}');
      expect(onChange).not.toHaveBeenCalled();
      expect(screen.queryByRole('button', { name: 'Aceptar' })).not.toBeInTheDocument();

      // Enter on Limpiar executes Limpiar (calls onChange([]), not ['B'])
      await user.click(screen.getByRole('button'));
      await user.click(screen.getByRole('checkbox', { name: 'A' }));
      const limpiarBtn = screen.getByRole('button', { name: 'Limpiar' });
      limpiarBtn.focus();
      await user.keyboard('{Enter}');
      expect(onChange).toHaveBeenCalledWith([]);

      // Escape inside open popover does not propagate to window Escape listener
      await user.click(screen.getByRole('button'));
      await user.keyboard('{Escape}');
      expect(screen.queryByRole('button', { name: 'Aceptar' })).not.toBeInTheDocument();
      expect(onWindowEscape).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('keydown', listener);
    }
  });
});
