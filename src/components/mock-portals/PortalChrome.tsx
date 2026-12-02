import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CaretDown, MagnifyingGlass, SpinnerGap, X } from '@phosphor-icons/react';

export interface Select2Option {
  value: string;
  label: string;
  sublabel?: string;
}

interface Select2FieldProps {
  id: string;
  name: string;
  label: string;
  required?: boolean;
  disabled?: boolean;
  placeholder: string;
  valueLabel: string;
  options: Select2Option[];
  loading?: boolean;
  searchable?: boolean;
  error?: string;
  onSearch?: (query: string) => void;
  onSelect: (option: Select2Option | null) => void;
}

/**
 * Authentic ServiceNow Service Portal Select2 widget (.select2-container / .select2-choice -> .select2-drop portal).
 */
export function Select2Field({
  id,
  name,
  label,
  required,
  disabled,
  placeholder,
  valueLabel,
  options,
  loading,
  searchable = true,
  error,
  onSearch,
  onSelect,
}: Select2FieldProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [rect, setRect] = useState<{ top: number; left: number; width: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const listboxId = useId();

  const openDropdown = () => {
    if (disabled) return;
    if (triggerRef.current) {
      const r = triggerRef.current.getBoundingClientRect();
      setRect({ top: r.bottom + window.scrollY + 2, left: r.left + window.scrollX, width: r.width });
    }
    setOpen(true);
    if (searchable && onSearch) onSearch(query);
  };

  useEffect(() => {
    if (!open) return;
    const focusTimer = window.setTimeout(() => searchInputRef.current?.focus(), 20);
    const onDocClick = (ev: MouseEvent) => {
      const target = ev.target as Node | null;
      if (
        triggerRef.current?.contains(target) ||
        document.getElementById(listboxId)?.parentElement?.contains(target)
      ) {
        return;
      }
      setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener('mousedown', onDocClick);
    };
  }, [open, listboxId]);

  const filtered = searchable && !onSearch
    ? options.filter((o) =>
        `${o.label} ${o.sublabel ?? ''}`.toLowerCase().includes(query.trim().toLowerCase()),
      )
    : options;

  const dropPortal =
    open && rect
      ? createPortal(
          <div
            className="select2-drop select2-display-none select2-with-searchbox select2-drop-active"
            style={{
              position: 'absolute',
              top: rect.top,
              left: rect.left,
              width: rect.width,
              zIndex: 9999,
              background: '#ffffff',
              border: '1px solid #5897fb',
              borderRadius: '0 0 4px 4px',
              boxShadow: '0 6px 18px rgba(0,0,0,0.16)',
              color: '#2e2e2e',
              fontFamily: 'Lato, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
            }}
          >
            {searchable && (
              <div className="select2-search" style={{ padding: '6px' }}>
                <input
                  ref={searchInputRef}
                  type="text"
                  className="select2-input select2-focused"
                  aria-label={`Search ${label}`}
                  placeholder="Type to search…"
                  value={query}
                  onChange={(e) => {
                    const next = e.target.value;
                    setQuery(next);
                    onSearch?.(next);
                  }}
                  style={{
                    width: '100%',
                    height: '30px',
                    padding: '4px 8px',
                    fontSize: '13px',
                    border: '1px solid #cbd2d9',
                    borderRadius: '3px',
                    color: '#1f2933',
                    background: '#fff',
                  }}
                />
              </div>
            )}
            <ul
              id={listboxId}
              role="listbox"
              aria-label={label}
              className="select2-results"
              style={{
                maxHeight: '220px',
                overflowY: 'auto',
                margin: 0,
                padding: '2px 0 4px',
                listStyle: 'none',
              }}
            >
              {loading ? (
                <li style={{ padding: '8px 12px', fontSize: '12.5px', color: '#616e7c' }}>
                  Searching…
                </li>
              ) : filtered.length === 0 ? (
                <li style={{ padding: '8px 12px', fontSize: '12.5px', color: '#616e7c' }}>
                  No matches found
                </li>
              ) : (
                filtered.map((opt) => (
                  <li
                    key={opt.value}
                    role="option"
                    aria-selected={valueLabel === opt.label}
                    className="select2-result select2-result-selectable"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      onSelect(opt);
                      setOpen(false);
                    }}
                    style={{
                      padding: '7px 12px',
                      cursor: 'pointer',
                      fontSize: '13px',
                      borderBottom: '1px solid #f0f4f8',
                    }}
                    onMouseEnter={(e) => {
                      e.currentTarget.style.background = '#e6f0fa';
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.background = 'transparent';
                    }}
                  >
                    <div className="select2-result-label" style={{ fontWeight: 500, color: '#1f2933' }}>
                      {opt.label}
                    </div>
                    {opt.sublabel && (
                      <div style={{ fontSize: '11.5px', color: '#52606d', marginTop: '1px' }}>
                        {opt.sublabel}
                      </div>
                    )}
                  </li>
                ))
              )}
            </ul>
          </div>,
          document.body,
        )
      : null;

  return (
    <div className="form-group field-has-reference sc-variable flex flex-col gap-1">
      <label
        htmlFor={id}
        className="control-label text-[13px] font-semibold"
        style={{ color: '#293e40' }}
      >
        {required && <span style={{ color: '#c83c36', marginRight: '3px' }}>*</span>}
        {label}
      </label>
      <div
        className={`select2-container form-control ${open ? 'select2-dropdown-open' : ''}`}
        style={{ position: 'relative' }}
      >
        <button
          ref={triggerRef}
          id={id}
          name={name}
          type="button"
          role="combobox"
          aria-expanded={open}
          aria-controls={listboxId}
          aria-label={label}
          disabled={disabled}
          onClick={() => (open ? setOpen(false) : openDropdown())}
          className="select2-choice w-full h-[34px] px-2.5 rounded-[4px] flex items-center justify-between text-left text-[13px]"
          style={{
            background: disabled ? '#eef2f6' : '#ffffff',
            border: `1px solid ${error ? '#c83c36' : open ? '#5897fb' : '#cbd2d9'}`,
            color: valueLabel ? '#1f2933' : '#7b8794',
            cursor: disabled ? 'not-allowed' : 'pointer',
          }}
        >
          <span className="select2-chosen truncate">{valueLabel || placeholder}</span>
          <span className="inline-flex items-center gap-1 shrink-0" style={{ color: '#616e7c' }}>
            {valueLabel && !disabled && (
              <span
                role="button"
                aria-label={`Clear ${label}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelect(null);
                  setQuery('');
                }}
                style={{ padding: '2px', display: 'inline-flex' }}
              >
                <X size={12} />
              </span>
            )}
            {loading ? (
              <span className="inline-flex animate-spin">
                <SpinnerGap size={13} />
              </span>
            ) : searchable ? (
              <MagnifyingGlass size={13} />
            ) : (
              <CaretDown size={13} />
            )}
          </span>
        </button>
      </div>
      {error && (
        <span className="text-[12px]" style={{ color: '#c83c36' }}>
          {error}
        </span>
      )}
      {dropPortal}
    </div>
  );
}
