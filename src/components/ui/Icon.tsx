import React from 'react';
import type { Icon as PhosphorIcon, IconWeight } from '@phosphor-icons/react';

export interface AppIconProps {
  icon: PhosphorIcon;
  className?: string;
  style?: React.CSSProperties;
  weight?: IconWeight;
  color?: string;
  size?: number;
}

/**
 * Phosphor Icons wrapper:
 * - Default icon body: 18px
 * - Default weight: "regular" (use "duotone" for active / accented states)
 * - Outer container: 24px × 24px transparent frame
 */
export function AppIcon({
  icon: IconComp,
  className = '',
  style,
  weight = 'regular',
  color,
  size = 18,
}: AppIconProps) {
  return (
    <span
      className={`inline-flex h-6 w-6 shrink-0 items-center justify-center bg-transparent ${className}`.trim()}
      style={style}
      aria-hidden="true"
    >
      <IconComp size={size} weight={weight} color={color} aria-hidden="true" />
    </span>
  );
}
