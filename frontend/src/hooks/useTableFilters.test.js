import { renderHook, act } from '@testing-library/react';
import useTableFilters, { EMPTY_FILTER_VALUE } from './useTableFilters';
import {
  isEmptyFilterValue,
  normalizeDateToISO,
  parseNumberValue,
  computePopoverPosition,
} from '../utils/tableFilterUtils';

describe('tableFilterUtils', () => {
  it('detects empty filter values including optional dash mode', () => {
    expect(isEmptyFilterValue(null)).toBe(true);
    expect(isEmptyFilterValue(undefined)).toBe(true);
    expect(isEmptyFilterValue('')).toBe(true);
    expect(isEmptyFilterValue('   ')).toBe(true);
    expect(isEmptyFilterValue(Number.NaN)).toBe(true);
    expect(isEmptyFilterValue(0)).toBe(false);
    expect(isEmptyFilterValue('-')).toBe(false);
    expect(isEmptyFilterValue('-', { treatDashAsEmpty: true })).toBe(true);
  });

  it('normalizes dates across YYYY-MM-DD, ISO timestamps, DD/MM/YYYY, YYYY/MM/DD, DD-MM-YYYY, YYYY-MM, and Date', () => {
    expect(normalizeDateToISO('2026-03-15')).toBe('2026-03-15');
    expect(normalizeDateToISO('2026-03-15T14:30:00Z')).toBe('2026-03-15');
    expect(normalizeDateToISO('2026-03-15 09:15:00')).toBe('2026-03-15');
    expect(normalizeDateToISO('15/03/2026')).toBe('2026-03-15');
    expect(normalizeDateToISO('5/3/2026 10:30')).toBe('2026-03-05');
    expect(normalizeDateToISO('2026/03/15')).toBe('2026-03-15');
    expect(normalizeDateToISO('15-03-2026')).toBe('2026-03-15');
    expect(normalizeDateToISO('2025-03')).toBe('2025-03');
    expect(normalizeDateToISO(new Date(2026, 2, 15))).toBe('2026-03-15');
    expect(normalizeDateToISO('31/02/2026')).toBeNull();
    expect(normalizeDateToISO('invalid')).toBeNull();
    expect(normalizeDateToISO('')).toBeNull();
  });

  it('parses plain numbers and es-AR currency/thousand formatted strings', () => {
    expect(parseNumberValue(0)).toBe(0);
    expect(parseNumberValue(-42.5)).toBe(-42.5);
    expect(parseNumberValue('1234.56')).toBe(1234.56);
    expect(parseNumberValue('1,234.56')).toBe(1234.56);
    expect(parseNumberValue('$ 1.234,56')).toBe(1234.56);
    expect(parseNumberValue('-$ 2.500,75')).toBe(-2500.75);
    expect(parseNumberValue('ARS 1.000.000')).toBe(1000000);
    expect(parseNumberValue('')).toBeNull();
    expect(parseNumberValue('-')).toBeNull();
    expect(parseNumberValue('abc')).toBeNull();
    expect(parseNumberValue('1..2')).toBeNull();
    expect(parseNumberValue('1,,2')).toBeNull();
    expect(parseNumberValue('..5')).toBeNull();
    expect(parseNumberValue('1.2.3')).toBeNull();
    expect(parseNumberValue('1,2,3')).toBeNull();
  });

  it('computes viewport-clamped popover positions (vertical flip + horizontal edge clamping)', () => {
    Object.defineProperty(window, 'innerWidth', { value: 1000, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 600, configurable: true });

    const rightBottomTrigger = {
      getBoundingClientRect: () => ({ left: 920, right: 990, top: 520, bottom: 546, width: 70 }),
    };
    const pos = computePopoverPosition(rightBottomTrigger, null, {
      minWidth: 220,
      estimatedHeight: 280,
      padding: 8,
      offset: 4,
    });
    expect(pos.placement).toBe('top');
    expect(pos.left).toBe(1000 - 220 - 8);
    expect(pos.top).toBe(520 - 280 - 4);
  });
});

