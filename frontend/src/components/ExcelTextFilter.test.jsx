import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ExcelTextFilter, { EMPTY_FILTER_VALUE } from './ExcelTextFilter';
import { ClearFiltersButton, SortIcon } from './TableFilterControls';

describe('ExcelTextFilter', () => {
  it('renders unified 26px trigger with Filter icon and supports Limpiar/Cancelar/Aceptar, Enter/Esc, and (Vacíos)', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const onParentClick = vi.fn();

    render(
      <div onClick={onParentClick}>
        <ExcelTextFilter
          value=""
          onChange={onChange}
          placeholder="Buscar CUIL..."
          hasEmpty={true}
        />
      </div>
    );

    const trigger = screen.getByRole('button');
    expect(trigger).toHaveStyle({ height: '26px' });
    expect(trigger).toHaveTextContent('Todos');
    expect(trigger.querySelector('svg')).toBeInTheDocument();

    fireEvent.click(trigger);
    expect(onParentClick).not.toHaveBeenCalled();

    const input = screen.getByPlaceholderText('Buscar CUIL...');
    expect(input).toHaveFocus();

    await user.type(input, '20-30405060-7');
    await user.keyboard('{Escape}');
    expect(onChange).not.toHaveBeenCalled();

    await user.click(trigger);
    await user.type(screen.getByPlaceholderText('Buscar CUIL...'), '  20-123  ');
    await user.keyboard('{Enter}');
    expect(onChange).toHaveBeenCalledWith('20-123');

    // (Vacíos) mode
    onChange.mockClear();
    await user.click(trigger);
    await user.click(screen.getByRole('checkbox', { name: '(Vacíos)' }));
    await user.click(screen.getByRole('button', { name: 'Aceptar' }));
    expect(onChange).toHaveBeenCalledWith(EMPTY_FILTER_VALUE);

    // Limpiar
    onChange.mockClear();
    await user.click(trigger);
    await user.click(screen.getByRole('button', { name: 'Limpiar' }));
    expect(onChange).toHaveBeenCalledWith('');
  });

  it('preserves draft text across parent re-renders while open and handles Enter on buttons/Escape isolation', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const onWindowEscape = vi.fn();
    const listener = (e) => {
      if (e.key === 'Escape') onWindowEscape();
    };
    window.addEventListener('keydown', listener);

    try {
      const { rerender } = render(
        <ExcelTextFilter value="" onChange={onChange} placeholder="Buscar..." hasEmpty={true} />
      );

      await user.click(screen.getByRole('button'));
      await user.type(screen.getByPlaceholderText('Buscar...'), 'borrador');

      rerender(
        <ExcelTextFilter value="" onChange={onChange} placeholder="Buscar..." hasEmpty={true} />
      );
      expect(screen.getByPlaceholderText('Buscar...')).toHaveValue('borrador');

      // Enter on Cancelar cancels without submitting
      const cancelarBtn = screen.getByRole('button', { name: 'Cancelar' });
      cancelarBtn.focus();
      await user.keyboard('{Enter}');
      expect(onChange).not.toHaveBeenCalled();
      expect(screen.queryByPlaceholderText('Buscar...')).not.toBeInTheDocument();

      // Escape isolates from window listener
      await user.click(screen.getByRole('button'));
      await user.keyboard('{Escape}');
      expect(onWindowEscape).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('keydown', listener);
    }
  });
});

describe('TableFilterControls', () => {
  it('renders ClearFiltersButton with active count badge only when activeCount > 0', async () => {
    const user = userEvent.setup();
    const onClear = vi.fn();

    const { rerender } = render(
      <ClearFiltersButton activeCount={0} onClear={onClear} />
    );
    expect(screen.getByRole('button', { name: /Limpiar Filtros/i })).toBeInTheDocument();
    expect(screen.queryByText('(0)')).not.toBeInTheDocument();

    rerender(<ClearFiltersButton activeCount={3} onClear={onClear} />);
    expect(screen.getByText('(3)')).toBeInTheDocument();

    await user.click(screen.getByRole('button'));
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it('renders SortIcon indicators ↕, ↑, ↓ correctly', () => {
    const { rerender } = render(
      <SortIcon columnKey="monto" sortConfig={{ key: 'fecha', direction: 'asc' }} />
    );
    expect(screen.getByText('↕')).toBeInTheDocument();

    rerender(
      <SortIcon columnKey="monto" sortConfig={{ key: 'monto', direction: 'asc' }} />
    );
    expect(screen.getByText('↑')).toBeInTheDocument();

    rerender(
      <SortIcon columnKey="monto" sortConfig={{ key: 'monto', direction: 'desc' }} />
    );
    expect(screen.getByText('↓')).toBeInTheDocument();
  });
});
