'use client';

import type { ComponentPropsWithRef, CSSProperties } from 'react';

/*
 * Skeleton – a single self-contained file, clean style (UIpros / AffectUI).
 * Skeleton: a shape that stands in for text, an avatar, or a control while data loads;
 * a soft sheen sweeps across all skeletons in step. Loading wraps an area with
 * role="status" + aria-busy and delays fade-in by 120ms so fast loads never flash.
 * Pass immediate to skip that delay for Suspense and network-refresh skeletons.
 */

type Length = number | string;

export type SkeletonProps = Omit<ComponentPropsWithRef<'span'>, 'children'> & {
  /** px or any CSS length */
  width?: Length;
  /** The shape's own height – px or any CSS length */
  height?: Length;
  /** Corner radius – px, "50%" for a circle */
  radius?: Length;
  /**
   * Sits the shape in a box as tall as the text line it replaces (true = 1lh, or a length),
   * centered in it so rows never jump when real text lands.
   */
  line?: boolean | Length;
};

export function Skeleton({
  width = '100%',
  height = 12,
  radius,
  line,
  className,
  style,
  ...rest
}: SkeletonProps) {
  const bar = (
    <span
      {...(line ? {} : rest)}
      className={['ui-sklc', line ? null : className].filter(Boolean).join(' ')}
      style={{ width, height, borderRadius: radius, ...(line ? null : style) }}
      aria-hidden="true"
    />
  );
  return (
    <>
      <style href="ui-skeleton-clean" precedence="default">
        {css}
      </style>
      {line ? (
        <span
          {...rest}
          className={['ui-sklc__line', className].filter(Boolean).join(' ')}
          style={{ height: line === true ? '1lh' : line, ...style } as CSSProperties}
          aria-hidden="true"
        >
          {bar}
        </span>
      ) : (
        bar
      )}
    </>
  );
}

export type LoadingProps = Omit<ComponentPropsWithRef<'div'>, 'role'> & {
  /** What loads, for screen readers – e.g. "Loading dependencies" */
  label?: string;
  /** Skip the 120ms fade-in. Use for Suspense fallbacks and network-refresh skeletons. */
  immediate?: boolean;
};

/**
 * Wraps the skeletons that stand in for one area: role="status" with aria-busy,
 * and a fade-in after 120ms so fast synchronous renders never flash.
 * immediate sets data-immediate="true" and --ui-sklc-delay: 0ms.
 */
export function Loading({
  label = 'Loading',
  immediate = false,
  className,
  children,
  ...rest
}: LoadingProps) {
  return (
    <div
      {...rest}
      className={['ui-sklc-loading', className].filter(Boolean).join(' ')}
      role="status"
      aria-busy="true"
      aria-label={label}
      data-immediate={immediate ? 'true' : undefined}
    >
      <style href="ui-skeleton-clean" precedence="default">
        {css}
      </style>
      {children}
    </div>
  );
}

const css = /* css */ `
.ui-sklc {
  --ui-sklc-fill: #e4e1d8;
  --ui-sklc-sheen: rgba(255, 255, 255, 0.96);
  --ui-sklc-speed: 0.95s;
  --ui-sklc-ease: var(--aui-ease, cubic-bezier(0.22, 1, 0.36, 1));

  position: relative;
  display: block;
  flex: none;
  box-sizing: border-box;
  max-width: 100%;
  overflow: hidden;
  border-radius: var(--aui-radius-sm, 2px);
  background: var(--ui-sklc-fill);
}
.ui-sklc::after {
  content: "";
  position: absolute;
  inset: 0;
  background: linear-gradient(90deg, transparent, var(--ui-sklc-sheen), transparent);
  translate: -100% 0;
  animation: ui-sklc-sweep var(--ui-sklc-speed) var(--ui-sklc-ease) infinite;
}
@keyframes ui-sklc-sweep { 65%, 100% { translate: 100% 0; } }

.ui-sklc__line { display: flex; align-items: center; min-width: 0; max-width: 100%; }

.ui-sklc-loading { --ui-sklc-delay: 120ms; animation: ui-sklc-in 120ms ease var(--ui-sklc-delay) both; }
.ui-sklc-loading[data-immediate='true'] { --ui-sklc-delay: 0ms; }
@keyframes ui-sklc-in { from { opacity: 0.4; } }

@media (prefers-reduced-motion: reduce) {
  .ui-sklc::after { display: none; }
}

:where(.dark, [data-theme="dark"]) .ui-sklc {
  --ui-sklc-fill: #232a36;
  --ui-sklc-sheen: rgba(255, 255, 255, 0.18);
}
`;
