import { motion, useReducedMotion } from 'motion/react';
import { EASE_CALM } from '@/lib/motion';

export interface AgentProgressRingProps {
  completed: number;
  total: number;
  busy?: boolean;
  size?: number;
}

/**
 * SVG pathLength progress ring adapted from UIpros `boardui/agent-progress`.
 * Visually tracks step completion in Obsidian Dark & Porcelain Light.
 */
export function AgentProgressRing({
  completed,
  total,
  busy = false,
  size = 18,
}: AgentProgressRingProps) {
  const prefersReducedMotion = Boolean(useReducedMotion());
  const ratio = total > 0 ? Math.max(0, Math.min(1, completed / total)) : 0;
  const isComplete = total > 0 && completed >= total;

  return (
    <span
      className="relative inline-flex shrink-0 items-center justify-center"
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <svg viewBox="0 0 18 18" width={size} height={size} className="-rotate-90">
        <circle cx="9" cy="9" r="7" fill="none" stroke="var(--border-strong)" strokeWidth="2" />
        <motion.circle
          cx="9"
          cy="9"
          r="7"
          fill="none"
          stroke={isComplete ? 'var(--emerald)' : 'var(--accent)'}
          strokeWidth="2"
          strokeLinecap="round"
          initial={false}
          animate={{ pathLength: ratio }}
          transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.32, ease: EASE_CALM }}
        />
      </svg>
      {busy && !prefersReducedMotion && (
        <motion.span
          className="pointer-events-none absolute inset-0 rounded-full"
          style={{ border: '1.5px solid var(--accent)' }}
          animate={{ scale: [1, 1.35], opacity: [0.55, 0] }}
          transition={{ duration: 1.1, repeat: Infinity, ease: 'easeOut' }}
        />
      )}
    </span>
  );
}
