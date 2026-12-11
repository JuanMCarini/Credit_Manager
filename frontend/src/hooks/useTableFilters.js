import { useState, useMemo, useCallback } from 'react';
import {
  EMPTY_FILTER_VALUE,
  isEmptyFilterValue,
  normalizeDateToISO,
  parseNumberValue,
  stripAccents,
} from '../utils/tableFilterUtils';

export { EMPTY_FILTER_VALUE };

const normalizeColumnsConfig = (columns) => {
  if (Array.isArray(columns)) {
    return columns.map((col) => ({
      type: 'text',
      ...col,
    }));
  }
  if (columns && typeof columns === 'object') {
    return Object.entries(columns).map(([key, cfg]) => ({
      key,
      type: 'text',
      ...(cfg || {}),
    }));
  }
  return [];
};

const getRawFilterValue = (row, col) => {
  if (typeof col.filterAccessor === 'function') return col.filterAccessor(row);
  if (typeof col.accessor === 'function') return col.accessor(row);
  if (typeof col.accessor === 'string') return row?.[col.accessor];
  return row?.[col.key];
};

const getRawSortValue = (row, col) => {
  if (typeof col.sortAccessor === 'function') return col.sortAccessor(row);
  if (typeof col.accessor === 'function') return col.accessor(row);
  if (typeof col.accessor === 'string') return row?.[col.accessor];
  return row?.[col.key];
};

const isColumnFilterActive = (col, val) => {
  if (val === undefined || val === null) return false;
  if (col.type === 'list' || col.type === 'date') {
    return Array.isArray(val) && val.length > 0;
  }
  if (col.type === 'number') {
    const hasMin =
      val.min !== undefined && val.min !== null && String(val.min).trim() !== '';
    const hasMax =
      val.max !== undefined && val.max !== null && String(val.max).trim() !== '';
    return hasMin || hasMax;
  }
  return typeof val === 'string' && val.trim() !== '';
};

const normalizeListCell = (raw, treatDashAsEmpty) => {
  if (isEmptyFilterValue(raw, { treatDashAsEmpty }) || raw === EMPTY_FILTER_VALUE) {
    return EMPTY_FILTER_VALUE;
  }
  return String(raw);
};

const normalizeDateCell = (raw, treatDashAsEmpty) => {
  if (isEmptyFilterValue(raw, { treatDashAsEmpty }) || raw === EMPTY_FILTER_VALUE) {
    return EMPTY_FILTER_VALUE;
  }
  return normalizeDateToISO(raw) ?? String(raw).trim();
};

const matchesColumnFilter = (row, col, filterVal, globalTreatDashAsEmpty) => {
  if (!isColumnFilterActive(col, filterVal)) return true;

  const treatDashAsEmpty = col.treatDashAsEmpty ?? globalTreatDashAsEmpty;
  const raw = getRawFilterValue(row, col);

  if (col.type === 'list') {
    const cellVal = normalizeListCell(raw, treatDashAsEmpty);
    return filterVal.some(
      (sel) => normalizeListCell(sel, treatDashAsEmpty) === cellVal
    );
  }

  if (col.type === 'date') {
    const cellVal = normalizeDateCell(raw, treatDashAsEmpty);
    return filterVal.some(
      (sel) => normalizeDateCell(sel, treatDashAsEmpty) === cellVal
    );
  }

  if (col.type === 'number') {
    const num = parseNumberValue(raw);
    if (num === null) return false;

    const min =
      filterVal.min !== undefined &&
      filterVal.min !== null &&
      String(filterVal.min).trim() !== ''
        ? parseNumberValue(filterVal.min)
        : null;
    const max =
      filterVal.max !== undefined &&
      filterVal.max !== null &&
      String(filterVal.max).trim() !== ''
        ? parseNumberValue(filterVal.max)
        : null;

    if (min !== null && num < min) return false;
    if (max !== null && num > max) return false;
    return true;
  }

  // 'text'
  const isEmpty =
    isEmptyFilterValue(raw, { treatDashAsEmpty }) || raw === EMPTY_FILTER_VALUE;
  if (filterVal === EMPTY_FILTER_VALUE) {
    return isEmpty;
  }
  if (isEmpty) return false;
  return stripAccents(raw).includes(stripAccents(filterVal).trim());
};

const isPlainNumericString = (val) =>
  typeof val === 'number' ||
  (typeof val === 'string' && /^[+-]?\d+(?:\.\d+)?$/.test(val.trim()));

