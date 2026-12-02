/**
 * `POST /api/route-photos/upload` and `GET /api/route-photos/:name`, plus
 * the `admin.transferRoutes.images.*` mutations (owner decision 2026-12-02,
 * "Admin → Transfer routes: upload photos per route").
 *
 * Driven through `createApp()` with `supertest`, the same shape
 * `payment-qr-upload.test.ts` uses — the mount, the cookie parser, the
 * origin check and the route have to work together, and this is the one
 * upload door in the app that answers with NO session check at all on its
 * `GET`.
 */
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import request from 'supertest';
import { readdir, rm } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { and, eq, inArray } from 'drizzle-orm';
import { createApp } from '../app';
import { getDb, getPool } from '../db/client';
import { auditLog, transferPlaces, transferRouteImages, transferRoutes, users } from '../db/schema';
import { routeImageStorageDir } from '../services/uploads';
import { SESSION_COOKIE_BY_SUBJECT } from '../middleware/session-cookie';
import { createSession } from '../services/sessions';
import { describeWithDb } from './helpers/db';

const ORIGIN = 'http://localhost:5180';
const unique = () => `${Math.floor(Math.random() * 1e9)}_${Date.now()}`;

const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('route-photo-bytes'),
]);
const NOT_PNG = Buffer.from('this is not an image at all');
const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.from('x'.repeat(64))]);

const created = { userIds: [] as number[], placeIds: [] as number[], routeIds: [] as number[] };

async function makeStaff(role: 'owner' | 'dispatcher') {
  const suffix = unique();
  const [row] = await getDb()
    .insert(users)
    .values({
      name: `Route Image Upload ${role} ${suffix}`,
      email: `routeimage_${role}_${suffix}@example.test`,
      passwordHash: '__routeimage_fixture_not_a_hash__',
      role,
      isActive: true,
    });
  created.userIds.push(row.insertId);
  const { token } = await createSession('user', row.insertId, new Date());
  return { userId: row.insertId, token };
}

async function makePlace(): Promise<number> {
  const name = `Route Image Fixture Place ${unique()}`;
  const [row] = await getDb()
    .insert(transferPlaces)
    .values({ name, nameKey: name.trim().toLowerCase() });
  created.placeIds.push(row.insertId);
  return row.insertId;
}

async function makeRoute(): Promise<number> {
  const fromPlaceId = await makePlace();
  const toPlaceId = await makePlace();
  const [row] = await getDb()
    .insert(transferRoutes)
    .values({
      fromPlaceId,
      toPlaceId,
      slug: `route-image-fixture-${unique()}`,
      estimatedDurationMinutes: 60,
    });
  created.routeIds.push(row.insertId);
  return row.insertId;
}

function upload(
  app: ReturnType<typeof createApp>,
  token: string | null,
  opts: { routeId: number; alt?: string; body?: Buffer; contentType?: string; filename?: string },
) {
  const query = new URLSearchParams({
    routeId: String(opts.routeId),
    filename: opts.filename ?? 'route.png',
    alt: opts.alt ?? 'A fixture route photo',
  });
  const req = request(app)
    .post(`/api/route-photos/upload?${query.toString()}`)
    .set('Origin', ORIGIN)
    .set('Content-Type', opts.contentType ?? 'image/png');
  if (token) req.set('Cookie', `${SESSION_COOKIE_BY_SUBJECT.user}=${token}`);
  return req.send(opts.body ?? PNG);
}

const storedFileCount = async () => {
  try {
    return (await readdir(routeImageStorageDir())).length;
  } catch {
    return 0;
  }
};

async function cleanup(): Promise<void> {
  const db = getDb();
  if (created.routeIds.length > 0) {
    const rows = await db
      .select({ path: transferRouteImages.path })
      .from(transferRouteImages)
      .where(inArray(transferRouteImages.routeId, created.routeIds));
    for (const row of rows) {
      await rm(join(routeImageStorageDir(), row.path), { force: true });
    }
    await db
      .delete(transferRouteImages)
      .where(inArray(transferRouteImages.routeId, created.routeIds));
    await db.delete(transferRoutes).where(inArray(transferRoutes.id, created.routeIds));
    created.routeIds.length = 0;
  }
  if (created.placeIds.length > 0) {
    await db.delete(transferPlaces).where(inArray(transferPlaces.id, created.placeIds));
    created.placeIds.length = 0;
  }
  if (created.userIds.length > 0) {
    const pool = getPool();
    await db
      .delete(auditLog)
      .where(
        and(
          eq(auditLog.action, 'transfer_route_image.uploaded'),
          inArray(auditLog.actorId, created.userIds),
        ),
      );
    for (const id of created.userIds) {
      await pool.query('DELETE FROM sessions WHERE subject_type = ? AND subject_id = ?', [
        'user',
        id,
      ]);
      await pool.query('DELETE FROM users WHERE id = ?', [id]);
    }
    created.userIds.length = 0;
  }
}

beforeAll(async () => {
  await rm(routeImageStorageDir(), { recursive: true, force: true });
}, 60_000);

afterEach(async () => {
  await cleanup();
});

afterAll(async () => {
  await rm(routeImageStorageDir(), { recursive: true, force: true });
});

