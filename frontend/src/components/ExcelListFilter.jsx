import React, { useState, useMemo, useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Filter, Check, Minus } from 'lucide-react';
import {
  EMPTY_FILTER_VALUE,
  EMPTY_FILTER_LABEL,
  isEmptyFilterValue,
  stripAccents,
  computePopoverPosition,
} from '../utils/tableFilterUtils';

export { EMPTY_FILTER_VALUE };

const normalizeOption = (opt) =>
  isEmptyFilterValue(opt) || opt === EMPTY_FILTER_VALUE
    ? EMPTY_FILTER_VALUE
    : String(opt);

const getOptionLabel = (opt) =>
  opt === EMPTY_FILTER_VALUE ? EMPTY_FILTER_LABEL : opt;

const ExcelListFilter = ({
  availableOptions = [],
  selectedOptions = [],
  onChange,
  title = 'Filtrar...',
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [localSet, setLocalSet] = useState(() => new Set());
  const [coords, setCoords] = useState(null);

  const dropdownRef = useRef(null);
  const triggerRef = useRef(null);
  const popupRef = useRef(null);
  const searchInputRef = useRef(null);
  const wasOpenRef = useRef(false);

  const allNormalizedOptions = useMemo(() => {
    const combined = [...(availableOptions || []), ...(selectedOptions || [])];
    const unique = new Set();
    let hasEmpty = false;
    for (const item of combined) {
      const norm = normalizeOption(item);
      if (norm === EMPTY_FILTER_VALUE) {
        hasEmpty = true;
      } else {
        unique.add(norm);
      }
    }
    return hasEmpty ? [EMPTY_FILTER_VALUE, ...unique] : [...unique];
  }, [availableOptions, selectedOptions]);

  const hasCoords = Boolean(coords);

  useLayoutEffect(() => {
    if (!isOpen) {
      setCoords(null);
      return;
    }

    const updatePosition = () => {
      if (!triggerRef.current) return;
      const next = computePopoverPosition(triggerRef.current, popupRef.current, {
        minWidth: 220,
        estimatedHeight: 280,
      });
      if (!next) return;
      setCoords((prev) => {
        if (
          prev &&
          prev.top === next.top &&
          prev.left === next.left &&
          prev.width === next.width &&
          prev.placement === next.placement
        ) {
          return prev;
        }
        return next;
      });
    };

    updatePosition();
    window.addEventListener('scroll', updatePosition, true);
    window.addEventListener('resize', updatePosition);

    return () => {
      window.removeEventListener('scroll', updatePosition, true);
      window.removeEventListener('resize', updatePosition);
    };
  }, [isOpen, hasCoords]);

  useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      if (selectedOptions && selectedOptions.length > 0) {
        setLocalSet(new Set(selectedOptions.map(normalizeOption)));
      } else {
        setLocalSet(new Set(allNormalizedOptions));
      }
      setSearch('');
    }
    wasOpenRef.current = isOpen;
  }, [isOpen, selectedOptions, allNormalizedOptions]);

  useEffect(() => {
    if (isOpen && hasCoords) {
      searchInputRef.current?.focus();
    }
  }, [isOpen, hasCoords]);

  useEffect(() => {
    if (!isOpen) return;

    const handleClickOutside = (e) => {
      if (
        dropdownRef.current &&
        !dropdownRef.current.contains(e.target) &&
        (!popupRef.current || !popupRef.current.contains(e.target))
      ) {
        setIsOpen(false);
      }
    };

    const handleDocumentKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation?.();
        setIsOpen(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleDocumentKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleDocumentKeyDown);
    };
  }, [isOpen]);

  const filteredOptions = useMemo(() => {
    const searchNorm = stripAccents(search.trim());
    if (!searchNorm) return allNormalizedOptions;
    return allNormalizedOptions.filter((opt) =>
      stripAccents(getOptionLabel(opt)).includes(searchNorm)
    );
  }, [allNormalizedOptions, search]);

  const toggleOption = (option) => {
    setLocalSet((prev) => {
      const next = new Set(prev);
      if (next.has(option)) {
        next.delete(option);
      } else {
        next.add(option);
      }
      return next;
    });
  };

  const toggleAllFiltered = () => {
    const allFilteredSelected =
      filteredOptions.length > 0 && filteredOptions.every((opt) => localSet.has(opt));
    setLocalSet((prev) => {
      const next = new Set(prev);
      if (allFilteredSelected) {
        filteredOptions.forEach((opt) => next.delete(opt));
      } else {
        filteredOptions.forEach((opt) => next.add(opt));
      }
      return next;
    });
  };

  const handleAceptar = () => {
    if (localSet.size === 0) return;

    const allSelected =
      localSet.size === allNormalizedOptions.length &&
      allNormalizedOptions.every((opt) => localSet.has(opt));

    if (allSelected) {
      onChange([]);
    } else {
      onChange(Array.from(localSet));
    }
    setIsOpen(false);
  };

  const handleLimpiar = () => {
    onChange([]);
    setIsOpen(false);
  };

  const handleCancelar = () => {
    setIsOpen(false);
  };

  const handlePopupKeyDown = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      e.nativeEvent?.stopImmediatePropagation?.();
      handleCancelar();
    } else if (e.key === 'Enter') {
      const targetEl = e.target;
      const isInteractiveControl =
        targetEl?.tagName === 'BUTTON' ||
        targetEl?.getAttribute?.('role') === 'checkbox' ||
        targetEl?.getAttribute?.('role') === 'button' ||
        Boolean(targetEl?.closest?.('button, [role="button"], [role="checkbox"]'));
      if (isInteractiveControl) return;

      e.preventDefault();
      e.stopPropagation();
      if (localSet.size > 0) {
        handleAceptar();
      }
    }
  };

  const isFilterActive = Boolean(selectedOptions && selectedOptions.length > 0);
  const allFilteredSelected =
    filteredOptions.length > 0 && filteredOptions.every((opt) => localSet.has(opt));
  const someFilteredSelected =
    filteredOptions.length > 0 && filteredOptions.some((opt) => localSet.has(opt));
  const isIndeterminate = someFilteredSelected && !allFilteredSelected;

  return (
    <div
      ref={dropdownRef}
      className="excel-filter-container"
      style={{ position: 'relative', display: 'inline-block', width: '100%', boxSizing: 'border-box' }}
    >
      <button
        ref={triggerRef}
        type="button"
        className={`excel-filter-trigger ${isFilterActive ? 'active' : ''}`}
        onClick={(e) => {
          e.stopPropagation();
          setIsOpen((prev) => !prev);
        }}
        title={title}
        style={{
          width: '100%',
          marginTop: '5px',
          padding: '4px 8px',
          fontSize: '12px',
          fontWeight: 'normal',
          textTransform: 'none',
          background: isFilterActive ? 'rgba(16, 185, 129, 0.15)' : 'var(--surface-color)',
          border: `1px solid ${isFilterActive ? 'var(--accent-secondary)' : 'var(--border-color)'}`,
          borderRadius: '4px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '6px',
          cursor: 'pointer',
          boxSizing: 'border-box',
          height: '26px',
          color: 'var(--text-primary)',
        }}
      >
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: 'normal' }}>
          {isFilterActive ? `${selectedOptions.length} selec.` : 'Todos'}
        </span>
        <Filter size={12} color={isFilterActive ? 'var(--accent-secondary)' : 'currentColor'} />
      </button>

      {isOpen &&
        coords &&
        createPortal(
          <div
            ref={popupRef}
            className="excel-filter-popover"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={handlePopupKeyDown}
            style={{
              position: 'fixed',
              top: coords.top,
              left: coords.left,
              zIndex: 9999,
              background: 'var(--surface-color)',
              border: '1px solid var(--border-color)',
              borderRadius: '6px',
              padding: '8px',
              width: `${coords.width}px`,
              boxShadow: '0 4px 12px rgba(0,0,0,0.5)',
              display: 'flex',
              flexDirection: 'column',
              gap: '8px',
              color: 'var(--text-primary)',
              textAlign: 'left',
              fontWeight: 'normal',
              textTransform: 'none',
              boxSizing: 'border-box',
            }}
          >
            <input
              ref={searchInputRef}
              type="text"
              className="excel-filter-input"
              placeholder={title}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{
                padding: '6px 8px',
                fontSize: '12px',
                width: '100%',
                boxSizing: 'border-box',
                borderRadius: '4px',
                border: '1px solid var(--border-color)',
                background: 'rgba(255,255,255,0.05)',
                color: 'var(--text-primary)',
              }}
            />

            <div style={{ maxHeight: '200px', overflowY: 'auto', fontSize: '13px' }}>
              {filteredOptions.length > 0 && (
                <div
                  role="checkbox"
                  aria-checked={allFilteredSelected ? true : isIndeterminate ? 'mixed' : false}
                  aria-label="(Seleccionar todos)"
                  tabIndex={0}
                  onClick={toggleAllFiltered}
                  onKeyDown={(e) => {
                    if (e.key === ' ') {
                      e.preventDefault();
                      toggleAllFiltered();
                    }
                  }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    padding: '4px 0',
                    gap: '6px',
                    borderBottom: '1px solid var(--border-color)',
                    marginBottom: '4px',
                    cursor: 'pointer',
                    userSelect: 'none',
                  }}
                >
                  <div
                    style={{
                      width: '14px',
                      height: '14px',
                      border: `1px solid ${allFilteredSelected || isIndeterminate ? 'var(--accent-primary)' : 'var(--border-color)'}`,
                      borderRadius: '3px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      background:
                        allFilteredSelected || isIndeterminate ? 'var(--accent-primary)' : 'transparent',
                      flexShrink: 0,
                    }}
                  >
                    {allFilteredSelected && <Check size={10} color="white" />}
                    {isIndeterminate && <Minus size={10} color="white" />}
                  </div>
                  <span style={{ fontWeight: 'bold' }}>(Seleccionar todos)</span>
                </div>
              )}

              {filteredOptions.map((opt) => {
                const isChecked = localSet.has(opt);
                const label = getOptionLabel(opt);
                return (
                  <div
                    key={opt}
                    role="checkbox"
                    aria-checked={isChecked}
                    aria-label={label}
                    tabIndex={0}
                    onClick={() => toggleOption(opt)}
                    onKeyDown={(e) => {
                      if (e.key === ' ') {
                        e.preventDefault();
                        toggleOption(opt);
                      }
                    }}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      padding: '3px 0',
                      gap: '6px',
                      cursor: 'pointer',
                      userSelect: 'none',
                    }}
                  >
                    <div
                      style={{
                        width: '14px',
                        height: '14px',
                        border: `1px solid ${isChecked ? 'var(--accent-primary)' : 'var(--border-color)'}`,
                        borderRadius: '3px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        background: isChecked ? 'var(--accent-primary)' : 'transparent',
                        flexShrink: 0,
                      }}
                    >
                      {isChecked && <Check size={10} color="white" />}
                    </div>
                    <span
                      style={{
                        fontStyle: opt === EMPTY_FILTER_VALUE ? 'italic' : 'normal',
                        color: opt === EMPTY_FILTER_VALUE ? 'var(--text-secondary)' : 'inherit',
                      }}
                    >
                      {label}
                    </span>
                  </div>
                );
              })}

              {filteredOptions.length === 0 && (
                <div style={{ padding: '8px', textAlign: 'center', opacity: 0.5, fontSize: '12px' }}>
                  Sin resultados
                </div>
              )}
            </div>

            <div style={{ display: 'flex', gap: '6px', justifyContent: 'space-between', marginTop: '4px' }}>
              <button
                type="button"
                onClick={handleLimpiar}
                style={{
                  padding: '4px 8px',
                  fontSize: '12px',
                  background: 'transparent',
                  border: 'none',
                  color: 'var(--error)',
                  cursor: 'pointer',
                  borderRadius: '4px',
                  fontWeight: 'bold',
                }}
              >
                Limpiar
              </button>
              <div style={{ display: 'flex', gap: '6px' }}>
                <button
                  type="button"
                  onClick={handleCancelar}
                  style={{
                    padding: '4px 8px',
                    fontSize: '12px',
                    background: 'transparent',
                    border: '1px solid var(--border-color)',
                    color: 'var(--text-primary)',
                    cursor: 'pointer',
                    borderRadius: '4px',
                  }}
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={localSet.size === 0}
                  onClick={handleAceptar}
                  style={{
                    padding: '4px 8px',
                    fontSize: '12px',
                    background: 'var(--accent-primary)',
                    border: 'none',
                    color: 'white',
                    borderRadius: '4px',
                    cursor: localSet.size === 0 ? 'not-allowed' : 'pointer',
                    opacity: localSet.size === 0 ? 0.5 : 1,
                  }}
                >
                  Aceptar
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};

export default ExcelListFilter;
