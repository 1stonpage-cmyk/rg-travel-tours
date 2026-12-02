/**
 * The "Photos" section of the transfer route edit form (owner decision
 * 2026-12-02, "Admin → Transfer routes: upload photos per route").
 *
 * Only rendered in EDIT mode — a photo belongs to a `route_id`, so there is
 * nothing to attach one to until the route itself has been saved once. The
 * upload is a plain `fetch()` to `POST /api/route-photos/upload` (file
 * bytes, not JSON — the same reason `PaymentQrImage` in
 * `AdminSettingsPage.tsx` does not use a tRPC mutation); everything else
 * (alt-text edits, reorder, remove) is an ordinary mutation.
 *
 * Alt text is collected BEFORE the upload fires, not after: "save refused
 * without it" is satisfied by refusing to call the upload at all for a
 * pending photo with no alt text yet, so `transfer_route_images.alt_text
 * NOT NULL` is never asked to hold a half-saved row.
 */
import { useRef, useState, type ChangeEvent } from 'react';
import { ArrowDown, ArrowUp, Loader2, X } from 'lucide-react';
import { TRPCClientError } from '@trpc/client';
import { MAX_TRANSFER_ROUTE_IMAGES, type TransferRouteImageAdminRow } from '@rg/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { trpc } from '@/lib/trpc';

const ALERT =
  'border-brand-warning/30 bg-brand-gold-100 text-brand-gold-800 rounded-xl border p-3 text-sm font-medium';
const FIELD = 'tap-target border-brand-blue-200 rounded-[10px] bg-white';

/** Everything this screen knows about one not-yet-uploaded photo. */
interface PendingPhoto {
  file: File;
  url: string;
  alt: string;
}

function describeUploadError(error: unknown, fallback: string): string {
  if (error instanceof TRPCClientError) return error.message;
  return fallback;
}

