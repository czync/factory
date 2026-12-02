import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { cn } from '@/lib/utils';

export interface CopyButtonProps {
  text: string;
  label?: string;
  copiedLabel?: string;
  variant?: 'ghost' | 'secondary';
  size?: 'sm' | 'md';
  accentOutline?: boolean;
  resetDelay?: number;
  onCopied?: (text: string) => void;
  ariaLabel?: string;
  className?: string;
  icon?: 'clipboard' | 'record';
}

function ClipboardGlyph() {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect width="8" height="4" x="8" y="2" rx="1" ry="1" />
      <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" />
    </svg>
  );
}

function RecordGlyph() {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="8" />
      <circle cx="12" cy="12" r="3.5" fill="var(--rose)" stroke="none" />
    </svg>
  );
}

function AnimatedCheckGlyph({ reduced }: { reduced: boolean }) {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <motion.path
        d="M4 12.5l5 5L20 6.5"
        initial={reduced ? { pathLength: 1 } : { pathLength: 0 }}
        animate={{ pathLength: 1 }}
        transition={
          reduced ? { duration: 0 } : { type: 'spring', stiffness: 360, damping: 28, delay: 0.04 }
        }
      />
    </svg>
  );
}

async function copyTextSafe(value: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    // Fallback below
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = value;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    document.execCommand('copy');
    textarea.remove();
    return true;
  } catch {
    return false;
  }
}

/**
 * Morphing copy button with blur crossfade and SVG pathLength check draw-in.
 * Adapted from UIpros `motion/copy-button` & `boardui/TicketLinkIcon`.
 */
export function CopyButton({
  text,
  label = 'Copy',
  copiedLabel = 'Copied',
  variant = 'ghost',
  size = 'sm',
  accentOutline = false,
  resetDelay = 1800,
  onCopied,
  ariaLabel,
  className,
  icon = 'clipboard',
}: CopyButtonProps) {
  const prefersReducedMotion = Boolean(useReducedMotion());
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const handleClick = useCallback(async () => {
    const ok = await copyTextSafe(text);
    if (!ok) return;
    setCopied(true);
    onCopied?.(text);
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }
    timerRef.current = window.setTimeout(() => {
      setCopied(false);
      timerRef.current = null;
    }, resetDelay);
  }, [onCopied, resetDelay, text]);

  return (
    <button
      type="button"
      onClick={() => void handleClick()}
      aria-label={ariaLabel ?? (copied ? copiedLabel : label)}
      className={cn(
        variant === 'secondary' ? 'btn-secondary' : 'btn-ghost',
        size === 'md'
          ? 'h-[34px] px-[13px] text-[13.5px] shrink-0 overflow-hidden'
          : 'h-7 px-2.5 text-[12px] shrink-0 overflow-hidden',
        className,
      )}
      style={
        copied
          ? {
              borderColor: 'var(--signal-ok-line)',
              color: 'var(--emerald-text)',
            }
          : accentOutline
            ? {
                borderColor: 'var(--accent-border)',
                color: 'var(--accent-text)',
              }
            : undefined
      }
    >
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span
          key={copied ? 'copied' : 'copy'}
          initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, filter: 'blur(3px)' }}
          animate={{ opacity: 1, filter: 'blur(0px)' }}
          exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, filter: 'blur(3px)' }}
          transition={
            prefersReducedMotion
              ? { duration: 0.01 }
              : { type: 'spring', stiffness: 320, damping: 24 }
          }
          className="inline-flex items-center gap-1.5 whitespace-nowrap"
        >
          <span className="inline-flex items-center shrink-0">
            {copied ? (
              <AnimatedCheckGlyph reduced={prefersReducedMotion} />
            ) : icon === 'record' ? (
              <RecordGlyph />
            ) : (
              <ClipboardGlyph />
            )}
          </span>
          <span>{copied ? copiedLabel : label}</span>
        </motion.span>
      </AnimatePresence>
    </button>
  );
}
