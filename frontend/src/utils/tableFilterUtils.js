export const EMPTY_FILTER_VALUE = '__EMPTY__';
export const EMPTY_FILTER_LABEL = '(Vacíos)';

export function isEmptyFilterValue(val, { treatDashAsEmpty = false } = {}) {
  if (val === null || val === undefined) return true;
  if (typeof val === 'number') return Number.isNaN(val);
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (trimmed === '') return true;
    if (treatDashAsEmpty && trimmed === '-') return true;
    return false;
  }
  return false;
}

export function stripAccents(val) {
  if (val === null || val === undefined) return '';
  return String(val)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

const pad2 = (n) => String(n).padStart(2, '0');

const isValidCalendarDate = (year, month, day) => {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
};

/**
 * Normalizes a date value to `'YYYY-MM-DD'` (or `'YYYY-MM'` for month-only strings).
 * Note: For `Date` instances, local calendar components (`getFullYear`, `getMonth`, `getDate`)
 * are used intentionally so dates constructed in local time match UI calendar displays.
 *
 * @param {string|Date|null|undefined} val
 * @returns {string|null}
 */
export function normalizeDateToISO(val) {
  if (val === null || val === undefined || val === EMPTY_FILTER_VALUE) return null;

  if (val instanceof Date) {
    if (Number.isNaN(val.getTime())) return null;
    const y = val.getFullYear();
    const m = pad2(val.getMonth() + 1);
    const d = pad2(val.getDate());
    return `${y}-${m}-${d}`;
  }

  if (typeof val !== 'string') return null;
  const s = val.trim();
  if (!s) return null;

  // 1. YYYY-MM-DD or ISO timestamp (YYYY-MM-DDTHH:mm:ss... / YYYY-MM-DD HH:mm:ss)
  let match = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/);
  if (match) {
    const y = Number(match[1]);
    const m = Number(match[2]);
    const d = Number(match[3]);
    if (!isValidCalendarDate(y, m, d)) return null;
    return `${match[1]}-${pad2(m)}-${pad2(d)}`;
  }

  // 2. YYYY/MM/DD (with optional time)
  match = s.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})(?:[T\s].*)?$/);
  if (match) {
    const y = Number(match[1]);
    const m = Number(match[2]);
    const d = Number(match[3]);
    if (!isValidCalendarDate(y, m, d)) return null;
    return `${match[1]}-${pad2(m)}-${pad2(d)}`;
  }

  // 3. DD/MM/YYYY or D/M/YYYY (with optional time)
  match = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[T\s].*)?$/);
  if (match) {
    const d = Number(match[1]);
    const m = Number(match[2]);
    const y = Number(match[3]);
    if (!isValidCalendarDate(y, m, d)) return null;
    return `${match[3]}-${pad2(m)}-${pad2(d)}`;
  }

  // 4. DD-MM-YYYY or D-M-YYYY (with optional time)
  match = s.match(/^(\d{1,2})-(\d{1,2})-(\d{4})(?:[T\s].*)?$/);
  if (match) {
    const d = Number(match[1]);
    const m = Number(match[2]);
    const y = Number(match[3]);
    if (!isValidCalendarDate(y, m, d)) return null;
    return `${match[3]}-${pad2(m)}-${pad2(d)}`;
  }

  // 5. YYYY-MM (month-only, e.g. CarteraPreviewModal Resumen)
  match = s.match(/^(\d{4})-(\d{1,2})$/);
  if (match) {
    const m = Number(match[2]);
    if (m < 1 || m > 12) return null;
    return `${match[1]}-${pad2(m)}`;
  }

  return null;
}

