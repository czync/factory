import React from 'react';
import { Dialog } from '@base-ui/react/dialog';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { X } from '@phosphor-icons/react';
import { cn } from '@/lib/utils';
import { AppIcon } from './Icon';
import { Button } from './Primitives';

export interface SlideDrawerProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: React.ReactNode;
  badge?: React.ReactNode;
  headerActions?: React.ReactNode;
  tabs?: React.ReactNode;
  footer?: React.ReactNode;
  width?: 'xs' | 'sm' | 'md' | 'lg';
  side?: 'right' | 'left';
  hideDefaultHeader?: boolean;
  backdropClassName?: string;
  popupClassName?: string;
  children: React.ReactNode;
}

const DRAWER_WIDTHS: Record<NonNullable<SlideDrawerProps['width']>, string> = {
  xs: '264px',
  sm: '460px',
  md: '560px',
  lg: '640px',
};

/**
 * Slide-over drawer built on @base-ui/react/dialog with 28px radius and 4px-grid spacing.
 */
export function SlideDrawer({
  open,
  onClose,
  title,
  badge,
  headerActions,
  tabs,
  footer,
  width = 'md',
  side = 'right',
  hideDefaultHeader = false,
  backdropClassName,
  popupClassName,
  children,
}: SlideDrawerProps) {
  const drawerWidth = DRAWER_WIDTHS[width];
  const prefersReducedMotion = Boolean(useReducedMotion());
  const offscreenX = side === 'right' ? '100%' : '-100%';

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          onClose();
        }
      }}
    >
      <AnimatePresence>
        {open && (
          <Dialog.Portal keepMounted>
            <Dialog.Backdrop
              render={
                <motion.div
                  initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0 }}
                  transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.2, ease: 'easeOut' }}
                  style={{ backdropFilter: 'blur(2px)' }}
                />
              }
              className={cn('bui-backdrop', backdropClassName)}
            />
            <Dialog.Popup
              data-side={side}
              render={
                <motion.div
                  initial={prefersReducedMotion ? { opacity: 0 } : { x: offscreenX, opacity: 0.96 }}
                  animate={{ x: 0, opacity: 1 }}
                  exit={prefersReducedMotion ? { opacity: 0 } : { x: offscreenX, opacity: 0.96 }}
                  transition={
                    prefersReducedMotion
                      ? { duration: 0 }
                      : { type: 'spring', stiffness: 420, damping: 38, mass: 0.85 }
                  }
                />
              }
              className={cn('bui-drawer-popup !transition-none', popupClassName)}
              style={{ ['--drawer-width' as string]: drawerWidth }}
            >
              {hideDefaultHeader ? (
                <>
                  <Dialog.Title className="mcp-sr-only">{title}</Dialog.Title>
                  {children}
                </>
              ) : (
                <>
                  <header
                    className="shrink-0 px-5 pt-4 pb-3"
                    style={tabs ? undefined : { borderBottom: '1px solid var(--border-hairline)' }}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0 flex-1 flex flex-wrap items-center gap-2">
                        <Dialog.Title
                          className="truncate text-[14px] font-semibold tracking-[-0.015em]"
                          style={{ color: 'var(--text-primary)' }}
                        >
                          {title}
                        </Dialog.Title>
                        {badge}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {headerActions}
                        <Dialog.Close
                          render={
                            <Button variant="ghost" size="sm" iconOnly aria-label="Close drawer">
                              <AppIcon icon={X} />
                            </Button>
                          }
                        />
                      </div>
                    </div>
                  </header>

                  {tabs && <div className="shrink-0 px-5">{tabs}</div>}

                  <div className="flex-1 overflow-y-auto overscroll-contain px-5 py-4">{children}</div>

                  {footer && (
                    <footer
                      className="shrink-0 flex items-center justify-between gap-3 px-5 py-3"
                      style={{ borderTop: '1px solid var(--border-hairline)' }}
                    >
                      {footer}
                    </footer>
                  )}
                </>
              )}
            </Dialog.Popup>
          </Dialog.Portal>
        )}
      </AnimatePresence>
    </Dialog.Root>
  );
}
