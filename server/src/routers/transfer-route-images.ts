/**
 * `/api/route-photos` — a transfer route's own PUBLIC photo gallery (owner
 * decision 2026-12-02, "Admin → Transfer routes: upload photos per route").
 *
 * Deliberately NOT the receipts/payment-qr shape, on the one axis that
 * matters: **the `GET` here takes no session at all.** A route photo is
 * marketing content shown to every visitor on the home page and the route
 * landing page — there is nothing to protect by gating it, and gating it
 * would just break the `<img>` tag for a logged-out guest. What carries over
 * from `payment-qr.ts` is everything about SAFE STORAGE: declared MIME +
 * extension + magic-byte sniff (`storeRouteImage`), a random filename, a
 * directory outside the web root, and the `removeStored()` cleanup on every
 * failure path after the file is written but before the row commits.
 *
 * The upload IS gated — `ROLE_MATRIX.toursPricing`, the same owner-only area
 * every other `admin.transferRoutes.*` write uses — because it is the one
 * operation that changes what the public gallery shows.
 */
import express, { Router } from 'express';
import { createReadStream } from 'node:fs';
import { stat, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { getDb } from '../db/client';
import { transferRouteImages, transferRoutes } from '../db/schema';
import { ROLE_MATRIX } from '../middleware/require-role';
import { SESSION_COOKIE_BY_SUBJECT } from '../middleware/session-cookie';
import { writeAudit } from '../services/audit';
import { readSession } from '../services/sessions';
import {
  ALLOWED_QR_TYPES,
  RECEIPT_MAX_BYTES,
  ReceiptTooLargeError,
  ReceiptTypeNotAllowedError,
  routeImageStorageDir,
  storeRouteImage,
} from '../services/uploads';
import { lockRouteImages, MAX_TRANSFER_ROUTE_IMAGES } from '../services/transfers/route-images';

/** The image types a route photo may be uploaded as — no PDF, this is always a photo. */
const CONTENT_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
};

/** `storeRouteImage` only ever writes one of these three extensions, from the verified sniff — never from the upload's own filename. */
const IMAGE_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,80}\.(png|jpg|webp)$/;

const TYPE_MESSAGE = 'Please upload a photo as a JPG, PNG or WEBP.';
const SIZE_MESSAGE = 'That photo is larger than 5MB. Please upload a smaller file.';
const MAX_MESSAGE = `A route can carry at most ${MAX_TRANSFER_ROUTE_IMAGES} photos. Remove one before adding another.`;