describeWithDb('POST /api/route-photos/upload', () => {
  it('REFUSES a body that is not an allowed image type, and stores nothing', async () => {
    const { token } = await makeStaff('owner');
    const routeId = await makeRoute();
    const before = await storedFileCount();

    const res = await upload(createApp(), token, { routeId, body: NOT_PNG });

    expect(res.status).toBe(415);
    expect(await storedFileCount()).toBe(before);
    expect(
      await getDb()
        .select()
        .from(transferRouteImages)
        .where(eq(transferRouteImages.routeId, routeId)),
    ).toHaveLength(0);
  });

  it('REFUSES a PDF — a route photo is always an image', async () => {
    const { token } = await makeStaff('owner');
    const routeId = await makeRoute();

    const res = await upload(createApp(), token, {
      routeId,
      body: PDF,
      contentType: 'application/pdf',
      filename: 'route.pdf',
    });

    expect(res.status).toBe(415);
  });

  it('REFUSES an image over 5MB, and stores nothing', async () => {
    const { token } = await makeStaff('owner');
    const routeId = await makeRoute();
    const before = await storedFileCount();
    const big = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.alloc(5 * 1024 * 1024 + 500, 1),
    ]);

    const res = await upload(createApp(), token, { routeId, body: big });

    expect(res.status).toBe(413);
    expect(await storedFileCount()).toBe(before);
  });

  it('REFUSES an upload with no alt text, and stores nothing', async () => {
    const { token } = await makeStaff('owner');
    const routeId = await makeRoute();
    const before = await storedFileCount();

    const res = await upload(createApp(), token, { routeId, alt: '' });

    expect(res.status).toBe(400);
    expect(await storedFileCount()).toBe(before);
  });

  it('REFUSES a dispatcher with FORBIDDEN — owner only, same as every other transferRoutes write', async () => {
    const { token } = await makeStaff('dispatcher');
    const routeId = await makeRoute();

    const res = await upload(createApp(), token, { routeId });

    expect(res.status).toBe(403);
  });

  it('REFUSES an anonymous caller', async () => {
    const routeId = await makeRoute();
    const res = await upload(createApp(), null, { routeId });
    expect(res.status).toBe(401);
  });

  it('ACCEPTS an owner upload: a random filename, a row with the alt text, and an audit row', async () => {
    const { token, userId } = await makeStaff('owner');
    const routeId = await makeRoute();

    const res = await upload(createApp(), token, { routeId, alt: 'Van at the airport' });

    expect(res.status, JSON.stringify(res.body)).toBe(200);
    // The COMPLETE public path, not the bare generated filename — a bare
    // filename would render as `<img src="xxx.png">` and resolve relative
    // to whatever admin page it's on, never this route's own GET.
    expect(res.body.path).toMatch(/^\/api\/route-photos\/[0-9a-f]{32}\.png$/);

    const [row] = await getDb()
      .select()
      .from(transferRouteImages)
      .where(eq(transferRouteImages.routeId, routeId));
    expect(row).toMatchObject({
      path: res.body.path,
      altText: 'Van at the airport',
      sortOrder: 0,
    });

    const files = await readdir(routeImageStorageDir());
    expect(files).toContain(basename(res.body.path));

    const [audit] = await getDb()
      .select({ action: auditLog.action, entityId: auditLog.entityId, actorId: auditLog.actorId })
      .from(auditLog)
      .where(
        and(eq(auditLog.action, 'transfer_route_image.uploaded'), eq(auditLog.entityId, routeId)),
      );
    expect(audit).toMatchObject({ entityId: routeId, actorId: userId });
  });

  it('REFUSES a 7th photo on the same route, and stores nothing — max is 6', async () => {
    const { token } = await makeStaff('owner');
    const routeId = await makeRoute();

    for (let i = 0; i < 6; i += 1) {
      const res = await upload(createApp(), token, { routeId });
      expect(res.status, `photo ${i + 1} should be accepted`).toBe(200);
    }
    const before = await storedFileCount();

    const res = await upload(createApp(), token, { routeId });

    expect(res.status).toBe(409);
    expect(await storedFileCount(), 'the refused 7th upload left a file on disk').toBe(before);
    const rows = await getDb()
      .select()
      .from(transferRouteImages)
      .where(eq(transferRouteImages.routeId, routeId));
    expect(rows).toHaveLength(6);
  });
});

describeWithDb('GET /api/route-photos/:name', () => {
  it('serves an uploaded photo with NO session at all — it is public content', async () => {
    const { token } = await makeStaff('owner');
    const routeId = await makeRoute();
    const uploaded = await upload(createApp(), token, { routeId });
    // Already the complete public path (`/api/route-photos/xxx.png`).
    const path = uploaded.body.path as string;

    const res = await request(createApp()).get(path);

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('image/png');
  });

  it('404s a well-formed but unknown filename, never a 500', async () => {
    const res = await request(createApp()).get(
      '/api/route-photos/0000000000000000000000000000000.png',
    );
    expect(res.status).toBe(404);
  });

  it('404s a path-traversal attempt rather than reading outside the directory', async () => {
    const res = await request(createApp()).get('/api/route-photos/..%2f..%2fpackage.json');
    expect(res.status).toBe(404);
  });
});
