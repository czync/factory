import React from 'react';
import { Dialog } from '@base-ui/react/dialog';
import { X } from '@phosphor-icons/react';
import { AppIcon } from './ui/Icon';
import { Button } from './ui/Primitives';

export interface NativeDialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  headerExtra?: React.ReactNode;
  size?: 'md' | 'lg';
  children: React.ReactNode;
}

/**
 * Centered modal dialog powered by @base-ui/react/dialog (28px radius, generous 4px-grid padding).
 */
export function NativeDialog({
  open,
  onClose,
  title,
  headerExtra,
  size = 'lg',
  children,
}: NativeDialogProps) {
  const dialogWidth = size === 'md' ? '640px' : '880px';

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          onClose();
        }
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="bui-backdrop" />
        <Dialog.Popup
          className="bui-dialog-popup"
          style={{ ['--dialog-width' as string]: dialogWidth }}
        >
          <div
            className="flex items-center justify-between gap-3 px-5 py-3.5 shrink-0"
            style={{ borderBottom: '1px solid var(--border-hairline)' }}
          >
            <Dialog.Title
              className="truncate text-[14px] font-semibold tracking-[-0.02em]"
              style={{ color: 'var(--text-primary)' }}
            >
              {title}
            </Dialog.Title>
            <div className="flex items-center gap-2 shrink-0">
              {headerExtra}
              <Dialog.Close
                render={
                  <Button variant="ghost" size="sm" iconOnly aria-label="Close dialog">
                    <AppIcon icon={X} />
                  </Button>
                }
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto overscroll-contain px-5 py-4">{children}</div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
