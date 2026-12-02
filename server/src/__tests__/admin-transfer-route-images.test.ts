/**
 * `admin.transferRoutes.images.{updateAlt,reorder,remove}` (owner decision
 * 2026-12-02, "Admin → Transfer routes: upload photos per route"). The
 * upload itself is a plain Express route, covered by
 * `transfer-route-images.test.ts`; these three are ordinary tRPC
 * mutations, so they are driven through `appRouter.createCaller` like
 * every other admin mutation test in this tree.
 */
import { afterEach, expect, it } from 'vitest';
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { eq, inArray } from 'drizzle-orm';
import { appRouter } from '../routers/_app';
import { getDb } from '../db/client';
import { transferPlaces, transferRouteImages, transferRoutes } from '../db/schema';
import { routeImageStorageDir } from '../services/uploads';
import { staffContext, testContext } from './helpers/ctx';
import { describeWithDb } from './helpers/db';

const unique = () => `${Math.floor(Math.random() * 1e9)}_${Date.now()}`;
const created = { placeIds: [] as number[], routeIds: [] as number[] };

async function makeRoute(): Promise<number> {
  const db = getDb();
  const names = [`Img Fixture From ${unique()}`, `Img Fixture To ${unique()}`];
  const placeIds: number[] = [];
  for (const name of names) {
    const [row] = await db
      .insert(transferPlaces)
      .values({ name, nameKey: name.trim().toLowerCase() });
    placeIds.push(row.insertId);
    created.placeIds.push(row.insertId);
  }
  const [row] = await db.insert(transferRoutes).values({
    fromPlaceId: placeIds[0]!,
    toPlaceId: placeIds[1]!,
    slug: `img-fixture-route-${unique()}`,
    estimatedDurationMinutes: 60,
  });
  created.routeIds.push(row.insertId);
  return row.insertId;
}

/** A fixture image row, with a REAL file on disk — so "delete removes the file" has something to check. */
async function makeImage(routeId: number, sortOrder: number): Promise<number> {
  const path = `fixture-${unique()}.png`;
  await mkdir(routeImageStorageDir(), { recursive: true });
  await writeFile(join(routeImageStorageDir(), path), Buffer.from('fixture'));
  const [row] = await getDb()
    .insert(transferRouteImages)
    .values({ routeId, path, altText: `Fixture photo ${sortOrder}`, sortOrder });
  return row.insertId;
}

async function cleanup(): Promise<void> {
  const db = getDb();
  if (created.routeIds.length > 0) {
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
}

const ownerApi = () => appRouter.createCaller(staffContext(1, 'owner') as never);

afterEach(cleanup);

describeWithDb('admin.transferRoutes.images', () => {
  it('updateAlt REFUSES an anonymous caller', async () => {
    const api = appRouter.createCaller(testContext() as never);
    await expect(
      api.admin.transferRoutes.images.updateAlt({ id: 1, altText: 'x' }),
    ).rejects.toThrow();
  });

  it('updateAlt REFUSES an empty alt text', async () => {
    const routeId = await makeRoute();
    const imageId = await makeImage(routeId, 0);
    await expect(
      ownerApi().admin.transferRoutes.images.updateAlt({ id: imageId, altText: '' }),
    ).rejects.toThrow();
  });

  it('updateAlt saves the new alt text', async () => {
    const routeId = await makeRoute();
    const imageId = await makeImage(routeId, 0);

    await ownerApi().admin.transferRoutes.images.updateAlt({
      id: imageId,
      altText: 'Updated alt text',
    });

    const [row] = await getDb()
      .select({ altText: transferRouteImages.altText })
      .from(transferRouteImages)
      .where(eq(transferRouteImages.id, imageId));
    expect(row?.altText).toBe('Updated alt text');
  });

  it('reorder REFUSES a list that is not exactly this route’s own ids', async () => {
    const routeId = await makeRoute();
    await makeImage(routeId, 0);
    await makeImage(routeId, 1);

    await expect(
      ownerApi().admin.transferRoutes.images.reorder({ routeId, orderedIds: [999999] }),
    ).rejects.toThrow();
  });

  it('reorder rewrites sortOrder to match the given order', async () => {
    const routeId = await makeRoute();
    const first = await makeImage(routeId, 0);
    const second = await makeImage(routeId, 1);

    await ownerApi().admin.transferRoutes.images.reorder({
      routeId,
      orderedIds: [second, first],
    });

    const rows = await getDb()
      .select({ id: transferRouteImages.id, sortOrder: transferRouteImages.sortOrder })
      .from(transferRouteImages)
      .where(eq(transferRouteImages.routeId, routeId));
    expect(rows.find((r) => r.id === second)?.sortOrder).toBe(0);
    expect(rows.find((r) => r.id === first)?.sortOrder).toBe(1);
  });

  it('remove deletes the row AND the file on disk', async () => {
    const routeId = await makeRoute();
    const imageId = await makeImage(routeId, 0);
    const [before] = await getDb()
      .select({ path: transferRouteImages.path })
      .from(transferRouteImages)
      .where(eq(transferRouteImages.id, imageId));
    const path = before!.path;
    expect(await readdir(routeImageStorageDir())).toContain(path);

    await ownerApi().admin.transferRoutes.images.remove({ id: imageId });

    expect(
      await getDb().select().from(transferRouteImages).where(eq(transferRouteImages.id, imageId)),
    ).toHaveLength(0);
    expect(await readdir(routeImageStorageDir())).not.toContain(path);
  });

  it('remove REFUSES an unknown id', async () => {
    await expect(
      ownerApi().admin.transferRoutes.images.remove({ id: 999999999 }),
    ).rejects.toThrow();
  });
});
