/**
 * Reads for `transfer_route_images` (owner decision 2026-12-02, "Admin →
 * Transfer routes: upload photos per route") — shared by the admin list, the
 * public route list/featured routers, and the SEO resolver, so "which photo
 * is this route's cover" is answered in exactly one place.
 *
 * Writes live beside their callers: the upload is an Express route
 * (`routers/transfer-route-images.ts`, it answers bytes, not JSON, the same
 * reason receipts/payment-qr are plain Express), and reorder/updateAlt/remove
 * are `admin.transferRoutes.images.*` tRPC mutations
 * (`routers/admin/transfer-routes.ts`).
 */
import { and, asc, eq, inArray } from 'drizzle-orm';
import type { TransferRouteImageAdminRow } from '@rg/shared';
import type { Database, Transaction } from '../../db/client';
import { destinations, transferRouteImages } from '../../db/schema';

/** A route may carry at most this many photos — enforced here, where every writer can see the count. */
export const MAX_TRANSFER_ROUTE_IMAGES = 6;

/**
 * Every photo for the given routes, in `sortOrder` — batched (one query for
 * any number of routes), the same N+1 discipline every other list in this
 * router tree follows. `inArray` with an empty list is not a query worth
 * issuing.
 */
export async function routeImagesByRouteIds(
  db: Database | Transaction,
  routeIds: number[],
): Promise<Map<number, TransferRouteImageAdminRow[]>> {
  const result = new Map<number, TransferRouteImageAdminRow[]>(routeIds.map((id) => [id, []]));
  if (routeIds.length === 0) return result;
  const rows = await db
    .select({
      id: transferRouteImages.id,
      routeId: transferRouteImages.routeId,
      path: transferRouteImages.path,
      altText: transferRouteImages.altText,
      sortOrder: transferRouteImages.sortOrder,
    })
    .from(transferRouteImages)
    .where(inArray(transferRouteImages.routeId, routeIds))
    .orderBy(asc(transferRouteImages.sortOrder), asc(transferRouteImages.id));
  for (const row of rows) {
    result.get(row.routeId)?.push({
      id: row.id,
      path: row.path,
      altText: row.altText,
      sortOrder: row.sortOrder,
    });
  }
  return result;
}

/**
 * One route's own gallery, in `sortOrder`, LOCKED — every mutation that
 * reads a route's image rows before changing them (upload's count check,
 * reorder, remove) takes this lock first, CLAUDE.md's "take the lock before
 * reading": two admins uploading/reordering the same route's photos at once
 * must not both read the same pre-write count.
 */
export async function lockRouteImages(
  tx: Transaction,
  routeId: number,
): Promise<TransferRouteImageAdminRow[]> {
  const rows = await tx
    .select({
      id: transferRouteImages.id,
      routeId: transferRouteImages.routeId,
      path: transferRouteImages.path,
      altText: transferRouteImages.altText,
      sortOrder: transferRouteImages.sortOrder,
    })
    .from(transferRouteImages)
    .where(eq(transferRouteImages.routeId, routeId))
    .orderBy(asc(transferRouteImages.sortOrder), asc(transferRouteImages.id))
    .for('update');
  return rows.map((row) => ({
    id: row.id,
    path: row.path,
    altText: row.altText,
    sortOrder: row.sortOrder,
  }));
}

/**
 * The destination photo for each given destination id — `destinations`'s
 * `image_path`/`image_alt` pair, batched. The one fallback source every
 * surface (public `list`/`featured`, the SEO resolver) reads when a route
 * has no cover photo of its own.
 */
export async function destinationPhotosByIds(
  db: Database,
  destinationIds: number[],
): Promise<Map<number, { path: string; alt: string } | null>> {
  const result = new Map<number, { path: string; alt: string } | null>();
  if (destinationIds.length === 0) return result;
  const rows = await db
    .select({
      id: destinations.id,
      imagePath: destinations.imagePath,
      imageAlt: destinations.imageAlt,
    })
    .from(destinations)
    .where(inArray(destinations.id, destinationIds));
  for (const row of rows) {
    result.set(row.id, row.imagePath ? { path: row.imagePath, alt: row.imageAlt ?? '' } : null);
  }
  return result;
}

/**
 * Deletes a route's image row AND its file. Row first, then unlink — a
 * crashed unlink after a committed delete just leaves an orphan file on
 * disk, cheap to miss; the other order risks a row pointing at nothing.
 * Caller passes an already-open transaction so the row delete is atomic with
 * whatever audit write accompanies it; the unlink happens after that
 * transaction commits (same `removeStored`-after-commit shape the upload
 * route uses for its own failure path, just the success path here).
 */
export async function deleteRouteImageRow(
  tx: Transaction,
  input: { id: number; routeId: number },
): Promise<{ affectedRows: number }> {
  const [result] = await tx
    .delete(transferRouteImages)
    .where(
      and(eq(transferRouteImages.id, input.id), eq(transferRouteImages.routeId, input.routeId)),
    );
  return { affectedRows: result.affectedRows };
}
