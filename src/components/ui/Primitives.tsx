import React, { useId } from 'react';
import { Button as ButtonPrimitive } from '@base-ui/react/button';
import { Checkbox as CheckboxPrimitive } from '@base-ui/react/checkbox';
import { Collapsible as CollapsiblePrimitive } from '@base-ui/react/collapsible';
import { Select as SelectPrimitive } from '@base-ui/react/select';
import { Tabs as TabsPrimitive } from '@base-ui/react/tabs';
import { Tooltip as TooltipPrimitive } from '@base-ui/react/tooltip';
import { LayoutGroup, motion, useReducedMotion } from 'motion/react';
import { CaretRight, CaretUpDown, Check } from '@phosphor-icons/react';
import { SPRING_CHECK, SPRING_INDICATOR, SPRING_TACTILE, TAP_PRESS } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { CopyButton } from '../uipros/copy-button';
import { AppIcon } from './Icon';

export type SignalTone = 'neutral' | 'accent' | 'ok' | 'warn' | 'danger';

/* ==========================================================================
   Button — Crisp Flat Control (8px radius, 4px grid)
   ========================================================================== */

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'xs' | 'sm' | 'md';

export interface ButtonProps extends Omit<ButtonPrimitive.Props, 'className' | 'render'> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  iconOnly?: boolean;
  className?: string;
}

const BUTTON_SIZE_CLASSES: Record<ButtonSize, string> = {
  xs: 'h-6 px-2 text-[11.5px]',
  sm: 'h-7 px-2.5 text-[12px]',
  md: 'h-8 px-3 text-[12.5px]',
};

const BUTTON_ICON_SIZE_CLASSES: Record<ButtonSize, string> = {
  xs: 'h-6 w-6 p-0',
  sm: 'h-7 w-7 p-0',
  md: 'h-8 w-8 p-0',
};

const BUTTON_VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary: 'mcp-btn-primary',
  secondary: 'mcp-btn-secondary',
  ghost: 'mcp-btn-ghost',
  danger: 'mcp-btn-danger',
};

export function Button({
  variant = 'secondary',
  size = 'sm',
  iconOnly = false,
  className = '',
  type = 'button',
  disabled = false,
  children,
  ...rest
}: ButtonProps) {
  const prefersReducedMotion = Boolean(useReducedMotion());
  const sizeClass = iconOnly ? BUTTON_ICON_SIZE_CLASSES[size] : BUTTON_SIZE_CLASSES[size];
  return (
    <ButtonPrimitive
      type={type}
      disabled={disabled}
      className={cn('mcp-btn', BUTTON_VARIANT_CLASSES[variant], sizeClass, className)}
      render={
        <motion.button
          whileTap={disabled || prefersReducedMotion ? undefined : TAP_PRESS}
          transition={SPRING_TACTILE}
        />
      }
      {...rest}
    >
      {children}
    </ButtonPrimitive>
  );
}

/* ==========================================================================
   StatusDot — Crisp Semantic Status Indicator
   ========================================================================== */

export interface StatusDotProps {
  tone: SignalTone;
  label: string;
  sublabel?: string;
  mono?: boolean;
  pulse?: boolean;
  className?: string;
}

const STATUS_DOT_STYLES: Record<SignalTone, { dot: string; text: string }> = {
  neutral: { dot: 'var(--ink-secondary)', text: 'var(--ink-secondary)' },
  accent: { dot: 'var(--accent)', text: 'var(--accent-text)' },
  ok: { dot: 'var(--signal-ok)', text: 'var(--ink)' },
  warn: { dot: 'var(--signal-warn)', text: 'var(--amber-text)' },
  danger: { dot: 'var(--signal-danger)', text: 'var(--rose-text)' },
};

