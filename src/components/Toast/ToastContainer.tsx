import { useEffect, useRef, useState } from 'react';
import type { Toast, ToastType } from '../../utils/useToast';

interface ToastContainerProps {
  toasts: Toast[];
  onRemove: (id: string) => void;
}

export function ToastContainer({ toasts, onRemove }: ToastContainerProps) {
  if (toasts.length === 0) return null;

  // DT-AI-16: stay above the sticky header (z-index 100) and below blocking
  // modals (z-200); anchor at bottom on mobile so the wrapped mobile header
  // never hides notifications, and at top-24 on desktop so the 85px header
  // never clips the top edge.
  return (
    <div
      role="region"
      aria-label="Notifications"
      className="fixed bottom-4 left-4 right-4 z-[150] flex flex-col gap-2 sm:bottom-auto sm:left-auto sm:top-24 sm:right-4 sm:max-w-sm"
    >
      {toasts.map(toast => (
        <ToastItem key={toast.id} toast={toast} onRemove={onRemove} />
      ))}
    </div>
  );
}

interface ToastItemProps {
  toast: Toast;
  onRemove: (id: string) => void;
}

function ToastItem({ toast, onRemove }: ToastItemProps) {
  const styles: Record<ToastType, string> = {
    success: 'bg-emerald-700 border-emerald-800',
    error: 'bg-red-700 border-red-800',
    warning: 'bg-amber-800 border-amber-900',
    info: 'bg-blue-700 border-blue-800',
  };

  const icons: Record<ToastType, string> = {
    success: '✓',
    error: '✕',
    warning: '⚠',
    info: 'ℹ',
  };

  // DT-AI-16: toasts with an action pause auto-dismiss while the pointer or
  // keyboard focus is on the toast; the remaining time carries over on resume.
  // Toasts without an action keep the original set-it-and-forget timing.
  const hasAction = Boolean(toast.action);
  const [paused, setPaused] = useState(false);
  const remainingRef = useRef(toast.duration ?? 0);

  useEffect(() => {
    if (!toast.duration || toast.duration <= 0) return;
    if (hasAction && paused) return;
    const startedAt = Date.now();
    const timer = window.setTimeout(() => onRemove(toast.id), remainingRef.current);
    return () => {
      window.clearTimeout(timer);
      remainingRef.current = Math.max(0, remainingRef.current - (Date.now() - startedAt));
    };
  }, [toast.id, toast.duration, hasAction, paused, onRemove]);

  const holdDismissal = hasAction ? () => setPaused(true) : undefined;
  const releaseDismissal = hasAction ? () => setPaused(false) : undefined;

  return (
    <div
      className={`
        ${styles[toast.type]}
        text-white px-4 py-3 rounded-lg shadow-lg
        border-l-4 flex items-start gap-3
        animate-slide-in-right motion-reduce:animate-none
      `}
      data-testid="toast-item"
      role={toast.type === 'error' ? 'alert' : 'status'}
      aria-live={toast.type === 'error' ? 'assertive' : 'polite'}
      onMouseEnter={holdDismissal}
      onMouseLeave={releaseDismissal}
      onFocusCapture={holdDismissal}
      onBlurCapture={releaseDismissal}
    >
      <span aria-hidden="true" className="text-lg font-bold flex-shrink-0">
        {icons[toast.type]}
      </span>
      <div className="flex-1 text-sm font-medium">
        {toast.message}
        {toast.action && (
          <button
            type="button"
            data-testid="toast-action"
            onClick={() => {
              onRemove(toast.id);
              toast.action!.onSelect();
            }}
            className="ml-2 rounded border border-white/70 bg-white/15 px-2 py-0.5 text-xs font-semibold text-white hover:bg-white/25 focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            {toast.action.label}
          </button>
        )}
      </div>
      <button
        type="button"
        title="Dismiss notification"
        onClick={() => onRemove(toast.id)}
        className="text-white hover:text-white/80 flex-shrink-0 rounded px-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
      >
        ×
      </button>
    </div>
  );
}
