/**
 * The full-size photo viewer (owner decision 2026-12-02). Built on the
 * existing hand-rolled `Dialog` (`components/common/Dialog.tsx`), which
 * already has the focus trap, Esc-closes, backdrop-click-closes, body
 * scroll lock, portal, and the 360px full-screen sheet — this file only
 * adds what a single-purpose dialog does not: previous/next (buttons,
 * arrow keys, swipe) and the alt-text caption as the dialog's own title.
 *
 * `images`/`index` are controlled by the caller (`PopularTransfers.tsx`,
 * `TransferRoutePage.tsx`) — this component never fetches or re-sorts a
 * gallery of its own.
 */
import { useEffect, useRef } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { TransferRouteImagePublic } from '@rg/shared';
import Dialog from '@/components/common/Dialog';

/** The horizontal swipe distance (px) that counts as a deliberate next/prev gesture, not a stray touch. */
const SWIPE_THRESHOLD_PX = 40;

export default function RouteLightbox({
  images,
  index,
  onIndexChange,
  onClose,
}: {
  images: TransferRouteImagePublic[];
  /** `-1` means closed — kept as a number, not a boolean, so the caller's "which photo" state doubles as the open flag. */
  index: number;
  onIndexChange: (index: number) => void;
  onClose: () => void;
}) {
  const open = index >= 0 && index < images.length;
  const current = open ? images[index] : null;
  const touchStartX = useRef<number | null>(null);

  const goPrev = () => onIndexChange((index - 1 + images.length) % images.length);
  const goNext = () => onIndexChange((index + 1) % images.length);

  useEffect(() => {
    if (!open || images.length < 2) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'ArrowLeft') goPrev();
      else if (event.key === 'ArrowRight') goNext();
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, index, images.length]);

  if (!current) return null;

  return (
    <Dialog open={open} onClose={onClose} title={current.altText} className="sm:max-w-3xl">
      <div
        className="relative flex flex-1 items-center justify-center"
        onTouchStart={(event) => {
          touchStartX.current = event.touches[0]?.clientX ?? null;
        }}
        onTouchEnd={(event) => {
          if (touchStartX.current === null) return;
          const delta = (event.changedTouches[0]?.clientX ?? 0) - touchStartX.current;
          touchStartX.current = null;
          if (Math.abs(delta) < SWIPE_THRESHOLD_PX) return;
          if (delta > 0) goPrev();
          else goNext();
        }}
      >
        <img
          src={current.path}
          alt={current.altText}
          className="max-h-[70vh] w-full rounded-lg object-contain"
        />
        {images.length > 1 ? (
          <>
            <button
              type="button"
              onClick={goPrev}
              aria-label="Previous photo"
              className="tap-target bg-brand-blue-950/60 hover:bg-brand-blue-950/80 absolute left-1 top-1/2 flex size-11 -translate-y-1/2 items-center justify-center rounded-full text-white"
            >
              <ChevronLeft className="size-5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={goNext}
              aria-label="Next photo"
              className="tap-target bg-brand-blue-950/60 hover:bg-brand-blue-950/80 absolute right-1 top-1/2 flex size-11 -translate-y-1/2 items-center justify-center rounded-full text-white"
            >
              <ChevronRight className="size-5" aria-hidden="true" />
            </button>
          </>
        ) : null}
      </div>
      {images.length > 1 ? (
        <p className="text-muted-foreground mt-2 text-center text-xs">
          {index + 1} / {images.length}
        </p>
      ) : null}
    </Dialog>
  );
}