export function StatusDot({
  tone,
  label,
  sublabel,
  mono = false,
  pulse = false,
  className = '',
}: StatusDotProps) {
  const prefersReducedMotion = Boolean(useReducedMotion());
  const style = STATUS_DOT_STYLES[tone];
  return (
    <span className={cn('inline-flex items-center gap-2 min-w-0', className)}>
      {pulse ? (
        <span
          className="relative inline-flex h-2 w-2 shrink-0 items-center justify-center"
          aria-hidden="true"
        >
          <motion.span
            className="pointer-events-none absolute inset-0 rounded-full"
            style={{ border: `1px solid ${style.dot}` }}
            initial={
              prefersReducedMotion ? { scale: 1.6, opacity: 0.28 } : { scale: 1, opacity: 0.45 }
            }
            animate={
              prefersReducedMotion
                ? { scale: 1.6, opacity: 0.28 }
                : { scale: [1, 2.2], opacity: [0.45, 0] }
            }
            transition={
              prefersReducedMotion
                ? { duration: 0 }
                : { duration: 2.4, repeat: Infinity, repeatDelay: 0.4, ease: 'easeOut' }
            }
          />
          <span
            className="relative h-[7px] w-[7px] rounded-full"
            style={{ backgroundColor: style.dot }}
          />
        </span>
      ) : (
        <span
          className="h-[7px] w-[7px] rounded-full shrink-0"
          style={{ backgroundColor: style.dot }}
          aria-hidden="true"
        />
      )}
      <span
        className={cn(
          'truncate text-[12px] font-medium leading-[1.4]',
          mono && 'font-mono-tabular',
        )}
        style={{ color: style.text }}
      >
        {label}
      </span>
      {sublabel && (
        <span
          className={cn('truncate text-[11.5px] leading-[1.4]', mono && 'font-mono-tabular')}
          style={{ color: 'var(--ink-secondary)' }}
        >
          {sublabel}
        </span>
      )}
    </span>
  );
}

/* ==========================================================================
   Badge — Crisp Semantic Tag (8px radius)
   ========================================================================== */

export interface BadgeProps {
  tone?: SignalTone;
  mono?: boolean;
  children: React.ReactNode;
  className?: string;
}

const BADGE_STYLES: Record<SignalTone, { bg: string; border: string; text: string }> = {
  neutral: { bg: 'var(--bg-well)', border: 'var(--line)', text: 'var(--ink-secondary)' },
  accent: { bg: 'var(--accent-soft)', border: 'var(--accent-line)', text: 'var(--accent-text)' },
  ok: {
    bg: 'var(--signal-ok-soft)',
    border: 'var(--signal-ok-line)',
    text: 'var(--emerald-text)',
  },
  warn: {
    bg: 'var(--signal-warn-soft)',
    border: 'var(--signal-warn-line)',
    text: 'var(--amber-text)',
  },
  danger: {
    bg: 'var(--signal-danger-soft)',
    border: 'var(--signal-danger-line)',
    text: 'var(--rose-text)',
  },
};

export function Badge({ tone = 'neutral', mono = false, children, className = '' }: BadgeProps) {
  const s = BADGE_STYLES[tone];
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-[5px] px-1.5 py-0.5 text-[11px] font-medium leading-none whitespace-nowrap',
        mono && 'font-mono-tabular',
        className,
      )}
      style={{
        backgroundColor: s.bg,
        border: `1px solid ${s.border}`,
        color: s.text,
      }}
    >
      {children}
    </span>
  );
}

/* ==========================================================================
   HairlineTabs — Base UI Tabs + Horizontal 2px Accent Underline
   ========================================================================== */

export interface HairlineTabOption<T extends string> {
  value: T;
  label: string;
  count?: number;
  dotTone?: SignalTone;
  disabled?: boolean;
  id?: string;
}

export interface HairlineTabsProps<T extends string> {
  options: readonly HairlineTabOption<T>[];
  value: T;
  onChange: (value: T) => void;
  ariaLabel: string;
  size?: 'sm' | 'md';
  activationMode?: 'automatic' | 'manual';
  className?: string;
}