describe('useTableFilters', () => {
  const sampleData = [
    { id: 1, estado: 'Activo', nombre: 'Ana Pérez', fecha: '2026-03-15T10:00:00Z', monto: 1500, detalle: { grupo: 'A' } },
    { id: 2, estado: 'Pendiente', nombre: 'Luis Gómez', fecha: '10/01/2026', monto: '$ 2.300,50', detalle: { grupo: 'B' } },
    { id: 3, estado: 'Activo', nombre: '', fecha: null, monto: 500, detalle: { grupo: 'A' } },
    { id: 4, estado: null, nombre: 'Carlos Díaz', fecha: '2026-02-20', monto: 0, detalle: { grupo: 'C' } },
    { id: 5, estado: 'Cancelado', nombre: 'Beatriz', fecha: '2026-04-01', monto: null, detalle: { grupo: 'B' } },
  ];

  const columns = [
    { key: 'id', type: 'list' },
    { key: 'estado', type: 'list' },
    { key: 'nombre', type: 'text' },
    { key: 'fecha', type: 'date' },
    { key: 'monto', type: 'number' },
    { key: 'grupo', type: 'list', accessor: (row) => row.detalle?.grupo },
  ];

  it('filters across list, text, date, number, custom accessors, and (Vacíos)', () => {
    const { result } = renderHook(() => useTableFilters(sampleData, columns));

    expect(result.current.filteredData).toHaveLength(5);
    expect(result.current.activeFilterCount).toBe(0);

    // List filter including numeric ID string coercion
    act(() => {
      result.current.setFilter('id', ['1', '3']);
    });
    expect(result.current.filteredData.map((r) => r.id)).toEqual([1, 3]);
    expect(result.current.activeFilterCount).toBe(1);

    // Clear and test (Vacíos) on list, text, and date
    act(() => {
      result.current.clearAllFilters();
    });
    expect(result.current.activeFilterCount).toBe(0);

    act(() => {
      result.current.setFilter('estado', [EMPTY_FILTER_VALUE]);
    });
    expect(result.current.filteredData.map((r) => r.id)).toEqual([4]);

    act(() => {
      result.current.clearFilter('estado');
      result.current.setFilter('nombre', EMPTY_FILTER_VALUE);
    });
    expect(result.current.filteredData.map((r) => r.id)).toEqual([3]);

    act(() => {
      result.current.clearFilter('nombre');
      result.current.setFilter('fecha', ['2026-01-10', EMPTY_FILTER_VALUE]);
    });
    expect(result.current.filteredData.map((r) => r.id)).toEqual([2, 3]);

    // Number range filter including 0 and es-AR currency strings
    act(() => {
      result.current.clearAllFilters();
      result.current.setFilter('monto', { min: 0, max: 1500 });
    });
    expect(result.current.filteredData.map((r) => r.id)).toEqual([1, 3, 4]);

    // Custom accessor filter
    act(() => {
      result.current.clearAllFilters();
      result.current.setFilter('grupo', ['B']);
      result.current.setFilter('nombre', 'luis');
    });
    expect(result.current.filteredData.map((r) => r.id)).toEqual([2]);
    expect(result.current.activeFilterCount).toBe(2);
    expect(result.current.isFilterActive('grupo')).toBe(true);
    expect(result.current.isFilterActive('estado')).toBe(false);
  });

  it('computes leave-one-out cascading options while keeping own selected options visible', () => {
    const { result } = renderHook(() => useTableFilters(sampleData, columns));

    // Filter estado = 'Activo' -> available 'grupo' narrows to ['A'], 'fecha' narrows to ['__EMPTY__', '2026-03-15']
    act(() => {
      result.current.setFilter('estado', ['Activo']);
    });
    expect(result.current.availableOptions.grupo).toEqual(['A']);
    expect(result.current.availableOptions.fecha).toEqual([EMPTY_FILTER_VALUE, '2026-03-15']);
    expect(result.current.hasEmptyOptions.nombre).toBe(true);

    // Now select 'B' in 'grupo' too -> filtering narrows rows, yet 'B' remains visible in availableOptions.grupo
    // AND filtering by grupo=['B'] narrows availableOptions.estado, while 'Activo' stays visible in estado!
    act(() => {
      result.current.setFilter('grupo', ['B']);
    });
    expect(result.current.filteredData).toEqual([]);
    expect(result.current.availableOptions.estado).toContain('Activo');
    expect(result.current.availableOptions.estado).toContain('Pendiente');
    expect(result.current.availableOptions.estado).toContain('Cancelado');
    expect(result.current.availableOptions.grupo).toContain('A');
    expect(result.current.availableOptions.grupo).toContain('B');
  });

  it('sorts tri-state across numeric, date, and locale string with empty values always last', () => {
    const { result } = renderHook(() => useTableFilters(sampleData, columns));

    // Numeric sort: asc -> desc -> null
    act(() => {
      result.current.toggleSort('monto');
    });
    expect(result.current.getSortDirection('monto')).toBe('asc');
    // 0 (id 4), 500 (id 3), 1500 (id 1), 2300.5 (id 2), null (id 5 last)
    expect(result.current.sortedData.map((r) => r.id)).toEqual([4, 3, 1, 2, 5]);

    act(() => {
      result.current.toggleSort('monto');
    });
    expect(result.current.getSortDirection('monto')).toBe('desc');
    // 2300.5 (id 2), 1500 (id 1), 500 (id 3), 0 (id 4), null (id 5 STILL last)
    expect(result.current.sortedData.map((r) => r.id)).toEqual([2, 1, 3, 4, 5]);

    act(() => {
      result.current.toggleSort('monto');
    });
    expect(result.current.getSortDirection('monto')).toBeNull();
    expect(result.current.sortedData.map((r) => r.id)).toEqual([1, 2, 3, 4, 5]);

    // Date sort: asc (id 2: 2026-01-10, id 4: 2026-02-20, id 1: 2026-03-15, id 5: 2026-04-01, id 3: null last)
    act(() => {
      result.current.toggleSort('fecha');
    });
    expect(result.current.sortedData.map((r) => r.id)).toEqual([2, 4, 1, 5, 3]);
  });

  it('supports custom sortAccessor and filterAccessor independently', () => {
    const rows = [
      { id: 1, label: 'Zeta', rank: 1 },
      { id: 2, label: 'Alfa', rank: 2 },
    ];
    const customCols = [
      {
        key: 'label',
        type: 'text',
        filterAccessor: (r) => r.label,
        sortAccessor: (r) => r.rank,
      },
    ];
    const { result } = renderHook(() => useTableFilters(rows, customCols));

    act(() => {
      result.current.toggleSort('label');
    });
    expect(result.current.sortedData.map((r) => r.id)).toEqual([1, 2]);

    act(() => {
      result.current.setFilter('label', 'alfa');
    });
    expect(result.current.filteredData.map((r) => r.id)).toEqual([2]);
  });

  it('performs accent-insensitive text filtering', () => {
    const rows = [
      { id: 1, nombre: 'Juan Martínez', tipo: 'Crédito Común' },
      { id: 2, nombre: 'María López', tipo: 'Débito' },
    ];
    const cols = [
      { key: 'nombre', type: 'text' },
      { key: 'tipo', type: 'text' },
    ];
    const { result } = renderHook(() => useTableFilters(rows, cols));

    act(() => {
      result.current.setFilter('nombre', 'martinez');
    });
    expect(result.current.filteredData.map((r) => r.nombre)).toEqual(['Juan Martínez']);

    act(() => {
      result.current.clearAllFilters();
      result.current.setFilter('tipo', 'credito');
    });
    expect(result.current.filteredData.map((r) => r.id)).toEqual([1]);
  });
});
