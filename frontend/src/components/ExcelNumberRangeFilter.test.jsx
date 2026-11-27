import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ExcelNumberRangeFilter from './ExcelNumberRangeFilter';

describe('ExcelNumberRangeFilter', () => {
  it('renders unified 26px trigger with Filter icon (no down triangle) and stops propagation', () => {
    const onParentClick = vi.fn();
    render(
      <div onClick={onParentClick}>
        <ExcelNumberRangeFilter
          selectedRange={{ min: 100, max: 500 }}
          onChange={vi.fn()}
        />
      </div>
    );

    const trigger = screen.getByRole('button');
    expect(trigger).toHaveStyle({ height: '26px' });
    expect(trigger).toHaveTextContent('Rango: 100 a 500');
    expect(trigger).not.toHaveTextContent('▼');
    expect(trigger.querySelector('svg')).toBeInTheDocument();

    fireEvent.click(trigger);
    expect(onParentClick).not.toHaveBeenCalled();
  });

  it('commits min/max on Aceptar and Enter, discards on Cancelar and Esc, clears on Limpiar', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    render(
      <ExcelNumberRangeFilter
        selectedRange={{ min: undefined, max: undefined }}
        onChange={onChange}
      />
    );

    await user.click(screen.getByRole('button'));
    const minInput = screen.getByPlaceholderText('Min...');
    const maxInput = screen.getByPlaceholderText('Max...');
    expect(minInput).toHaveFocus();

    await user.type(minInput, '10.5');
    await user.type(maxInput, '250');

    // Esc cancels without committing
    await user.keyboard('{Escape}');
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.queryByPlaceholderText('Min...')).not.toBeInTheDocument();

    // Reopen, enter range, and press Enter -> Aceptar
    await user.click(screen.getByRole('button'));
    await user.type(screen.getByPlaceholderText('Min...'), '0');
    await user.type(screen.getByPlaceholderText('Max...'), '999.95');
    await user.keyboard('{Enter}');
    expect(onChange).toHaveBeenCalledWith({ min: 0, max: 999.95 });

    // Cancelar closes without calling onChange
    onChange.mockClear();
    await user.click(screen.getByRole('button'));
    await user.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(onChange).not.toHaveBeenCalled();

    // Limpiar resets min/max to undefined
    await user.click(screen.getByRole('button'));
    await user.click(screen.getByRole('button', { name: 'Limpiar' }));
    expect(onChange).toHaveBeenCalledWith({ min: undefined, max: undefined });
  });

  it('preserves draft min/max values across parent re-renders with fresh {} references while open', async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <ExcelNumberRangeFilter selectedRange={{}} onChange={vi.fn()} />
    );

    await user.click(screen.getByRole('button'));
    await user.type(screen.getByPlaceholderText('Min...'), '500');
    await user.type(screen.getByPlaceholderText('Max...'), '900');

    rerender(<ExcelNumberRangeFilter selectedRange={{}} onChange={vi.fn()} />);

    expect(screen.getByPlaceholderText('Min...')).toHaveValue(500);
    expect(screen.getByPlaceholderText('Max...')).toHaveValue(900);
  });

  it('does not trigger handleAceptar on Enter when focused on Cancelar or Limpiar and isolates Escape', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const onWindowEscape = vi.fn();
    const listener = (e) => {
      if (e.key === 'Escape') onWindowEscape();
    };
    window.addEventListener('keydown', listener);

    try {
      render(<ExcelNumberRangeFilter selectedRange={{}} onChange={onChange} />);

      await user.click(screen.getByRole('button'));
      await user.type(screen.getByPlaceholderText('Min...'), '123');

      const cancelarBtn = screen.getByRole('button', { name: 'Cancelar' });
      cancelarBtn.focus();
      await user.keyboard('{Enter}');
      expect(onChange).not.toHaveBeenCalled();
      expect(screen.queryByPlaceholderText('Min...')).not.toBeInTheDocument();

      await user.click(screen.getByRole('button'));
      await user.type(screen.getByPlaceholderText('Min...'), '456');
      const limpiarBtn = screen.getByRole('button', { name: 'Limpiar' });
      limpiarBtn.focus();
      await user.keyboard('{Enter}');
      expect(onChange).toHaveBeenCalledWith({ min: undefined, max: undefined });

      await user.click(screen.getByRole('button'));
      await user.keyboard('{Escape}');
      expect(onWindowEscape).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('keydown', listener);
    }
  });
});