const DOT_TONE_COLOR: Record<SignalTone, string> = {
  neutral: 'var(--ink-secondary)',
  accent: 'var(--accent)',
  ok: 'var(--signal-ok)',
  warn: 'var(--signal-warn)',
  danger: 'var(--signal-danger)',
};

export function HairlineTabs<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  size = 'md',
  activationMode = 'automatic',
  className = '',
}: HairlineTabsProps<T>) {
  const groupId = useId();
  const prefersReducedMotion = Boolean(useReducedMotion());

  return (
    <LayoutGroup id={groupId}>
      <TabsPrimitive.Root
        value={value}
        onValueChange={(next) => {
          if (next !== null) {
            onChange(next as T);
          }
        }}
        className={className}
      >
        <TabsPrimitive.List
          aria-label={ariaLabel}
          activateOnFocus={activationMode === 'automatic'}
          loopFocus
          className="mcp-tablist"
        >
          {options.map((opt) => {
            const active = opt.value === value;
            return (
              <TabsPrimitive.Tab
                key={opt.value}
                id={opt.id}
                value={opt.value}
                disabled={opt.disabled}
                data-motion-indicator="true"
                className={cn(
                  'mcp-tab',
                  size === 'sm' ? 'h-8 px-0.5 text-[12.5px]' : 'h-9 px-0.5 text-[13px]',
                )}
              >
                {opt.dotTone && (
                  <span
                    className="h-[7px] w-[7px] rounded-full shrink-0"
                    style={{ backgroundColor: DOT_TONE_COLOR[opt.dotTone] }}
                    aria-hidden="true"
                  />
                )}
                <span>{opt.label}</span>
                {opt.count !== undefined && (
                  <span
                    className="font-mono-tabular text-[11px]"
                    style={{ color: active ? 'var(--accent-text)' : 'var(--ink-secondary)' }}
                  >
                    {opt.count}
                  </span>
                )}
                {active && (
                  <motion.span
                    layoutId={prefersReducedMotion ? undefined : `${groupId}-underline`}
                    transition={prefersReducedMotion ? { duration: 0 } : SPRING_INDICATOR}
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0 bottom-0 border-b-2 border-[var(--accent)]"
                  />
                )}
              </TabsPrimitive.Tab>
            );
          })}
        </TabsPrimitive.List>
      </TabsPrimitive.Root>
    </LayoutGroup>
  );
}

/* ==========================================================================
   SelectField — Base UI Select (8px trigger, 20px popup)
   ========================================================================== */

export interface SelectFieldOption<T extends string> {
  value: T;
  label: string;
  disabled?: boolean;
}

export interface SelectFieldProps<T extends string> {
  value: T;
  onChange: (value: T) => void;
  options: readonly SelectFieldOption<T>[];
  ariaLabel: string;
  placeholder?: string;
  mono?: boolean;
  size?: 'sm' | 'md';
  disabled?: boolean;
  className?: string;
  triggerClassName?: string;
}

