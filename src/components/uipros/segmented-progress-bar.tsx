import { motion, useReducedMotion } from 'motion/react';
import { EASE_CALM } from '@/lib/motion';

export type ProgressSegmentState = 'done' | 'busy' | 'active' | 'pending';

export interface ProgressSegment {
  id: string;
  label?: string;
  state: ProgressSegmentState;
}

export interface SegmentedProgressBarProps {
  segments: readonly ProgressSegment[];
  ariaLabel: string;
  className?: string;
}

/**
 * Curated UIpros U6: 2px segmented step bar extracted from progress-tracker-clean.
 * Each segment fills smoothly left-to-right with scaleX (220ms EASE_CALM) and respects prefers-reduced-motion.
 */
export function SegmentedProgressBar({
  segments,
  ariaLabel,
  className = '',
}: SegmentedProgressBarProps) {
  const prefersReducedMotion = Boolean(useReducedMotion());
  const total = segments.length;
  const doneCount = segments.filter((s) => s.state === 'done').length;
  const allComplete = total > 0 && doneCount === total;

  return (
    <div
      role="progressbar"
      aria-label={ariaLabel}
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={doneCount}
      aria-valuetext={`${doneCount} of ${total} completed`}
      className={`flex w-full items-center gap-1 ${className}`.trim()}
    >
      {segments.map((seg) => {
        const scale =
          seg.state === 'done'
            ? 1
            : seg.state === 'busy'
              ? 0.68
              : seg.state === 'active'
                ? 0.24
                : 0;
        const fillColor = allComplete
          ? 'var(--emerald)'
          : seg.state === 'done'
            ? 'var(--emerald)'
            : 'var(--accent)';

        return (
          <span
            key={seg.id}
            title={seg.label}
            className="relative h-[2px] flex-1 overflow-hidden rounded-full"
            style={{ background: 'var(--bg-active)' }}
          >
            <motion.span
              initial={false}
              animate={{ scaleX: scale }}
              transition={
                prefersReducedMotion ? { duration: 0 } : { duration: 0.22, ease: EASE_CALM }
              }
              className="pointer-events-none absolute inset-0 origin-left rounded-full"
              style={{ background: fillColor }}
            />
          </span>
        );
      })}
    </div>
  );
}
