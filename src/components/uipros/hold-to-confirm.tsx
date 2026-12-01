import type React from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { animate, motion, useMotionValue, useReducedMotion, useTransform } from 'motion/react';
import { Check } from '@phosphor-icons/react';
import { cn } from '@/lib/utils';

export interface HoldToConfirmProps {
  label: string;
  holdingLabel?: string;
  durationSec?: number;
  disabled?: boolean;
  onConfirm: () => void | Promise<void>;
  className?: string;
}

/**
 * Press-and-hold confirmation button for high-impact sign-off approvals.
 * Adapted from UIpros `motion/hold-to-confirm` into a compact 28px Linear primary control.
 */
export function HoldToConfirm({
  label,
  holdingLabel = 'Keep holding…',
  durationSec = 1.05,
  disabled = false,
  onConfirm,
  className,
}: HoldToConfirmProps) {
  const prefersReducedMotion = Boolean(useReducedMotion());
  const progress = useMotionValue(0);
  const scaleX = useTransform(progress, [0, 1], [0, 1]);
  const [holding, setHolding] = useState(false);
  const animRef = useRef<ReturnType<typeof animate> | null>(null);
  const confirmedRef = useRef(false);

  useEffect(() => {
    return () => {
      animRef.current?.stop();
    };
  }, []);

  const cancelHold = useCallback(() => {
    setHolding(false);
    animRef.current?.stop();
    animRef.current = animate(progress, 0, {
      duration: prefersReducedMotion ? 0 : 0.22,
      ease: 'easeOut',
    });
  }, [prefersReducedMotion, progress]);

  const startHold = useCallback(() => {
    if (disabled) return;
    confirmedRef.current = false;
    setHolding(true);
    animRef.current?.stop();
    progress.set(0);
    animRef.current = animate(progress, 1, {
      duration: prefersReducedMotion ? 0.35 : durationSec,
      ease: 'linear',
      onComplete: () => {
        if (confirmedRef.current) return;
        confirmedRef.current = true;
        setHolding(false);
        progress.set(0);
        void onConfirm();
      },
    });
  }, [disabled, durationSec, onConfirm, prefersReducedMotion, progress]);

  return (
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
      onPointerUp={() => {
        if (!confirmedRef.current) cancelHold();
      }}
      onPointerCancel={() => {
        if (!confirmedRef.current) cancelHold();
      }}
      onKeyDown={(e: React.KeyboardEvent<HTMLButtonElement>) => {
        if ((e.key === ' ' || e.key === 'Enter') && !e.repeat && !disabled) {
          e.preventDefault();
          startHold();
        }
      }}
      onKeyUp={(e: React.KeyboardEvent<HTMLButtonElement>) => {
        if (e.key === ' ' || e.key === 'Enter') {
          if (!confirmedRef.current) cancelHold();
        }
      }}
      whileTap={disabled || prefersReducedMotion ? undefined : { scale: 0.985 }}
      className={cn('btn-primary relative h-7 overflow-hidden px-3 select-none', className)}
    >
      <motion.span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 origin-left"
        style={{
          scaleX,
          backgroundColor: 'var(--emerald)',
          opacity: 0.36,
        }}
      />
      <span className="relative z-[1] inline-flex items-center gap-1.5">
        <Check size={12} weight="bold" />
        <span>{holding ? holdingLabel : label}</span>
      </span>
    </motion.button>
  );
}
