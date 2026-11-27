import React, { useState, useMemo, useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { ChevronRight, ChevronDown, Filter, Check, Minus } from 'lucide-react';
import {
  EMPTY_FILTER_VALUE,
  EMPTY_FILTER_LABEL,
  isEmptyFilterValue,
  normalizeDateToISO,
  stripAccents,
  computePopoverPosition,
} from '../utils/tableFilterUtils';

export { EMPTY_FILTER_VALUE };

const normalizeRawDateValue = (d) => {
  if (isEmptyFilterValue(d) || d === EMPTY_FILTER_VALUE) return EMPTY_FILTER_VALUE;
  if (d instanceof Date) return normalizeDateToISO(d);
  return String(d).trim();
};

const ExcelDateFilter = ({
  availableDates = [],
  selectedDates = [],
  onChange,
  title = 'Buscar...',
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

  const { hasEmptyOption, dateItems, unparsedOptions, allRawOptions } = useMemo(() => {
    const combined = [...(availableDates || []), ...(selectedDates || [])];
    let hasEmpty = false;
    const seenRaw = new Set();
    const items = [];
    const unparsed = [];

    for (const d of combined) {
      if (isEmptyFilterValue(d) || d === EMPTY_FILTER_VALUE) {
        hasEmpty = true;
        continue;
      }
      const raw = d instanceof Date ? normalizeDateToISO(d) : String(d).trim();
      if (!raw || seenRaw.has(raw)) continue;
      seenRaw.add(raw);
      const iso = normalizeDateToISO(raw);
      if (!iso) {
        unparsed.push(raw);
        continue;
      }
      items.push({ raw, iso });
    }

    const allRaw = [
      ...(hasEmpty ? [EMPTY_FILTER_VALUE] : []),
      ...items.map((i) => i.raw),
      ...unparsed,
    ];

    return {
      hasEmptyOption: hasEmpty,
      dateItems: items,
      unparsedOptions: unparsed,
      allRawOptions: allRaw,
    };
  }, [availableDates, selectedDates]);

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
        estimatedHeight: 300,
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
      if (selectedDates && selectedDates.length > 0) {
        const normalizedSelected = selectedDates
          .map(normalizeRawDateValue)
          .filter(Boolean);
        setLocalSet(new Set(normalizedSelected));
      } else {
        setLocalSet(new Set(allRawOptions));
      }
      setSearch('');
    }
    wasOpenRef.current = isOpen;
  }, [isOpen, selectedDates, allRawOptions]);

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

  const { hierarchy, showEmptyOption, visibleUnparsedOptions, visibleOptions } = useMemo(() => {
    const searchNorm = stripAccents(search.trim());
    const showEmpty =
      hasEmptyOption &&
      (!searchNorm || stripAccents(EMPTY_FILTER_LABEL).includes(searchNorm));

    const h = {};
    const visibleDates = [];

    for (const { raw, iso } of dateItems) {
      if (searchNorm) {
        const parts = iso.split('-');
        const ddmmyyyy =
          parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : '';
        const matches =
          stripAccents(raw).includes(searchNorm) ||
          stripAccents(iso).includes(searchNorm) ||
          (ddmmyyyy && stripAccents(ddmmyyyy).includes(searchNorm));
        if (!matches) continue;
      }

      const [year, month, day] = iso.split('-');
      if (!year || !month) continue;

      visibleDates.push(raw);

      if (!h[year]) h[year] = { dates: [], months: {} };
      h[year].dates.push(raw);

      if (!h[year].months[month]) {
        h[year].months[month] = { dates: [], days: {} };
      }
      h[year].months[month].dates.push(raw);

      if (day) {
        if (!h[year].months[month].days[day]) {
          h[year].months[month].days[day] = [];
        }
        h[year].months[month].days[day].push(raw);
      }
    }

    const visibleUnparsed = searchNorm
      ? unparsedOptions.filter((raw) => stripAccents(raw).includes(searchNorm))
      : unparsedOptions;

    const visible = [
      ...(showEmpty ? [EMPTY_FILTER_VALUE] : []),
      ...visibleDates,
      ...visibleUnparsed,
    ];

    return {
      hierarchy: h,
      showEmptyOption: showEmpty,
      visibleUnparsedOptions: visibleUnparsed,
      visibleOptions: visible,
    };
  }, [dateItems, unparsedOptions, hasEmptyOption, search]);

  const toggleOption = (val) => {
    setLocalSet((prev) => {
      const next = new Set(prev);
      if (next.has(val)) {
        next.delete(val);
      } else {
        next.add(val);
      }
      return next;
    });
  };

  const toggleAllFiltered = () => {
    const allSelected =
      visibleOptions.length > 0 && visibleOptions.every((v) => localSet.has(v));
    setLocalSet((prev) => {
      const next = new Set(prev);
      if (allSelected) {
        visibleOptions.forEach((v) => next.delete(v));
      } else {
        visibleOptions.forEach((v) => next.add(v));
      }
      return next;
    });
  };

  const toggleYear = (year) => {
    const yearDates = hierarchy[year].dates;
    const allSelected = yearDates.every((d) => localSet.has(d));
    setLocalSet((prev) => {
      const next = new Set(prev);
      if (allSelected) {
        yearDates.forEach((d) => next.delete(d));
      } else {
        yearDates.forEach((d) => next.add(d));
      }
      return next;
    });
  };

  const toggleMonth = (year, month) => {
    const monthDates = hierarchy[year].months[month].dates;
    const allSelected = monthDates.every((d) => localSet.has(d));
    setLocalSet((prev) => {
      const next = new Set(prev);
      if (allSelected) {
        monthDates.forEach((d) => next.delete(d));
      } else {
        monthDates.forEach((d) => next.add(d));
      }
      return next;
    });
  };

  const toggleDay = (year, month, day) => {
    const dayDates = hierarchy[year].months[month].days[day];
    const allSelected = dayDates.every((d) => localSet.has(d));
    setLocalSet((prev) => {
      const next = new Set(prev);
      if (allSelected) {
        dayDates.forEach((d) => next.delete(d));
      } else {
        dayDates.forEach((d) => next.add(d));
      }
      return next;
    });
  };

  const handleAceptar = () => {
    if (localSet.size === 0) return;

    const allSelected =
      localSet.size === allRawOptions.length &&
      allRawOptions.every((d) => localSet.has(d));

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

  const isFilterActive = Boolean(selectedDates && selectedDates.length > 0);
  const allFilteredSelected =
    visibleOptions.length > 0 && visibleOptions.every((v) => localSet.has(v));
  const someFilteredSelected =
    visibleOptions.length > 0 && visibleOptions.some((v) => localSet.has(v));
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
          {isFilterActive ? `${selectedDates.length} selec.` : 'Todos'}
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
              {visibleOptions.length > 0 && (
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

              {showEmptyOption && (
                <div
                  role="checkbox"
                  aria-checked={localSet.has(EMPTY_FILTER_VALUE)}
                  aria-label={EMPTY_FILTER_LABEL}
                  tabIndex={0}
                  onClick={() => toggleOption(EMPTY_FILTER_VALUE)}
                  onKeyDown={(e) => {
                    if (e.key === ' ') {
                      e.preventDefault();
                      toggleOption(EMPTY_FILTER_VALUE);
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
                  <div style={{ width: '16px', flexShrink: 0 }} />
                  <div
                    style={{
                      width: '14px',
                      height: '14px',
                      border: `1px solid ${localSet.has(EMPTY_FILTER_VALUE) ? 'var(--accent-primary)' : 'var(--border-color)'}`,
                      borderRadius: '3px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      background: localSet.has(EMPTY_FILTER_VALUE)
                        ? 'var(--accent-primary)'
                        : 'transparent',
                      flexShrink: 0,
                    }}
                  >
                    {localSet.has(EMPTY_FILTER_VALUE) && <Check size={10} color="white" />}
                  </div>
                  <span style={{ fontStyle: 'italic', color: 'var(--text-secondary)' }}>
                    {EMPTY_FILTER_LABEL}
                  </span>
                </div>
              )}

              {Object.keys(hierarchy)
                .sort((a, b) => b.localeCompare(a))
                .map((year) => {
                  const yearDates = hierarchy[year].dates;
                  const selectedCount = yearDates.filter((d) => localSet.has(d)).length;
                  const isChecked = selectedCount === yearDates.length;
                  const isIndeterminateYear =
                    selectedCount > 0 && selectedCount < yearDates.length;

                  return (
                    <TreeNode
                      key={year}
                      label={year}
                      isChecked={isChecked}
                      isIndeterminate={isIndeterminateYear}
                      onToggle={() => toggleYear(year)}
                    >
                      {Object.keys(hierarchy[year].months)
                        .sort((a, b) => a.localeCompare(b))
                        .map((month) => {
                          const monthNode = hierarchy[year].months[month];
                          const monthDates = monthNode.dates;
                          const selectedCountMonth = monthDates.filter((d) =>
                            localSet.has(d)
                          ).length;
                          const isCheckedMonth = selectedCountMonth === monthDates.length;
                          const isIndeterminateMonth =
                            selectedCountMonth > 0 &&
                            selectedCountMonth < monthDates.length;
                          const dayKeys = Object.keys(monthNode.days).sort((a, b) =>
                            a.localeCompare(b)
                          );

                          return (
                            <TreeNode
                              key={month}
                              label={month}
                              isChecked={isCheckedMonth}
                              isIndeterminate={isIndeterminateMonth}
                              onToggle={() => toggleMonth(year, month)}
                              isLeaf={dayKeys.length === 0}
                            >
                              {dayKeys.map((day) => {
                                const dayDates = monthNode.days[day];
                                const selectedCountDay = dayDates.filter((d) =>
                                  localSet.has(d)
                                ).length;
                                const isCheckedDay =
                                  selectedCountDay === dayDates.length;

                                return (
                                  <TreeNode
                                    key={day}
                                    label={day}
                                    isChecked={isCheckedDay}
                                    isIndeterminate={false}
                                    onToggle={() => toggleDay(year, month, day)}
                                    isLeaf={true}
                                  />
                                );
                              })}
                            </TreeNode>
                          );
                        })}
                    </TreeNode>
                  );
                })}

              {visibleUnparsedOptions.length > 0 && (
                <div>
                  {(Object.keys(hierarchy).length > 0 || showEmptyOption) && (
                    <div
                      style={{
                        fontSize: '11px',
                        color: 'var(--text-secondary)',
                        padding: '4px 0 2px 22px',
                        marginTop: '4px',
                        borderTop: '1px solid var(--border-color)',
                      }}
                    >
                      Sin formato de fecha
                    </div>
                  )}
                  {visibleUnparsedOptions.map((raw) => {
                    const isChecked = localSet.has(raw);
                    return (
                      <div
                        key={raw}
                        role="checkbox"
                        aria-checked={isChecked}
                        aria-label={raw}
                        tabIndex={0}
                        onClick={() => toggleOption(raw)}
                        onKeyDown={(e) => {
                          if (e.key === ' ') {
                            e.preventDefault();
                            toggleOption(raw);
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
                        <div style={{ width: '16px', flexShrink: 0 }} />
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
                        <span>{raw}</span>
                      </div>
                    );
                  })}
                </div>
              )}

              {visibleOptions.length === 0 && (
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

const TreeNode = ({ label, isChecked, isIndeterminate, onToggle, isLeaf, children }) => {
  const [expanded, setExpanded] = useState(false);

  return (
    <div style={{ display: 'flex', flexDirection: 'column' }}>
      <div style={{ display: 'flex', alignItems: 'center', padding: '3px 0', gap: '6px' }}>
        {!isLeaf ? (
          <button
            type="button"
            aria-label={`Expandir ${label}`}
            aria-expanded={expanded}
            onClick={() => setExpanded((prev) => !prev)}
            style={{
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              width: '16px',
              justifyContent: 'center',
              background: 'transparent',
              border: 'none',
              color: 'inherit',
              padding: 0,
            }}
          >
            {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          </button>
        ) : (
          <div style={{ width: '16px' }} />
        )}

        <div
          role="checkbox"
          aria-checked={isChecked ? true : isIndeterminate ? 'mixed' : false}
          aria-label={label}
          tabIndex={0}
          onClick={onToggle}
          onKeyDown={(e) => {
            if (e.key === ' ') {
              e.preventDefault();
              onToggle();
            }
          }}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            cursor: 'pointer',
            userSelect: 'none',
          }}
        >
          <div
            style={{
              width: '14px',
              height: '14px',
              border: `1px solid ${isChecked || isIndeterminate ? 'var(--accent-primary)' : 'var(--border-color)'}`,
              borderRadius: '3px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: isChecked || isIndeterminate ? 'var(--accent-primary)' : 'transparent',
              flexShrink: 0,
            }}
          >
            {isChecked && <Check size={10} color="white" />}
            {isIndeterminate && <Minus size={10} color="white" />}
          </div>
          <span>{label}</span>
        </div>
      </div>

      {expanded && !isLeaf && (
        <div style={{ marginLeft: '22px', display: 'flex', flexDirection: 'column' }}>
          {children}
        </div>
      )}
    </div>
  );
};

export default ExcelDateFilter;
