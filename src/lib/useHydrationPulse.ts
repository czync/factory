import { useEffect, useState } from 'react';
import { useReducedMotion } from 'motion/react';

/**
 * Derives a brief, zero-jank hydration skeleton pulse synchronously whenever an entity or
 * view key changes, then settles after `durationMs` via timer callback. Honors
 * `prefers-reduced-motion` and avoids synchronous setState inside effects.
 */
export function useHydrationPulse(
  key: string | null | undefined,
  durationMs = 0,
  pulseOnMount = false,
): boolean {
  const prefersReducedMotion = Boolean(useReducedMotion());
  const [settledKey, setSettledKey] = useState<string | null | undefined>(() =>
    pulseOnMount ? undefined : key,
  );

  const shouldPulse = Boolean(pulseOnMount && key && !prefersReducedMotion && durationMs > 0);

  useEffect(() => {
    if (!shouldPulse) return;
    const id = window.setTimeout(() => {
      setSettledKey(key);
    }, durationMs);

    return () => {
      window.clearTimeout(id);
    };
  }, [durationMs, key, shouldPulse]);

  return shouldPulse && settledKey !== key;
}