export function createTransferRouteImagesRouter(): Router {
  const router = Router();

  router.post(
    '/upload',
    express.raw({ type: [...ALLOWED_QR_TYPES], limit: RECEIPT_MAX_BYTES + 1024 }),
    async (req, res) => {
      const refuse = (status: number, message: string) =>
        res.status(status).json({ error: message });

      const cookies = req.cookies as Record<string, string | undefined> | undefined;
      const token = cookies?.[SESSION_COOKIE_BY_SUBJECT.user];
      const session = token ? await readSession(token, new Date()) : null;
      if (!session || session.subjectType !== 'user') {
        return refuse(401, 'Please sign in again and retry the upload.');
      }
      if (session.mustChangePassword === true) {
        return refuse(401, 'Please sign in again and retry the upload.');
      }
      if (!ROLE_MATRIX.toursPricing.some((allowed) => allowed === session.role)) {
        return refuse(403, 'Only the owner can manage transfer route photos.');
      }

      const routeId = Number(req.query.routeId);
      if (!Number.isInteger(routeId) || routeId <= 0) {
        return refuse(400, 'Missing or invalid routeId.');
      }
      const altText = typeof req.query.alt === 'string' ? req.query.alt.trim() : '';
      if (altText === '') return refuse(400, 'Enter alt text for this photo.');
      if (altText.length > 300) return refuse(400, 'Alt text is too long.');

      const filename = typeof req.query.filename === 'string' ? req.query.filename : '';
      const body = req.body as unknown;
      if (!Buffer.isBuffer(body) || body.byteLength === 0) return refuse(415, TYPE_MESSAGE);

      let stored: { path: string };
      try {
        stored = await storeRouteImage({
          buffer: body,
          mimetype: req.header('content-type') ?? '',
          originalname: filename,
        });
      } catch (error) {
        if (error instanceof ReceiptTooLargeError) return refuse(413, SIZE_MESSAGE);
        if (error instanceof ReceiptTypeNotAllowedError) return refuse(415, TYPE_MESSAGE);
        throw error;
      }

      // From here the file is on disk: every exit below removes it, so a
      // refused or failed save never leaves an orphan image.
      const removeStored = () =>
        unlink(join(routeImageStorageDir(), stored.path)).catch(() => undefined);

      // The DB row (and therefore every reader — admin list, public
      // list/featured, the SEO resolver) stores the COMPLETE public path,
      // not the bare generated filename `storeRouteImage` returns — the
      // same convention `destinations.image_path`/`tour_images.path`
      // already use. Measured bug: a bare filename rendered as `<img
      // src="3088….jpg">` resolves relative to whatever page it's on
      // (`/admin/transfer-routes/3088….jpg`), not this route's `GET`.
      const publicPath = `/api/route-photos/${stored.path}`;

      try {
        const inserted = await getDb().transaction(async (tx) => {
          const [route] = await tx
            .select({ id: transferRoutes.id })
            .from(transferRoutes)
            .where(eq(transferRoutes.id, routeId))
            .for('update');
          if (!route) return null;

          const existing = await lockRouteImages(tx, routeId);
          if (existing.length >= MAX_TRANSFER_ROUTE_IMAGES) return 'max' as const;

          const nextSortOrder = existing.length;
          const [result] = await tx.insert(transferRouteImages).values({
            routeId,
            path: publicPath,
            altText,
            sortOrder: nextSortOrder,
          });

          await writeAudit(tx, {
            actorType: 'user',
            actorId: session.subjectId,
            action: 'transfer_route_image.uploaded',
            entity: 'transfer_route',
            entityId: routeId,
            data: {
              imageId: result.insertId,
              path: publicPath,
              altText,
              sortOrder: nextSortOrder,
            },
          });

          return { id: result.insertId, sortOrder: nextSortOrder };
        });

        if (inserted === null) {
          await removeStored();
          return refuse(404, 'Unknown transfer route.');
        }
        if (inserted === 'max') {
          await removeStored();
          return refuse(409, MAX_MESSAGE);
        }

        return res.status(200).json({
          ok: true,
          id: inserted.id,
          path: publicPath,
          altText,
          sortOrder: inserted.sortOrder,
        });
      } catch (error) {
        await removeStored();
        throw error;
      }
    },
  );

  /**
   * No session check at all — see this file's header. The name is the
   * file's only input and it is regex-policed before it ever reaches
   * `join()`, the same defence-in-depth `payment-qr.ts`'s `QR_NAME` applies
   * to an admin-set filename, here applied to a server-generated one.
   */
  router.get('/:name', async (req, res) => {
    const refuse = () => res.status(404).json({ error: 'Not found' });
    const { name } = req.params;
    if (typeof name !== 'string' || !IMAGE_NAME.test(name)) return refuse();

    const file = join(routeImageStorageDir(), name);
    try {
      await stat(file);
    } catch {
      return refuse();
    }

    const ext = name.slice(name.lastIndexOf('.') + 1).toLowerCase();
    res.setHeader('Content-Type', CONTENT_TYPES[ext] ?? 'application/octet-stream');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    // Public, cacheable for a day: this is marketing content, not a receipt
    // — every viewer sees the same bytes, and the filename never changes
    // under an existing row (a reupload would be a new random name).
    res.setHeader('Cache-Control', 'public, max-age=86400');
    createReadStream(file).pipe(res);
    return undefined;
  });

  return router;
}
