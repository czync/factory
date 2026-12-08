import type React from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { animate, motion, useMotionValue, useReducedMotion, useTransform } from 'motion/react';
import { Check, X } from '@phosphor-icons/react';
import { cn } from '@/lib/utils';

export interface HoldToConfirmProps {
  label: string;
  holdingLabel?: string;
  /** Hold threshold in seconds. Default 0.9s, including when reduced motion is on. */
  durationSec?: number;
  variant?: 'primary' | 'secondary';
  tone?: 'confirm' | 'danger';
  disabled?: boolean;
  onConfirm: () => void | Promise<void>;
  className?: string;
}

const QUICK_TAP_MS = 250;
const HINT_MS = 1500;

/**
 * Press-and-hold confirmation button for high-impact sign-off approvals.
 * The hold threshold stays at durationSec (default 900ms) even when the user
 * prefers reduced motion, so a short press never confirms by accident.
 */
export function HoldToConfirm({
  label,
  holdingLabel = 'Keep holding…',
  durationSec = 0.9,
  variant = 'primary',
  tone = 'confirm',
  disabled = false,
  onConfirm,
  className,
}: HoldToConfirmProps) {
  const isDanger = tone === 'danger';
  const Icon = isDanger ? X : Check;
  const fillBg = isDanger ? 'var(--vermilion)' : 'var(--hold-fill)';
  const fillFg = isDanger ? '#ffffff' : 'var(--hold-fill-fg)';
  const ringBg = isDanger ? 'var(--rose-soft)' : 'var(--emerald-soft)';
  const hintText = isDanger ? 'Hold ~1s to reject' : 'Hold ~1s to confirm';
  const prefersReducedMotion = Boolean(useReducedMotion());
  const progress = useMotionValue(0);
  const clipPath = useTransform(progress, (v) => `inset(0 ${Math.max(0, (1 - v) * 100).toFixed(2)}% 0 0)`);
  const [holding, setHolding] = useState(false);
  const [hint, setHint] = useState(false);
  const animRef = useRef<ReturnType<typeof animate> | null>(null);
  const confirmedRef = useRef(false);
  const holdingRef = useRef(false);
  const holdStartedAt = useRef<number | null>(null);
  const generation = useRef(0);
  const hintTimer = useRef<number | null>(null);

  const endHold = useCallback(
    (allowHint: boolean) => {
      if (confirmedRef.current) return;
      const started = holdStartedAt.current;
      const wasActive = holdingRef.current || started != null;
      holdStartedAt.current = null;
      holdingRef.current = false;
      generation.current += 1;
      setHolding(false);
      animRef.current?.stop();
      animRef.current = animate(progress, 0, {
        duration: prefersReducedMotion ? 0 : 0.22,
        ease: 'easeOut',
      });
      if (!allowHint || !wasActive || started == null) return;
      if (performance.now() - started >= QUICK_TAP_MS) return;
      setHint(true);
      if (hintTimer.current != null) window.clearTimeout(hintTimer.current);
      hintTimer.current = window.setTimeout(() => {
        setHint(false);
        hintTimer.current = null;
      }, HINT_MS);
    },
    [prefersReducedMotion, progress],
  );

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') endHold(false);
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [endHold]);

  useEffect(() => {
    return () => {
      animRef.current?.stop();
      if (hintTimer.current != null) window.clearTimeout(hintTimer.current);
    };
  }, []);

  const startHold = useCallback(() => {
    if (disabled || confirmedRef.current) return;
    const token = generation.current + 1;
    generation.current = token;
    confirmedRef.current = false;
    holdingRef.current = true;
    holdStartedAt.current = performance.now();
    setHint(false);
    setHolding(true);
    animRef.current?.stop();
    progress.set(0);
    animRef.current = animate(progress, 1, {
      duration: durationSec,
      ease: 'linear',
      onComplete: () => {
        if (token !== generation.current || confirmedRef.current) return;
        confirmedRef.current = true;
        holdingRef.current = false;
        holdStartedAt.current = null;
        setHolding(false);
        progress.set(0);
        void Promise.resolve(onConfirm()).finally(() => {
          confirmedRef.current = false;
        });
      },
    });
  }, [disabled, durationSec, onConfirm, progress]);

  const pointerOutside = (el: HTMLButtonElement, clientX: number, clientY: number) => {
    const rect = el.getBoundingClientRect();
    return clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom;
  };

  return (
    <span className="ui-holdc-host inline-flex max-w-full flex-col items-start gap-1">
      <motion.button
        type="button"
        disabled={disabled}
        aria-label={`${label} (press and hold to confirm)`}
        title="Press and hold to confirm"
        onPointerDown={(e: React.PointerEvent<HTMLButtonElement>) => {
          if (e.button !== 0 || disabled) return;
          e.currentTarget.setPointerCapture?.(e.pointerId);
          startHold();
        }}
        onPointerMove={(e: React.PointerEvent<HTMLButtonElement>) => {
          if (!holdingRef.current || confirmedRef.current) return;
          if (pointerOutside(e.currentTarget, e.clientX, e.clientY)) {
            if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
              e.currentTarget.releasePointerCapture(e.pointerId);
            }
            endHold(false);
          }
        }}
        onPointerLeave={() => {
          if (holdingRef.current && !confirmedRef.current) endHold(false);
        }}
        onPointerUp={() => {
          if (!confirmedRef.current) endHold(true);
        }}
        onPointerCancel={() => {
          if (!confirmedRef.current) endHold(false);
        }}
        onBlur={() => {
          if (!confirmedRef.current) endHold(false);
        }}
        onKeyDown={(e: React.KeyboardEvent<HTMLButtonElement>) => {
          if ((e.key === ' ' || e.key === 'Enter') && !e.repeat && !disabled) {
            e.preventDefault();
            startHold();
          }
        }}
        onKeyUp={(e: React.KeyboardEvent<HTMLButtonElement>) => {
          if (e.key === ' ' || e.key === 'Enter') {
            if (!confirmedRef.current) endHold(true);
          }
        }}
        whileTap={disabled || prefersReducedMotion ? undefined : { scale: 0.985 }}
        className={cn(
          'ui-holdc',
          variant === 'secondary' ? 'ui-holdc--secondary btn-secondary' : 'btn-primary',
          isDanger && 'ui-holdc--danger',
          'relative h-7 overflow-hidden px-3 text-[12px] select-none transition-[background-color,border-color,box-shadow]',
          className,
        )}
        style={
          holding
            ? {
                borderColor: fillBg,
                boxShadow: `0 0 0 2px ${ringBg}`,
              }
            : isDanger && variant === 'secondary'
              ? {
                  borderColor: 'var(--signal-danger-line)',
                  color: 'var(--rose-text)',
                }
              : undefined
        }
      >
        <span
          className="relative z-[1] inline-flex items-center gap-1.5"
          style={{
            color:
              variant === 'secondary'
                ? isDanger
                  ? 'var(--rose-text)'
                  : 'var(--text-primary)'
                : 'var(--btn-primary-ink)',
          }}
        >
          <Icon
            size={12}
            weight="bold"
            color={
              variant === 'secondary'
                ? isDanger
                  ? 'var(--rose-text)'
                  : 'var(--emerald-text)'
                : 'currentColor'
            }
          />
          <span>{holding ? holdingLabel : label}</span>
        </span>

        <motion.span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-[2] inline-flex items-center justify-center gap-1.5 px-3 font-semibold whitespace-nowrap"
          style={{
            clipPath,
            backgroundColor: fillBg,
            color: fillFg,
          }}
        >
          <Icon size={12} weight="bold" />
          <span>{holding ? holdingLabel : label}</span>
        </motion.span>
      </motion.button>
      {hint && (
        <span className="ui-holdc__hint" role="status">
          {hintText}
        </span>
      )}
    </span>
  );
}
