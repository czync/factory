'use client';

import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';

/*
 * Segmented Control – switch between two to six views (UIpros / AffectUI).
 * Generous 36px tray height (30px raised pill), stretching gliding indicator,
 * crossfading regular-to-semibold labels without width shift, and pointer drag-to-pick.
 */

export type ClassicSegmentOption<T extends string = string> = {
  value: T;
  label?: ReactNode;
  icon?: ReactNode;
  count?: number | string;
  badge?: ReactNode;
  disabled?: boolean;
  ariaLabel?: string;
  controls?: string;
};

export type ClassicSegmentedControlProps<T extends string = string> = {
  options: ClassicSegmentOption<T>[];
  value?: T;
  defaultValue?: T;
  onChange?: (value: T) => void;
  size?: 'sm' | 'md' | 'lg';
  variant?: 'tray' | 'underline';
  fullWidth?: boolean;
  kind?: 'radio' | 'tabs';
  disabled?: boolean;
  'aria-label'?: string;
  'aria-labelledby'?: string;
  className?: string;
};

export function ClassicSegmentedControl<T extends string = string>({
  options: rawOptions,
  value,
  defaultValue,
  onChange,
  size: sizeProp = 'md',
  variant: variantProp = 'tray',
  fullWidth = false,
  kind = 'radio',
  disabled = false,
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledby,
  className,
}: ClassicSegmentedControlProps<T>) {
  const options = useMemo(() => {
    const seen = new Set<string>();
    return (Array.isArray(rawOptions) ? rawOptions : []).filter(
      (o): o is ClassicSegmentOption<T> => {
        if (!o || o.value == null || seen.has(String(o.value))) return false;
        seen.add(String(o.value));
        return true;
      },
    );
  }, [rawOptions]);

  const size = sizeProp === 'sm' || sizeProp === 'lg' ? sizeProp : 'md';
  const variant = variantProp === 'underline' ? variantProp : 'tray';
  const [inner, setInner] = useState<T | undefined>(
    () => defaultValue ?? options.find((o) => !o.disabled)?.value,
  );
  const current = value !== undefined ? value : inner;

  const root = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const pill = useRef<HTMLSpanElement>(null);
  const latest = useRef(current);
  useLayoutEffect(() => {
    latest.current = current;
  }, [current]);
  const gliding = useRef(false);
  const glideTimer = useRef(0);
  const placed = useRef<T | undefined>(undefined);
  const press = useRef<{
    id: number;
    touch: boolean;
    drag: boolean;
    x: number;
    moved: boolean;
  } | null>(null);

  const buttons = () =>
    Array.from(track.current?.querySelectorAll<HTMLElement>(':scope > .ui-seg__opt') ?? []);
  const activeIndex = options.findIndex((o) => o.value === current);
  const tabbable = activeIndex >= 0 ? activeIndex : options.findIndex((o) => !o.disabled);

  const select = (v: T) => {
    const opt = options.find((o) => o.value === v);
    if (!opt || opt.disabled || disabled || v === latest.current) return;
    latest.current = v;
    if (value === undefined) setInner(v);
    onChange?.(v);
  };

  const measure = () => {
    const els = buttons();
    const firstEl = els[0];
    if (!firstEl || !track.current) return;
    const cs = getComputedStyle(firstEl);
    const pad = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
    const widths = els.map((b) => (b.firstElementChild as HTMLElement).offsetWidth + pad);
    if (fullWidth) {
      track.current.style.setProperty('--ui-seg-min', `${Math.max(...widths)}px`);
      els.forEach((b) => (b.style.width = ''));
    } else {
      els.forEach((b, i) => (b.style.width = `${widths[i]}px`));
    }
  };

  const place = (animatePill: boolean) => {
    const t = track.current;
    const p = pill.current;
    if (!t || !p) return;
    const btn = t.querySelector<HTMLElement>(':scope > .ui-seg__opt[data-active]');
    if (!btn || !btn.offsetWidth) {
      p.style.opacity = '0';
      return;
    }
    let x = btn.offsetLeft;
    let w = btn.offsetWidth;
    if (variant === 'underline') {
      const content = btn.firstElementChild as HTMLElement;
      x += content.offsetLeft;
      w = content.offsetWidth;
    }
    const instant = !p.dataset.ready || (!animatePill && !gliding.current);
    const prev = parseFloat(p.style.left) || 0;
    if (!instant && x !== prev) p.dataset.dir = x > prev ? 'right' : 'left';
    if (instant) p.style.transition = 'none';
    p.style.opacity = '1';
    p.style.left = `${x}px`;
    p.style.right = `${t.clientWidth - x - w}px`;
    if (instant) {
      p.dataset.ready = '1';
      void p.offsetWidth;
      p.style.transition = '';
    }
  };

  const fades = () => {
    const s = scroller.current;
    if (!s) return;
    const max = s.scrollWidth - s.clientWidth;
    root.current?.toggleAttribute('data-overflow', max > 1);
    s.style.setProperty('--ui-seg-fade-l', s.scrollLeft > 1 ? '24px' : '0px');
    s.style.setProperty('--ui-seg-fade-r', s.scrollLeft < max - 1 ? '24px' : '0px');
  };

  const reveal = (smooth: boolean) => {
    const s = scroller.current;
    const t = track.current;
    const btn = t?.querySelector<HTMLElement>(':scope > .ui-seg__opt[data-active]');
    if (!s || !t || !btn || s.scrollWidth <= s.clientWidth + 1) return;
    const left = t.offsetLeft + btn.offsetLeft - (s.clientWidth - btn.offsetWidth) / 2;
    s.scrollTo({ left: Math.max(0, left), behavior: smooth ? 'smooth' : 'auto' });
  };

  useLayoutEffect(() => {
    const t = track.current;
    const s = scroller.current;
    if (!t || !s) return;
    const sync = () => {
      measure();
      place(false);
      fades();
    };
    sync();
    const ready = requestAnimationFrame(() => root.current?.setAttribute('data-ready', ''));
    let frame = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(sync);
    });
    ro.observe(s);
    ro.observe(t);
    t.querySelectorAll('.ui-seg__opt, .ui-seg__content').forEach((el) => ro.observe(el));
    return () => {
      ro.disconnect();
      cancelAnimationFrame(frame);
      cancelAnimationFrame(ready);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [options.length, fullWidth, variant, size]);

  useLayoutEffect(() => {
    if (placed.current === current) return;
    const first = placed.current === undefined;
    placed.current = current;
    if (!first) {
      gliding.current = true;
      clearTimeout(glideTimer.current);
      glideTimer.current = window.setTimeout(() => {
        gliding.current = false;
      }, 440);
    }
    place(!first);
    reveal(!first);
    const t = track.current;
    if (!first && t && t.contains(document.activeElement)) {
      buttons()[activeIndex]?.focus({ preventScroll: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current]);

  useEffect(() => () => clearTimeout(glideTimer.current), []);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const enabled = options.filter((o) => !o.disabled);
    if (!enabled.length || disabled) return;
    const prevKeys = kind === 'radio' ? ['ArrowLeft', 'ArrowUp'] : ['ArrowLeft'];
    const nextKeys = kind === 'radio' ? ['ArrowRight', 'ArrowDown'] : ['ArrowRight'];
    const at = enabled.findIndex((o) => o.value === latest.current);
    let target: ClassicSegmentOption<T> | undefined;
    if (prevKeys.includes(e.key)) target = enabled[(at - 1 + enabled.length) % enabled.length];
    else if (nextKeys.includes(e.key)) target = enabled[(at + 1) % enabled.length];
    else if (e.key === 'Home') target = enabled[0];
    else if (e.key === 'End') target = enabled[enabled.length - 1];
    if (!target) return;
    e.preventDefault();
    select(target.value);
    buttons()[options.indexOf(target)]?.focus({ preventScroll: true });
  };

  const optionAt = (clientX: number) => {
    let best = -1;
    let dist = Infinity;
    buttons().forEach((b, i) => {
      const r = b.getBoundingClientRect();
      const d = clientX < r.left ? r.left - clientX : clientX > r.right ? clientX - r.right : 0;
      if (d < dist) {
        dist = d;
        best = i;
      }
    });
    return options[best];
  };

  const endPress = () => {
    press.current = null;
    root.current?.removeAttribute('data-pressed');
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (disabled || e.button !== 0) return;
    const opt = optionAt(e.clientX);
    if (!opt || opt.disabled) return;
    const touch = e.pointerType === 'touch';
    const drag = !touch || opt.value === latest.current;
    press.current = { id: e.pointerId, touch, drag, x: e.clientX, moved: false };
    if (drag) root.current?.setAttribute('data-pressed', '');
    if (!touch) {
      select(opt.value);
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // capture optional
      }
    }
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const p = press.current;
    if (!p || p.id !== e.pointerId) return;
    if (!p.moved && Math.abs(e.clientX - p.x) < (p.touch ? 8 : 3)) return;
    p.moved = true;
    if (!p.drag) return;
    const opt = optionAt(e.clientX);
    if (opt && !opt.disabled) select(opt.value);
  };

  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const p = press.current;
    if (!p || p.id !== e.pointerId) return;
    if (p.touch && !p.moved) {
      const opt = optionAt(e.clientX);
      if (opt) select(opt.value);
    }
    endPress();
  };

  const isTabs = kind === 'tabs';

  return (
    <div
      ref={root}
      className={['ui-seg', className].filter(Boolean).join(' ')}
      data-size={size}
      data-variant={variant}
      data-full={fullWidth || undefined}
      data-disabled={disabled || undefined}
    >
      <style href="ui-segmented-control" precedence="default">
        {css}
      </style>

      <div ref={scroller} className="ui-seg__scroller" onScroll={fades}>
        <div
          ref={track}
          className="ui-seg__track"
          role={isTabs ? 'tablist' : 'radiogroup'}
          aria-label={ariaLabel}
          aria-labelledby={ariaLabelledby}
          aria-disabled={disabled || undefined}
          aria-orientation={isTabs ? 'horizontal' : undefined}
          onKeyDown={onKeyDown}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={endPress}
          onLostPointerCapture={endPress}
        >
          <span ref={pill} className="ui-seg__pill" aria-hidden="true" />
          {options.map((o, i) => {
            const active = i === activeIndex;
            const label = o.label ?? (o.icon ? null : String(o.value));
            const count = countText(o.count);
            return (
              <button
                key={String(o.value)}
                type="button"
                className="ui-seg__opt"
                role={isTabs ? 'tab' : 'radio'}
                aria-checked={isTabs ? undefined : active}
                aria-selected={isTabs ? active : undefined}
                aria-controls={isTabs ? o.controls : undefined}
                aria-label={o.ariaLabel}
                data-active={active || undefined}
                disabled={o.disabled || disabled}
                tabIndex={i === tabbable ? 0 : -1}
                onClick={() => select(o.value)}
              >
                <span className="ui-seg__content">
                  {o.icon && (
                    <span
                      className="ui-seg__icon"
                      onErrorCapture={(e) => {
                        (e.target as HTMLElement).style.visibility = 'hidden';
                      }}
                    >
                      {o.icon}
                    </span>
                  )}
                  {label != null && (
                    <span className="ui-seg__label" dir="auto">
                      <span className="ui-seg__text">{label}</span>
                      <span className="ui-seg__text ui-seg__text-bold" aria-hidden="true">
                        {label}
                      </span>
                    </span>
                  )}
                  {count != null && count !== '' && (
                    <span key={String(count)} className="ui-seg__count">
                      {count}
                    </span>
                  )}
                  {o.badge != null && <span className="ui-seg__badge">{o.badge}</span>}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

const countText = (c: number | string | undefined) =>
  typeof c === 'number' ? (Number.isFinite(c) ? c.toLocaleString('en-US') : null) : c;

const css = /* css */ `
@property --ui-seg-min { syntax: "<length>"; inherits: true; initial-value: 0px; }
@property --ui-seg-fade-l { syntax: "<length>"; inherits: false; initial-value: 0px; }
@property --ui-seg-fade-r { syntax: "<length>"; inherits: false; initial-value: 0px; }

.ui-seg {
  --ui-seg-tray: var(--bg-subtle, #efeee9);
  --ui-seg-pill: var(--bg-surface, #ffffff);
  --ui-seg-line: var(--border-hairline, #dfddd6);
  --ui-seg-ink: var(--text-primary, #141518);
  --ui-seg-text: var(--text-primary, #141518);
  --ui-seg-soft: var(--text-secondary, #50535a);
  --ui-seg-muted: var(--text-tertiary, #61646c);
  --ui-seg-count: rgba(20, 21, 24, 0.06);
  --ui-seg-accent: var(--accent, #164ec4);
  --ui-seg-accent-soft: var(--accent-soft, #eef3fc);
  --ui-seg-pill-shadow: 0 0 0 1px var(--border-strong, #c4c1b7), 0 1px 2px rgba(20, 21, 24, 0.06);
  --ui-seg-focus: var(--accent, #164ec4);
  --ui-seg-ease: var(--ease-calm, cubic-bezier(0.22, 1, 0.36, 1));
  --ui-seg-h: 28px;
  --ui-seg-px: 12px;
  --ui-seg-fs: 12.5px;
  --ui-seg-r: 3px;
  --ui-seg-pad: 3px;
  --ui-seg-icon: 15px;
  --ui-seg-gap: 20px;
  box-sizing: border-box;
  display: inline-flex;
  max-width: 100%;
  min-width: 0;
  vertical-align: middle;
  border-radius: var(--ui-seg-r);
  background: var(--ui-seg-tray);
  box-shadow: inset 0 0 0 1px var(--ui-seg-line);
  font-family: var(--font-sans);
  font-size: var(--ui-seg-fs);
  line-height: 1;
  color: var(--ui-seg-soft);
  -webkit-font-smoothing: antialiased;
}
.ui-seg[data-size="sm"] { --ui-seg-h: 26px; --ui-seg-px: 10px; --ui-seg-fs: 12px; --ui-seg-pad: 2px; --ui-seg-icon: 14px; }
.ui-seg[data-size="lg"] { --ui-seg-h: 32px; --ui-seg-px: 14px; --ui-seg-fs: 13px; --ui-seg-pad: 3px; --ui-seg-icon: 15px; }
.ui-seg[data-full] { display: flex; width: 100%; }
.ui-seg[data-disabled] { opacity: 0.5; pointer-events: none; }
.ui-seg *, .ui-seg *::before, .ui-seg *::after { box-sizing: border-box; }
:where(.ui-seg) button { margin: 0; border: 0; background: none; font: inherit; color: inherit; cursor: pointer; }
:where(.ui-seg) svg { display: block; flex: none; }

.ui-seg__scroller {
  position: relative;
  flex: 1;
  min-width: 0;
  overflow-x: auto;
  overflow-y: hidden;
  padding: var(--ui-seg-pad);
  border-radius: inherit;
  overscroll-behavior-x: contain;
  scrollbar-width: none;
  -webkit-mask-image: linear-gradient(to right, transparent, #000 var(--ui-seg-fade-l), #000 calc(100% - var(--ui-seg-fade-r)), transparent);
  mask-image: linear-gradient(to right, transparent, #000 var(--ui-seg-fade-l), #000 calc(100% - var(--ui-seg-fade-r)), transparent);
  transition: --ui-seg-fade-l 200ms ease, --ui-seg-fade-r 200ms ease;
}
.ui-seg__scroller::-webkit-scrollbar { display: none; }

.ui-seg__track {
  position: relative;
  display: flex;
  width: max-content;
  min-width: 100%;
  touch-action: pan-y;
  -webkit-user-select: none;
  user-select: none;
  -webkit-tap-highlight-color: transparent;
}
.ui-seg[data-overflow] .ui-seg__track { touch-action: pan-x pan-y; }
.ui-seg[data-full] .ui-seg__track { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(var(--ui-seg-min), 1fr); }
.ui-seg[data-ready] .ui-seg__track { transition: --ui-seg-min 320ms var(--ui-seg-ease); }

.ui-seg__opt {
  position: relative;
  z-index: 1;
  display: flex;
  flex: none;
  align-items: center;
  justify-content: center;
  height: var(--ui-seg-h);
  padding: 0 var(--ui-seg-px);
  overflow: clip;
  border-radius: 2px;
  white-space: nowrap;
  transition: color 180ms ease;
}
.ui-seg[data-ready]:not([data-full]) .ui-seg__opt { transition: color 180ms ease, width 300ms var(--ui-seg-ease); }
.ui-seg__opt[data-active] { color: var(--ui-seg-ink); }
.ui-seg__opt:disabled { opacity: 0.4; cursor: not-allowed; }
.ui-seg__opt:focus-visible { outline: 2px solid var(--ui-seg-focus); outline-offset: -2px; }
@media (hover: hover) {
  .ui-seg__opt:not([data-active]):not(:disabled):hover { color: var(--ui-seg-text); }
}

.ui-seg__content { display: inline-flex; flex: none; align-items: center; gap: 6px; }
.ui-seg__icon { display: grid; place-items: center; width: var(--ui-seg-icon); height: var(--ui-seg-icon); color: var(--ui-seg-soft); transition: color 180ms ease; }
.ui-seg__opt[data-active] .ui-seg__icon { color: var(--ui-seg-ink); }
.ui-seg__icon svg { width: 100%; height: 100%; }

.ui-seg__label { display: grid; justify-items: center; }
.ui-seg__text { grid-area: 1 / 1; font-weight: 500; transition: opacity 180ms ease; }
.ui-seg__text-bold { font-weight: 600; opacity: 0; }
.ui-seg__opt[data-active] .ui-seg__text { opacity: 0; }
.ui-seg__opt[data-active] .ui-seg__text-bold { opacity: 1; }

.ui-seg__count {
  display: inline-grid;
  place-items: center;
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  border-radius: 2px;
  background: var(--ui-seg-count);
  font-family: var(--font-mono);
  font-size: 11px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--ui-seg-text);
}

.ui-seg__pill {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  right: 100%;
  z-index: 0;
  border-radius: 2px;
  background: var(--ui-seg-pill);
  box-shadow: var(--ui-seg-pill-shadow);
  opacity: 0;
  pointer-events: none;
  transition: left 340ms var(--ui-seg-ease), right 340ms var(--ui-seg-ease), scale 180ms var(--ui-seg-ease), opacity 140ms ease;
}
.ui-seg__pill[data-dir="right"] { transition-duration: 360ms, 240ms, 180ms, 140ms; }
.ui-seg__pill[data-dir="left"] { transition-duration: 240ms, 360ms, 180ms, 140ms; }
.ui-seg[data-pressed]:not([data-variant="underline"]) .ui-seg__pill { scale: 0.975; }

@media (hover: none) and (pointer: coarse) {
  .ui-seg[data-size] { --ui-seg-h: 36px; }
  .ui-seg[data-size="lg"] { --ui-seg-h: 40px; }
}
@media (prefers-reduced-motion: reduce) {
  .ui-seg *, .ui-seg *::before, .ui-seg *::after { animation: none !important; transition: none !important; }
}

:where(.dark, [data-theme="dark"]) .ui-seg {
  --ui-seg-tray: var(--bg-paper, #111418);
  --ui-seg-pill: var(--bg-active, #242a35);
  --ui-seg-line: var(--border-hairline, #242933);
  --ui-seg-ink: var(--text-primary, #edeae2);
  --ui-seg-text: var(--text-primary, #edeae2);
  --ui-seg-soft: var(--text-secondary, #a4a9b3);
  --ui-seg-muted: var(--text-tertiary, #8d93a0);
  --ui-seg-count: rgba(255, 255, 255, 0.08);
  --ui-seg-pill-shadow: 0 0 0 1px var(--border-strong, #353c4a), 0 1px 2px rgba(0, 0, 0, 0.35);
}
`;
