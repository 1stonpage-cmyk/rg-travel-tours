/**
 * One route photo, as shown on a home card or a route page (owner decision
 * 2026-12-02). Desktop hover zooms the image inside this fixed frame and
 * reveals an "expand" icon (`.route-photo-frame`/`.route-photo-img`/
 * `.route-photo-expand` in `index.css` — real CSS, gated on
 * `@media (hover: hover)`, not a Tailwind `group-hover:` utility, because
 * the effect must never stick on a touch tap). Clicking or tapping always
 * opens the lightbox, on every device — that part needs no media query.
 *
 * No `width`/`height` attributes: the frame itself reserves the space via a
 * fixed-aspect-ratio class passed in as `className` (`aspect-[4/3]`, or the
 * home card's own `h-36`), so the image never shifts layout on load even
 * though its real pixel dimensions are never measured.
 */
import { Expand } from 'lucide-react';
import { cn } from '@/lib/utils';

export default function RoutePhotoFrame({
  path,
  altText,
  className,
  onOpen,
  priority = false,
}: {
  path: string;
  altText: string;
  className?: string;
  onOpen: () => void;
  priority?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`View full-size photo: ${altText}`}
      className={cn(
        'route-photo-frame tap-target relative block w-full overflow-hidden',
        className,
      )}
    >
      <img
        src={path}
        alt={altText}
        loading={priority ? undefined : 'lazy'}
        className="route-photo-img size-full object-cover"
      />
      <span
        aria-hidden="true"
        className="route-photo-expand pointer-events-none absolute right-2 top-2 flex size-8 items-center justify-center rounded-full bg-black/55 text-white opacity-0"
      >
        <Expand className="size-4" />
      </span>
    </button>
  );
}
