import { useEffect, useRef } from 'react';
import {
  AnimatePresence,
  animate,
  motion,
  useReducedMotion,
  useTime,
  useTransform,
} from 'motion/react';
import { cn } from '@/lib/utils';

export type BadgeExecutionState = 'idle' | 'processing' | 'success' | 'error';

export interface MultiStateBadgeProps {
  state: BadgeExecutionState;
  labels?: Partial<Record<BadgeExecutionState, string>>;
  className?: string;
}

const DEFAULT_LABELS: Record<BadgeExecutionState, string> = {
  idle: 'Ready',
  processing: 'Syncing',
  success: 'Synced',
  error: 'Offline cache',
};

const TONE_MAP: Record<BadgeExecutionState, { bg: string; border: string; fg: string }> = {
  idle: {
    bg: 'var(--bg-subtle)',
    border: 'var(--border-hairline)',
    fg: 'var(--text-secondary)',
  },
  processing: {
    bg: 'var(--accent-soft)',
    border: 'var(--accent-border)',
    fg: 'var(--accent-text)',
  },
  success: {
    bg: 'var(--emerald-soft)',
    border: 'var(--signal-ok-line)',
    fg: 'var(--emerald-text)',
  },
  error: {
    bg: 'var(--amber-soft)',
    border: 'var(--signal-warn-line)',
    fg: 'var(--amber-text)',
  },
};

function SpinnerGlyph({ reduced }: { reduced: boolean }) {
  const time = useTime();
  const rotate = useTransform(time, [0, 900], [0, 360], { clamp: false });

  return (
    <motion.span
      style={reduced ? undefined : { rotate }}
      className="inline-flex h-3 w-3 items-center justify-center"
      aria-hidden="true"
    >
      <svg
        width="12"
        height="12"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
      >
        <path d="M21 12a9 9 0 1 1-6.219-8.56" />
      </svg>
    </motion.span>
  );
}

function CheckGlyph({ reduced }: { reduced: boolean }) {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <motion.polyline
        points="4 12.5 9.5 18 20 6.5"
        initial={reduced ? { pathLength: 1 } : { pathLength: 0 }}
        animate={{ pathLength: 1 }}
        transition={reduced ? { duration: 0 } : { type: 'spring', stiffness: 260, damping: 24 }}
      />
    </svg>
  );
}

function AlertGlyph({ reduced }: { reduced: boolean }) {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <motion.circle
        cx="12"
        cy="12"
        r="9"
        initial={reduced ? { pathLength: 1 } : { pathLength: 0 }}
        animate={{ pathLength: 1 }}
        transition={reduced ? { duration: 0 } : { duration: 0.25 }}
      />
      <line x1="12" y1="8" x2="12" y2="12.5" />
      <circle cx="12" cy="16" r="0.8" fill="currentColor" stroke="none" />
    </svg>
  );
}

/**
 * Compact Linear-styled animated multi-state status badge.
 * Adapted from UIpros `motion/multi-state-badge` using factory tokens.
 */
export function MultiStateBadge({ state, labels, className }: MultiStateBadgeProps) {
  const prefersReducedMotion = Boolean(useReducedMotion());
  const badgeRef = useRef<HTMLDivElement>(null);
  const prevStateRef = useRef<BadgeExecutionState>(state);

  useEffect(() => {
    const el = badgeRef.current;
    if (!el || prefersReducedMotion || prevStateRef.current === state) {
      prevStateRef.current = state;
      return;
    }
    prevStateRef.current = state;

    if (state === 'error') {
      animate(el, { x: [0, -4, 4, -3, 0] }, { duration: 0.28, ease: 'easeInOut' });
    } else if (state === 'success') {
      animate(el, { scale: [1, 1.04, 1] }, { duration: 0.24, ease: 'easeOut' });
    }
  }, [prefersReducedMotion, state]);

  const tone = TONE_MAP[state];
  const labelText = labels?.[state] ?? DEFAULT_LABELS[state];

  return (
    <motion.div
      ref={badgeRef}
      layout={!prefersReducedMotion}
      transition={{ type: 'spring', stiffness: 460, damping: 32 }}
      className={cn(
        'inline-flex h-[22px] items-center gap-1.5 overflow-hidden rounded-[5px] px-2 text-[11px] font-medium whitespace-nowrap select-none',
        className,
      )}
      style={{
        backgroundColor: tone.bg,
        border: `1px solid ${tone.border}`,
        color: tone.fg,
      }}
    >
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span
          key={`icon-${state}`}
          initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, scale: 0.65 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.65 }}
          transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.14 }}
          className="inline-flex h-3 w-3 shrink-0 items-center justify-center"
        >
          {state === 'idle' ? (
            <span
              className="h-1.5 w-1.5 rounded-full"
              style={{ backgroundColor: 'var(--text-tertiary)' }}
              aria-hidden="true"
            />
          ) : state === 'processing' ? (
            <SpinnerGlyph reduced={prefersReducedMotion} />
          ) : state === 'success' ? (
            <CheckGlyph reduced={prefersReducedMotion} />
          ) : (
            <AlertGlyph reduced={prefersReducedMotion} />
          )}
        </motion.span>
      </AnimatePresence>

      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span
          key={`label-${state}-${labelText}`}
          initial={
            prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -6, filter: 'blur(3px)' }
          }
          animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
          exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: 6, filter: 'blur(3px)' }}
          transition={
            prefersReducedMotion ? { duration: 0.01 } : { duration: 0.16, ease: 'easeOut' }
          }
          className="leading-none"
        >
          {labelText}
        </motion.span>
      </AnimatePresence>
    </motion.div>
  );
}