export function SelectField<T extends string>({
  value,
  onChange,
  options,
  ariaLabel,
  placeholder,
  mono = false,
  size = 'sm',
  disabled = false,
  className,
  triggerClassName,
}: SelectFieldProps<T>) {
  return (
    <SelectPrimitive.Root<T>
      value={value}
      disabled={disabled}
      items={options}
      onValueChange={(next) => {
        if (next !== null) {
          onChange(next);
        }
      }}
    >
      <SelectPrimitive.Trigger
        aria-label={ariaLabel}
        className={cn(
          'inline-flex items-center justify-between gap-2 rounded-[5px] cursor-pointer outline-none transition-[background-color,border-color,transform] duration-150 active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-[var(--accent)] disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap',
          size === 'sm' ? 'h-7 px-2.5 text-[12px]' : 'h-8 px-3 text-[12.5px]',
          mono && 'font-mono-tabular',
          className,
          triggerClassName,
        )}
        style={{
          backgroundColor: 'var(--bg-subtle)',
          border: '1px solid var(--border-hairline)',
          color: 'var(--text-primary)',
          boxShadow: 'none',
        }}
      >
        <SelectPrimitive.Value placeholder={placeholder} className="truncate text-left" />
        <SelectPrimitive.Icon className="flex shrink-0">
          <AppIcon icon={CaretUpDown} style={{ color: 'var(--ink-secondary)' }} />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>

      <SelectPrimitive.Portal>
        <SelectPrimitive.Positioner
          side="bottom"
          sideOffset={8}
          align="start"
          alignItemWithTrigger={false}
          className="z-[60]"
        >
          <SelectPrimitive.Popup className="bui-select-popup">
            <SelectPrimitive.List>
              {options.map((opt) => (
                <SelectPrimitive.Item
                  key={opt.value}
                  value={opt.value}
                  disabled={opt.disabled}
                  className={cn('bui-select-item', mono && 'font-mono-tabular')}
                >
                  <SelectPrimitive.ItemText className="truncate">
                    {opt.label}
                  </SelectPrimitive.ItemText>
                  <SelectPrimitive.ItemIndicator className="flex shrink-0">
                    <AppIcon icon={Check} weight="bold" style={{ color: 'var(--accent)' }} />
                  </SelectPrimitive.ItemIndicator>
                </SelectPrimitive.Item>
              ))}
            </SelectPrimitive.List>
          </SelectPrimitive.Popup>
        </SelectPrimitive.Positioner>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
}

/* ==========================================================================
   CheckboxField — Base UI Checkbox
   ========================================================================== */

export interface CheckboxFieldProps {
  checked: boolean;
  indeterminate?: boolean;
  disabled?: boolean;
  onCheckedChange: (checked: boolean) => void;
  ariaLabel?: string;
  className?: string;
}

export function CheckboxField({
  checked,
  indeterminate = false,
  disabled = false,
  onCheckedChange,
  ariaLabel,
  className,
}: CheckboxFieldProps) {
  const prefersReducedMotion = Boolean(useReducedMotion());
  const checkTransition = prefersReducedMotion ? { duration: 0 } : SPRING_CHECK;

  return (
    <CheckboxPrimitive.Root
      checked={checked}
      indeterminate={indeterminate}
      disabled={disabled}
      aria-label={ariaLabel}
      onCheckedChange={(next) => onCheckedChange(next)}
      className={cn('bui-checkbox', className)}
      render={
        <motion.span
          whileTap={disabled || prefersReducedMotion ? undefined : { scale: 0.92 }}
          transition={SPRING_TACTILE}
        />
      }
    >
      <CheckboxPrimitive.Indicator
        keepMounted
        className="flex items-center justify-center pointer-events-none"
      >
        <motion.svg
          viewBox="0 0 12 12"
          className="h-3.5 w-3.5 pointer-events-none"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.75}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <motion.path
            d="M2.25 6.25L4.75 8.75L9.75 3.5"
            initial={false}
            animate={{
              pathLength: checked && !indeterminate ? 1 : 0,
              opacity: checked && !indeterminate ? 1 : 0,
            }}
            transition={checkTransition}
          />
          <motion.path
            d="M2.5 6h7"
            initial={false}
            animate={{
              pathLength: indeterminate ? 1 : 0,
              opacity: indeterminate ? 1 : 0,
            }}
            transition={checkTransition}
          />
        </motion.svg>
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  );
}

/* ==========================================================================
   TooltipProvider & Tooltip — Base UI Tooltip
   ========================================================================== */

export function TooltipProvider({
  delay = 240,
  closeDelay = 0,
  children,
}: {
  delay?: number;
  closeDelay?: number;
  children: React.ReactNode;
}) {
  return (
    <TooltipPrimitive.Provider delay={delay} closeDelay={closeDelay}>
      {children}
    </TooltipPrimitive.Provider>
  );
}

export interface TooltipProps {
  content: React.ReactNode;
  children: React.ReactElement;
  side?: 'top' | 'bottom' | 'left' | 'right';
  align?: 'start' | 'center' | 'end';
  sideOffset?: number;
  disabled?: boolean;
}