export default function TransferRoutePhotosSection({
  routeId,
  images,
}: {
  routeId: number;
  images: TransferRouteImageAdminRow[];
}) {
  const utils = trpc.useUtils();
  const fileInput = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<PendingPhoto[]>([]);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [altEdits, setAltEdits] = useState<Record<number, string>>({});

  function invalidate() {
    void utils.admin.transferRoutes.list.invalidate();
  }

  const updateAlt = trpc.admin.transferRoutes.images.updateAlt.useMutation({
    onSuccess: invalidate,
    onError: (err) => setError(describeUploadError(err, 'Could not save that alt text.')),
  });
  const reorder = trpc.admin.transferRoutes.images.reorder.useMutation({
    onSuccess: invalidate,
    onError: (err) => setError(describeUploadError(err, 'Could not reorder these photos.')),
  });
  const remove = trpc.admin.transferRoutes.images.remove.useMutation({
    onSuccess: invalidate,
    onError: (err) => setError(describeUploadError(err, 'Could not remove that photo.')),
  });

  const slotsLeft = MAX_TRANSFER_ROUTE_IMAGES - images.length - pending.length;

  function pickFiles(event: ChangeEvent<HTMLInputElement>) {
    setError(null);
    const files = Array.from(event.target.files ?? []).slice(0, Math.max(0, slotsLeft));
    setPending((prev) => [
      ...prev,
      ...files.map((file) => ({ file, url: URL.createObjectURL(file), alt: '' })),
    ]);
    event.target.value = '';
  }

  function removePending(index: number) {
    setPending((prev) => {
      const next = [...prev];
      const [removed] = next.splice(index, 1);
      if (removed) URL.revokeObjectURL(removed.url);
      return next;
    });
  }

  function setPendingAlt(index: number, alt: string) {
    setPending((prev) => prev.map((item, i) => (i === index ? { ...item, alt } : item)));
  }

  async function uploadAll() {
    if (pending.length === 0) return;
    if (pending.some((item) => item.alt.trim() === '')) {
      setError('Enter alt text for every photo before uploading.');
      return;
    }
    setUploading(true);
    setError(null);

    let remaining = pending;
    while (remaining.length > 0) {
      const item = remaining[0]!;
      const query = new URLSearchParams({
        filename: item.file.name,
        routeId: String(routeId),
        alt: item.alt.trim(),
      });
      let response: Response;
      try {
        response = await fetch(`/api/route-photos/upload?${query.toString()}`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': item.file.type },
          body: item.file,
        });
      } catch {
        setError('We could not reach the server. Check your connection and try again.');
        setPending(remaining);
        setUploading(false);
        return;
      }
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: string } | null;
        setError(body?.error ?? 'That photo did not upload. Please try again.');
        setPending(remaining);
        setUploading(false);
        return;
      }
      URL.revokeObjectURL(item.url);
      remaining = remaining.slice(1);
    }

    setPending([]);
    setUploading(false);
    invalidate();
  }

  function moveImage(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= images.length) return;
    const orderedIds = images.map((image) => image.id);
    const temp = orderedIds[index]!;
    orderedIds[index] = orderedIds[target]!;
    orderedIds[target] = temp;
    reorder.mutate({ routeId, orderedIds });
  }

  return (
    <div className="border-brand-blue-100 rounded-xl border p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-brand-ink text-sm font-bold">Photos</h3>
        <p className="text-muted-foreground text-xs">
          {images.length} of {MAX_TRANSFER_ROUTE_IMAGES} used
        </p>
      </div>
      <p className="text-muted-foreground mt-1 text-xs">
        Shown on the home card and the route page. The first photo is the cover. Routes with no
        photo keep the default placeholder tile.
      </p>

      {error ? (
        <p role="alert" className={`${ALERT} mt-3`}>
          {error}
        </p>
      ) : null}

      {images.length > 0 ? (
        <ul className="mt-4 space-y-3">
          {images.map((image, index) => (
            <li
              key={image.id}
              className="border-brand-blue-100 flex flex-col gap-2 rounded-[10px] border p-3 sm:flex-row sm:items-start"
            >
              <div className="relative aspect-[4/3] w-28 shrink-0 overflow-hidden rounded-md bg-slate-100">
                <img
                  src={image.path}
                  alt={image.altText}
                  width={112}
                  height={84}
                  className="size-full object-cover"
                />
                {index === 0 ? (
                  <span className="bg-brand-blue-900/80 absolute bottom-1 left-1 rounded px-1.5 py-0.5 text-[10px] font-semibold text-white">
                    Cover
                  </span>
                ) : null}
              </div>

              <div className="min-w-0 flex-1 space-y-1.5">
                <Label htmlFor={`route-image-alt-${image.id}`}>Alt text</Label>
                <div className="flex gap-2">
                  <Input
                    id={`route-image-alt-${image.id}`}
                    className={`${FIELD} flex-1`}
                    value={altEdits[image.id] ?? image.altText}
                    onChange={(event) =>
                      setAltEdits((prev) => ({ ...prev, [image.id]: event.target.value }))
                    }
                  />
                  <Button
                    type="button"
                    variant="row"
                    disabled={
                      updateAlt.isPending ||
                      (altEdits[image.id] ?? image.altText).trim() === '' ||
                      (altEdits[image.id] ?? image.altText) === image.altText
                    }
                    onClick={() => {
                      const next = (altEdits[image.id] ?? image.altText).trim();
                      updateAlt.mutate({ id: image.id, altText: next });
                    }}
                  >
                    Save
                  </Button>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-2 sm:flex-col sm:items-end">
                <Button
                  type="button"
                  variant="row"
                  aria-label={`Move photo ${index + 1} up`}
                  disabled={index === 0 || reorder.isPending}
                  onClick={() => moveImage(index, -1)}
                >
                  <ArrowUp className="size-3.5" aria-hidden="true" />
                </Button>
                <Button
                  type="button"
                  variant="row"
                  aria-label={`Move photo ${index + 1} down`}
                  disabled={index === images.length - 1 || reorder.isPending}
                  onClick={() => moveImage(index, 1)}
                >
                  <ArrowDown className="size-3.5" aria-hidden="true" />
                </Button>
                <Button
                  type="button"
                  variant="row-amber"
                  disabled={remove.isPending}
                  onClick={() => remove.mutate({ id: image.id })}
                >
                  Remove
                </Button>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-brand-error mt-3 text-sm">No photos yet.</p>
      )}

      {pending.length > 0 ? (
        <ul className="mt-4 space-y-3">
          {pending.map((item, index) => (
            <li
              key={item.url}
              className="border-brand-blue-200 flex flex-col gap-2 rounded-[10px] border border-dashed p-3 sm:flex-row sm:items-start"
            >
              <img
                src={item.url}
                alt=""
                width={112}
                height={84}
                className="aspect-[4/3] w-28 shrink-0 rounded-md object-cover"
              />
              <div className="min-w-0 flex-1 space-y-1.5">
                <Label htmlFor={`pending-alt-${index}`}>Alt text (required)</Label>
                <Input
                  id={`pending-alt-${index}`}
                  required
                  className={`${FIELD} w-full`}
                  placeholder="Describe this photo for screen readers"
                  value={item.alt}
                  onChange={(event) => setPendingAlt(index, event.target.value)}
                />
              </div>
              <Button
                type="button"
                variant="row"
                aria-label="Remove this photo before uploading"
                onClick={() => removePending(index)}
              >
                <X className="size-3.5" aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      ) : null}

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <input
          ref={fileInput}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          multiple
          disabled={slotsLeft <= 0}
          onChange={pickFiles}
          className="tap-target text-sm"
        />
        {pending.length > 0 ? (
          <Button type="button" variant="secondary-pill" disabled={uploading} onClick={uploadAll}>
            {uploading ? (
              <>
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                Uploading…
              </>
            ) : (
              `Upload ${pending.length} photo${pending.length === 1 ? '' : 's'}`
            )}
          </Button>
        ) : null}
      </div>
      {slotsLeft <= 0 ? (
        <p className="text-muted-foreground mt-2 text-xs">
          Remove a photo to add another — {MAX_TRANSFER_ROUTE_IMAGES} is the limit.
        </p>
      ) : null}
    </div>
  );
}