const sortListOptions = (values, optionComparator) => {
  const arr = [...values];
  const hasEmpty = arr.includes(EMPTY_FILTER_VALUE);
  const nonEmpty = arr.filter((v) => v !== EMPTY_FILTER_VALUE);

  if (typeof optionComparator === 'function') {
    nonEmpty.sort(optionComparator);
  } else {
    const allNumeric =
      nonEmpty.length > 0 && nonEmpty.every((v) => isPlainNumericString(v));

    nonEmpty.sort((a, b) => {
      if (allNumeric) {
        return Number(a) - Number(b);
      }
      return String(a).localeCompare(String(b), 'es', {
        numeric: true,
        sensitivity: 'base',
      });
    });
  }

  return hasEmpty ? [EMPTY_FILTER_VALUE, ...nonEmpty] : nonEmpty;
};

const sortDateOptions = (values) => {
  const arr = [...values];
  const hasEmpty = arr.includes(EMPTY_FILTER_VALUE);
  const nonEmpty = arr.filter((v) => v !== EMPTY_FILTER_VALUE);
  nonEmpty.sort((a, b) => String(a).localeCompare(String(b)));
  return hasEmpty ? [EMPTY_FILTER_VALUE, ...nonEmpty] : nonEmpty;
};

export function useTableFilters(data = [], columns = [], options = {}) {
  const {
    initialFilters = {},
    initialSort = { key: null, direction: null },
    sortCycle = 'tri-state',
    treatDashAsEmpty = false,
  } = options;

  const [filters, setFilters] = useState(initialFilters);
  const [sortConfig, setSortConfig] = useState(initialSort);

  const safeData = useMemo(() => (Array.isArray(data) ? data : []), [data]);
  const normalizedColumns = useMemo(
    () => normalizeColumnsConfig(columns),
    [columns]
  );

  const colMap = useMemo(() => {
    const map = {};
    for (const col of normalizedColumns) {
      map[col.key] = col;
    }
    return map;
  }, [normalizedColumns]);

  const setFilter = useCallback(
    (key, value) => {
      setFilters((prev) => {
        const col = colMap[key] || { key, type: 'text' };
        if (!isColumnFilterActive(col, value)) {
          if (!(key in prev)) return prev;
          const next = { ...prev };
          delete next[key];
          return next;
        }
        return { ...prev, [key]: value };
      });
    },
    [colMap]
  );

  const clearFilter = useCallback((key) => {
    setFilters((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }, []);

  const clearAllFilters = useCallback(() => {
    setFilters({});
  }, []);

  const isFilterActive = useCallback(
    (key) => {
      const col = colMap[key] || { key, type: 'text' };
      return isColumnFilterActive(col, filters[key]);
    },
    [colMap, filters]
  );

  const activeFilterCount = useMemo(() => {
    return normalizedColumns.reduce((count, col) => {
      return count + (isColumnFilterActive(col, filters[col.key]) ? 1 : 0);
    }, 0);
  }, [normalizedColumns, filters]);

  const { availableOptions, hasEmptyOptions } = useMemo(() => {
    const avail = {};
    const hasEmptyMap = {};

    for (const col of normalizedColumns) {
      const dashEmpty = col.treatDashAsEmpty ?? treatDashAsEmpty;
      const rowsExcludingSelf = safeData.filter((row) =>
        normalizedColumns.every(
          (other) =>
            other.key === col.key ||
            matchesColumnFilter(row, other, filters[other.key], treatDashAsEmpty)
        )
      );

      let hasEmpty = false;

      if (col.type === 'list') {
        const opts = new Set();
        for (const row of rowsExcludingSelf) {
          const norm = normalizeListCell(getRawFilterValue(row, col), dashEmpty);
          if (norm === EMPTY_FILTER_VALUE) hasEmpty = true;
          opts.add(norm);
        }
        if (Array.isArray(filters[col.key])) {
          for (const sel of filters[col.key]) {
            const norm = normalizeListCell(sel, dashEmpty);
            if (norm === EMPTY_FILTER_VALUE) hasEmpty = true;
            opts.add(norm);
          }
        }
        avail[col.key] = sortListOptions(opts, col.optionComparator);
      } else if (col.type === 'date') {
        const opts = new Set();
        for (const row of rowsExcludingSelf) {
          const norm = normalizeDateCell(getRawFilterValue(row, col), dashEmpty);
          if (norm === EMPTY_FILTER_VALUE) hasEmpty = true;
          opts.add(norm);
        }
        if (Array.isArray(filters[col.key])) {
          for (const sel of filters[col.key]) {
            const norm = normalizeDateCell(sel, dashEmpty);
            if (norm === EMPTY_FILTER_VALUE) hasEmpty = true;
            opts.add(norm);
          }
        }
        avail[col.key] = sortDateOptions(opts);
      } else {
        for (const row of rowsExcludingSelf) {
          const raw = getRawFilterValue(row, col);
          if (
            isEmptyFilterValue(raw, { treatDashAsEmpty: dashEmpty }) ||
            raw === EMPTY_FILTER_VALUE
          ) {
            hasEmpty = true;
            break;
          }
        }
      }

      hasEmptyMap[col.key] = hasEmpty;
    }

    return { availableOptions: avail, hasEmptyOptions: hasEmptyMap };
  }, [safeData, normalizedColumns, filters, treatDashAsEmpty]);

  const filteredData = useMemo(() => {
    return safeData.filter((row) =>
      normalizedColumns.every((col) =>
        matchesColumnFilter(row, col, filters[col.key], treatDashAsEmpty)
      )
    );
  }, [safeData, normalizedColumns, filters, treatDashAsEmpty]);

  const toggleSort = useCallback(
    (key) => {
      setSortConfig((prev) => {
        if (prev.key !== key) {
          return { key, direction: 'asc' };
        }
        if (prev.direction === 'asc') {
          return { key, direction: 'desc' };
        }
        if (sortCycle === 'two-state') {
          return { key, direction: 'asc' };
        }
        return { key: null, direction: null };
      });
    },
    [sortCycle]
  );

  const getSortDirection = useCallback(
    (key) => (sortConfig.key === key ? sortConfig.direction : null),
    [sortConfig]
  );

  const sortedData = useMemo(() => {
    if (!sortConfig?.key || !sortConfig?.direction) return filteredData;

    const col = colMap[sortConfig.key] || { key: sortConfig.key, type: 'text' };
    const dashEmpty = col.treatDashAsEmpty ?? treatDashAsEmpty;
    const multiplier = sortConfig.direction === 'asc' ? 1 : -1;

    return [...filteredData].sort((a, b) => {
      const valA = getRawSortValue(a, col);
      const valB = getRawSortValue(b, col);

      const emptyA =
        isEmptyFilterValue(valA, { treatDashAsEmpty: dashEmpty }) ||
        valA === EMPTY_FILTER_VALUE;
      const emptyB =
        isEmptyFilterValue(valB, { treatDashAsEmpty: dashEmpty }) ||
        valB === EMPTY_FILTER_VALUE;

      if (emptyA && emptyB) return 0;
      if (emptyA) return 1;
      if (emptyB) return -1;

      if (col.type === 'number') {
        const numA = parseNumberValue(valA);
        const numB = parseNumberValue(valB);
        if (numA === null && numB === null) return 0;
        if (numA === null) return 1;
        if (numB === null) return -1;
        return (numA - numB) * multiplier;
      }

      if (col.type === 'date') {
        const dateA = normalizeDateToISO(valA);
        const dateB = normalizeDateToISO(valB);
        if (!dateA && !dateB) {
          return (
            String(valA).localeCompare(String(valB), 'es', {
              numeric: true,
              sensitivity: 'base',
            }) * multiplier
          );
        }
        if (!dateA) return 1;
        if (!dateB) return -1;
        return dateA.localeCompare(dateB) * multiplier;
      }

      if (isPlainNumericString(valA) && isPlainNumericString(valB)) {
        return (Number(valA) - Number(valB)) * multiplier;
      }

      return (
        String(valA).localeCompare(String(valB), 'es', {
          numeric: true,
          sensitivity: 'base',
        }) * multiplier
      );
    });
  }, [filteredData, sortConfig, colMap, treatDashAsEmpty]);

  return {
    filters,
    setFilter,
    clearFilter,
    clearAllFilters,
    activeFilterCount,
    isFilterActive,
    availableOptions,
    hasEmptyOptions,
    filteredData,
    sortedData,
    sortConfig,
    setSortConfig,
    toggleSort,
    getSortDirection,
  };
}

export default useTableFilters;