export function Tooltip({
  content,
  children,
  side = 'top',
  align = 'center',
  sideOffset = 8,
  disabled = false,
}: TooltipProps) {
  if (disabled || !content) {
    return children;
  }

  return (
    <TooltipPrimitive.Root>
      <TooltipPrimitive.Trigger render={children} />
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Positioner
          side={side}
          align={align}
          sideOffset={sideOffset}
          className="z-[65]"
        >
          <TooltipPrimitive.Popup className="bui-tooltip-popup">{content}</TooltipPrimitive.Popup>
        </TooltipPrimitive.Positioner>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
}

/* ==========================================================================
   CollapsiblePanel — Base UI Collapsible Disclosure
   ========================================================================== */

export interface CollapsiblePanelProps {
  trigger: React.ReactNode;
  children: React.ReactNode;
  defaultOpen?: boolean;
  className?: string;
  triggerClassName?: string;
  panelClassName?: string;
}

export function CollapsiblePanel({
  trigger,
  children,
  defaultOpen = false,
  className,
  triggerClassName,
  panelClassName,
}: CollapsiblePanelProps) {
  return (
    <CollapsiblePrimitive.Root defaultOpen={defaultOpen} className={className}>
      <CollapsiblePrimitive.Trigger
        className={cn(
          'group inline-flex items-center gap-1.5 text-[12px] font-medium select-none cursor-pointer outline-none focus-visible:outline-2 focus-visible:outline-[var(--accent)] rounded-[5px]',
          triggerClassName,
        )}
        style={{ color: 'var(--accent-text)' }}
      >
        <AppIcon
          icon={CaretRight}
          className="transition-transform duration-150 group-data-[panel-open]:rotate-90"
        />
        {trigger}
      </CollapsiblePrimitive.Trigger>
      <CollapsiblePrimitive.Panel className={cn('bui-collapsible-panel', panelClassName)}>
        {children}
      </CollapsiblePrimitive.Panel>
    </CollapsiblePrimitive.Root>
  );
}

/* ==========================================================================
   CopyCommandBar — Monospace CLI Snippet with Intent-Revealed Copy
   ========================================================================== */

export interface CopyCommandBarProps {
  command: string;
  label?: string;
  description?: string;
  prefix?: string;
  onCopy?: (command: string) => void;
  className?: string;
}

export function CopyCommandBar({
  command,
  label,
  prefix = '$',
  onCopy,
  className = '',
}: CopyCommandBarProps) {
  return (
    <div
      className={cn('flex items-center justify-between gap-3 rounded-[7px] px-3.5 py-2', className)}
      style={{
        background: 'var(--bg-canvas)',
        border: '1px solid var(--border-hairline)',
      }}
    >
      <div className="flex items-center gap-2 min-w-0 flex-1 overflow-x-auto">
        {prefix && (
          <span
            className="font-mono-tabular text-[11.5px] select-none shrink-0"
            style={{ color: 'var(--accent-text)' }}
            aria-hidden="true"
          >
            {prefix}
          </span>
        )}
        <code
          className="font-mono-tabular text-[11.5px] whitespace-nowrap select-all"
          style={{ color: 'var(--text-primary)' }}
        >
          {command}
        </code>
      </div>
      <CopyButton
        text={command}
        label="Copy"
        copiedLabel="Copied"
        variant="ghost"
        ariaLabel={`Copy command: ${label ?? command}`}
        onCopied={onCopy}
        className="h-6 px-2 text-[11.5px]"
      />
    </div>
  );
}

/* ==========================================================================
   Kbd — Platform-Aware Keyboard Shortcut Indicator (from UIpros kbd-clean)
   ========================================================================== */

type NamedKeyMeta = {
  mac: string;
  other: string;
  spoken: [mac: string, other: string];
};

const NAMED_KEYS: Record<string, NamedKeyMeta> = {
  mod: { mac: '⌘', other: 'Ctrl', spoken: ['Command', 'Control'] },
  cmd: { mac: '⌘', other: '⌘', spoken: ['Command', 'Command'] },
  ctrl: { mac: '⌃', other: 'Ctrl', spoken: ['Control', 'Control'] },
  alt: { mac: '⌥', other: 'Alt', spoken: ['Option', 'Alt'] },
  shift: { mac: '⇧', other: 'Shift', spoken: ['Shift', 'Shift'] },
  enter: { mac: '↵', other: 'Enter', spoken: ['Return', 'Enter'] },
  esc: { mac: 'Esc', other: 'Esc', spoken: ['Escape', 'Escape'] },
  tab: { mac: 'Tab', other: 'Tab', spoken: ['Tab', 'Tab'] },
  space: { mac: 'Space', other: 'Space', spoken: ['Space', 'Space'] },
  backspace: { mac: '⌫', other: 'Backspace', spoken: ['Delete', 'Backspace'] },
  delete: { mac: '⌦', other: 'Del', spoken: ['Forward delete', 'Delete'] },
  up: { mac: '↑', other: '↑', spoken: ['Up arrow', 'Up arrow'] },
  down: { mac: '↓', other: '↓', spoken: ['Down arrow', 'Down arrow'] },
  left: { mac: '←', other: '←', spoken: ['Left arrow', 'Left arrow'] },
  right: { mac: '→', other: '→', spoken: ['Right arrow', 'Right arrow'] },
};

const KEY_ALIASES: Record<string, string> = {
  command: 'cmd',
  meta: 'cmd',
  '⌘': 'mod',
  control: 'ctrl',
  option: 'alt',
  opt: 'alt',
  return: 'enter',
  escape: 'esc',
  del: 'delete',
  arrowup: 'up',
  arrowdown: 'down',
  arrowleft: 'left',
  arrowright: 'right',
};

function detectMacPlatform(): boolean {
  if (typeof navigator === 'undefined') return true;
  const platform =
    (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ??
    navigator.platform ??
    navigator.userAgent ??
    '';
  return /mac|iphone|ipad|ipod/i.test(platform);
}

export function formatPlatformShortcut(keys: string): { label: string; spoken: string } {
  const isMac = detectMacPlatform();
  const rawTokens = keys
    .split('+')
    .map((part) => part.trim())
    .filter(Boolean);
  const resolved = rawTokens.map((raw) => {
    const id = KEY_ALIASES[raw.toLowerCase()] ?? raw.toLowerCase();
    const named = NAMED_KEYS[id];
    if (named) {
      return {
        label: isMac ? named.mac : named.other,
        spoken: named.spoken[isMac ? 0 : 1],
      };
    }
    const label = raw.length === 1 ? raw.toUpperCase() : raw;
    return { label, spoken: label };
  });
  return {
    label: resolved.map((r) => r.label).join(isMac ? '' : '+'),
    spoken: resolved.map((r) => r.spoken).join(' '),
  };
}

export interface KbdProps {
  children?: React.ReactNode;
  shortcut?: string;
  className?: string;
}

export function Kbd({ children, shortcut, className = '' }: KbdProps) {
  const mapped = shortcut ? formatPlatformShortcut(shortcut) : null;
  return (
    <kbd className={className} aria-label={mapped?.spoken}>
      {mapped ? mapped.label : children}
    </kbd>
  );
}

/* ==========================================================================
   EmptyState — Clean Empty Placeholder
   ========================================================================== */

export interface EmptyStateProps {
  icon?: React.ReactNode;
  title: string;
  description?: string;
  action?: React.ReactNode;
  className?: string;
}

export function EmptyState({ icon, title, action, className = '' }: EmptyStateProps) {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center gap-2.5 px-6 py-10 text-center',
        className,
      )}
    >
      {icon && <div style={{ color: 'var(--text-secondary)' }}>{icon}</div>}
      <p className="text-[13px] font-medium" style={{ color: 'var(--text-primary)' }}>
        {title}
      </p>
      {action && <div className="pt-1">{action}</div>}
    </div>
  );
}
