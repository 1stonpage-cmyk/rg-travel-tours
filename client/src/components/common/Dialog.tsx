import { useEffect, useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * A hand-rolled accessible dialog — no `@radix-ui/react-dialog` (not in
 * `client/package.json`, and "no new libraries" is explicit for the
 * "Get a fixed quote" popup task, 2026-12-01). Focus trap, Esc-closes,
 * overlay click-closes, body scroll lock, and a full-screen sheet below the
 * `sm` breakpoint (360px) per that task's own spec.
 *
 * jsdom has no layout engine and no native `<dialog>`/`showModal()` support
 * worth relying on, so this is a plain `div` + manual `Tab`/`Shift+Tab`
 * trap — the same "degrade gracefully, verify in a real browser" posture
 * `FloatingWhatsApp.tsx`'s own `IntersectionObserver` guard takes.
 */
const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

export default function Dialog({
  open,
  onClose,
  title,
  children,
  className,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  className?: string;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const lastFocused = useRef<HTMLElement | null>(null);
  // `onClose` read through a ref, never as an effect dependency: a caller
  // that doesn't memoize its close handler (QuoteRequestPopup's own
  // `handleClose`, recreated on every keystroke-driven re-render) would
  // otherwise retrigger this effect on every render while open — tearing
  // down and reinstalling the focus trap, which yanks focus back to the
  // first focusable element on every character typed into any field.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    lastFocused.current = document.activeElement as HTMLElement | null;
    const panel = panelRef.current;
    const firstFocusable = panel?.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
    (firstFocusable ?? panel)?.focus();

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const nodes = panel?.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
      if (!nodes || nodes.length === 0) return;
      const first = nodes[0]!;
      const last = nodes[nodes.length - 1]!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
    // Capture phase: this dialog's Esc/Tab handling must win over anything
    // else listening on the page behind it.
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      document.body.style.overflow = previousOverflow;
      lastFocused.current?.focus();
    };
  }, [open]);

  if (!open) return null;

  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-stretch justify-center sm:items-center sm:p-4">
      <div aria-hidden="true" onClick={onClose} className="bg-brand-blue-950/60 absolute inset-0" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={cn(
          'bg-background relative z-10 flex h-full w-full flex-col overflow-y-auto p-5 shadow-xl sm:h-auto sm:max-h-[90vh] sm:max-w-lg sm:rounded-2xl',
          className,
        )}
        style={{ paddingBottom: 'max(1.25rem, env(safe-area-inset-bottom))' }}
      >
        <div className="mb-4 flex items-start justify-between gap-3">
          <h2 id={titleId} className="text-brand-blue-900 text-lg font-bold">
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="tap-target text-muted-foreground hover:text-brand-ink hover:bg-brand-blue-50 -m-2 flex shrink-0 items-center justify-center rounded-full p-2"
          >
            <X className="size-5" aria-hidden="true" />
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}