export function parseNumberValue(val) {
  if (typeof val === 'number') {
    return Number.isFinite(val) ? val : null;
  }
  if (val === null || val === undefined || val === EMPTY_FILTER_VALUE) return null;
  if (typeof val !== 'string') return null;

  let s = val.trim();
  if (!s || s === '-') return null;

  const hadCurrencyOrPercent = /[$%]|ARS|USD|US\$|U\$S/i.test(s);
  s = s.replace(/US\$|U\$S|ARS|USD|[$%\s]/gi, '');
  if (!s) return null;

  // Reject anything containing unexpected letters or symbols
  if (!/^[+-]?[\d.,]+$/.test(s)) return null;

  // Reject consecutive separators (e.g. "1..2", "1,,2", "..5", "1.,2")
  if (/[.,]{2}/.test(s)) return null;

  const lastDot = s.lastIndexOf('.');
  const lastComma = s.lastIndexOf(',');

  let normalized = s;
  if (lastDot !== -1 && lastComma !== -1) {
    if (lastComma > lastDot) {
      // es-AR style: 1.234,56
      if (s.indexOf(',') !== lastComma) return null;
      const [intPart, decPart] = s.split(',');
      if (!/^[+-]?\d{1,3}(\.\d{3})+$/.test(intPart) || !/^\d+$/.test(decPart)) {
        return null;
      }
      normalized = `${intPart.replace(/\./g, '')}.${decPart}`;
    } else {
      // en-US style: 1,234.56
      if (s.indexOf('.') !== lastDot) return null;
      const [intPart, decPart] = s.split('.');
      if (!/^[+-]?\d{1,3}(,\d{3})+$/.test(intPart) || !/^\d+$/.test(decPart)) {
        return null;
      }
      normalized = `${intPart.replace(/,/g, '')}.${decPart}`;
    }
  } else if (lastComma !== -1) {
    const commaCount = (s.match(/,/g) || []).length;
    if (commaCount > 1) {
      if (!/^[+-]?\d{1,3}(,\d{3})+$/.test(s)) return null;
      normalized = s.replace(/,/g, '');
    } else {
      // Single comma: decimal separator in es-AR (e.g. "1234,56", "-50,5")
      normalized = s.replace(',', '.');
    }
  } else if (lastDot !== -1) {
    const dotCount = (s.match(/\./g) || []).length;
    if (dotCount > 1) {
      // Multiple dots: thousands separators (e.g. "1.234.567")
      if (!/^[+-]?\d{1,3}(\.\d{3})+$/.test(s)) return null;
      normalized = s.replace(/\./g, '');
    } else if (hadCurrencyOrPercent && /^[+-]?\d{1,3}\.\d{3}$/.test(s)) {
      // Currency integer formatted with es-AR thousands separator, e.g. "$ 1.234"
      normalized = s.replace(/\./g, '');
    }
  }

  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(normalized)) return null;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

export function computePopoverPosition(
  triggerEl,
  popupEl,
  { minWidth = 220, estimatedHeight = 280, padding = 8, offset = 4 } = {}
) {
  if (!triggerEl || typeof window === 'undefined') return null;

  const rect = triggerEl.getBoundingClientRect();
  const viewportW = window.innerWidth || 1024;
  const viewportH = window.innerHeight || 768;

  const measuredWidth =
    popupEl?.offsetWidth || popupEl?.getBoundingClientRect?.().width || 0;
  const measuredHeight =
    popupEl?.offsetHeight || popupEl?.getBoundingClientRect?.().height || 0;

  const maxAllowedWidth = Math.max(120, viewportW - padding * 2);
  const width = Math.min(
    Math.max(minWidth, rect.width || 0, measuredWidth),
    maxAllowedWidth
  );
  const popupHeight = measuredHeight > 0 ? measuredHeight : estimatedHeight;

  const spaceBelow = viewportH - rect.bottom;
  const spaceAbove = rect.top;
  const shouldFlipUp =
    spaceBelow < popupHeight + offset && spaceAbove > spaceBelow;

  const rawTop = shouldFlipUp
    ? rect.top - popupHeight - offset
    : rect.bottom + offset;

  const maxTop = Math.max(padding, viewportH - popupHeight - padding);
  const top = Math.max(padding, Math.min(rawTop, maxTop));

  const maxLeft = Math.max(padding, viewportW - width - padding);
  const left = Math.max(padding, Math.min(rect.left, maxLeft));

  return {
    top,
    left,
    width,
    placement: shouldFlipUp ? 'top' : 'bottom',
  };
}
