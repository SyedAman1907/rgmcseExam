import { ReactNode, useEffect } from 'react';
import { X } from 'lucide-react';

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  maxWidth?: 'max-w-md' | 'max-w-lg' | 'max-w-2xl' | 'max-w-3xl';
  footer?: ReactNode;
  children: ReactNode;
}

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  maxWidth = 'max-w-lg',
  footer,
  children,
}: ModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/40 backdrop-blur-xs"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`${maxWidth} w-full h-[100dvh] sm:h-auto sm:max-h-[90dvh] flex flex-col rounded-none sm:rounded-[22px] border-0 sm:border border-[var(--border-color)] bg-[var(--bg-secondary)] shadow-xl overflow-hidden pb-[env(safe-area-inset-bottom)]`}
      >
        <div className="px-4 sm:px-6 py-3.5 sm:py-4 border-b border-[var(--border-color)] flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-semibold tracking-tight truncate">{title}</h2>
            {subtitle && (
              <p className="text-xs text-[var(--text-secondary)] mt-0.5 truncate">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl hover:bg-[var(--bg-primary)] text-[var(--text-secondary)] transition shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 sm:p-6 overflow-y-auto space-y-4 text-sm flex-1">{children}</div>

        {footer && (
          <div className="px-4 sm:px-6 py-3 sm:py-4 border-t border-[var(--border-color)] bg-[var(--bg-primary)]/40 flex flex-wrap items-center justify-end gap-2.5 shrink-0">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
