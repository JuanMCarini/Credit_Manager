import React, { useState, useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Filter, Check } from 'lucide-react';
import {
  EMPTY_FILTER_VALUE,
  EMPTY_FILTER_LABEL,
  computePopoverPosition,
} from '../utils/tableFilterUtils';

export { EMPTY_FILTER_VALUE };

const ExcelTextFilter = ({
  value = '',
  onChange,
  placeholder = 'Filtrar...',
  title = 'Filtrar texto...',
  hasEmpty = false,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [localText, setLocalText] = useState('');
  const [isEmptyChecked, setIsEmptyChecked] = useState(false);
  const [coords, setCoords] = useState(null);

  const dropdownRef = useRef(null);
  const triggerRef = useRef(null);
  const popupRef = useRef(null);
  const inputRef = useRef(null);
  const wasOpenRef = useRef(false);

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
        estimatedHeight: 140,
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
      if (value === EMPTY_FILTER_VALUE) {
        setIsEmptyChecked(true);
        setLocalText('');
      } else {
        setIsEmptyChecked(false);
        setLocalText(value ? String(value) : '');
      }
    }
    wasOpenRef.current = isOpen;
  }, [isOpen, value]);

  useEffect(() => {
    if (isOpen && hasCoords) {
      inputRef.current?.focus();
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

  const handleAceptar = () => {
    if (isEmptyChecked) {
      onChange(EMPTY_FILTER_VALUE);
    } else {
      onChange(localText.trim());
    }
    setIsOpen(false);
  };

  const handleLimpiar = () => {
    setLocalText('');
    setIsEmptyChecked(false);
    onChange('');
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
      handleAceptar();
    }
  };

  const isEmptyActive = value === EMPTY_FILTER_VALUE;
  const isActive = Boolean(value && String(value).trim() !== '');
  const showEmptyCheckbox = hasEmpty || isEmptyActive;

  return (
    <div
      ref={dropdownRef}
      className="excel-filter-container"
      style={{ position: 'relative', display: 'inline-block', width: '100%', boxSizing: 'border-box' }}
    >
      <button
        ref={triggerRef}
        type="button"
        className={`excel-filter-trigger ${isActive ? 'active' : ''}`}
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
          background: isActive ? 'rgba(16, 185, 129, 0.15)' : 'var(--surface-color)',
          color: 'var(--text-primary)',
          border: `1px solid ${isActive ? 'var(--accent-secondary)' : 'var(--border-color)'}`,
          borderRadius: '4px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '6px',
          cursor: 'pointer',
          boxSizing: 'border-box',
          height: '26px',
        }}
      >
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: 'normal' }}>
          {isEmptyActive ? EMPTY_FILTER_LABEL : isActive ? String(value) : 'Todos'}
        </span>
        <Filter size={12} color={isActive ? 'var(--accent-secondary)' : 'currentColor'} />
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
              ref={inputRef}
              type="text"
              className="excel-filter-input"
              placeholder={placeholder}
              value={localText}
              onChange={(e) => {
                const nextText = e.target.value;
                setLocalText(nextText);
                if (nextText !== '') {
                  setIsEmptyChecked(false);
                }
              }}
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

            {showEmptyCheckbox && (
              <div
                role="checkbox"
                aria-checked={isEmptyChecked}
                aria-label={EMPTY_FILTER_LABEL}
                tabIndex={0}
                onClick={() => {
                  setIsEmptyChecked((prev) => {
                    const next = !prev;
                    if (next) setLocalText('');
                    return next;
                  });
                }}
                onKeyDown={(e) => {
                  if (e.key === ' ') {
                    e.preventDefault();
                    setIsEmptyChecked((prev) => {
                      const next = !prev;
                      if (next) setLocalText('');
                      return next;
                    });
                  }
                }}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  padding: '2px 0',
                  gap: '6px',
                  fontSize: '13px',
                  cursor: 'pointer',
                  userSelect: 'none',
                }}
              >
                <div
                  style={{
                    width: '14px',
                    height: '14px',
                    border: `1px solid ${isEmptyChecked ? 'var(--accent-primary)' : 'var(--border-color)'}`,
                    borderRadius: '3px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    background: isEmptyChecked ? 'var(--accent-primary)' : 'transparent',
                    flexShrink: 0,
                  }}
                >
                  {isEmptyChecked && <Check size={10} color="white" />}
                </div>
                <span style={{ fontStyle: 'italic', color: 'var(--text-secondary)' }}>
                  {EMPTY_FILTER_LABEL}
                </span>
              </div>
            )}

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
                  onClick={handleAceptar}
                  style={{
                    padding: '4px 8px',
                    fontSize: '12px',
                    background: 'var(--accent-primary)',
                    border: 'none',
                    color: 'white',
                    borderRadius: '4px',
                    cursor: 'pointer',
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

export default ExcelTextFilter;
