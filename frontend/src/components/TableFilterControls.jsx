import React from 'react';
import { FilterX } from 'lucide-react';

export const ClearFiltersButton = ({
  activeCount = 0,
  onClear,
  label = 'Limpiar Filtros',
  className = 'btn-secondary',
  style = {},
  title = 'Limpiar todos los filtros',
  disabled,
}) => {
  return (
    <button
      type="button"
      className={className}
      onClick={onClear}
      title={title}
      disabled={disabled}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '6px',
        ...style,
      }}
    >
      <FilterX size={16} />
      <span>{label}</span>
      {activeCount > 0 && (
        <span className="filter-count-badge">({activeCount})</span>
      )}
    </button>
  );
};

export const SortIcon = ({ columnKey, sortConfig, direction }) => {
  const dir =
    direction !== undefined
      ? direction
      : sortConfig?.key === columnKey
      ? sortConfig.direction
      : null;

  return (
    <span
      aria-hidden="true"
      style={{
        marginLeft: '5px',
        opacity: dir ? 1 : 0.35,
        color: dir ? 'var(--accent-primary)' : 'inherit',
        fontSize: '0.85em',
      }}
    >
      {dir === 'asc' ? '↑' : dir === 'desc' ? '↓' : '↕'}
    </span>
  );
};
