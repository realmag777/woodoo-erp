// Cleanup of unreferenced uploads (carried over from 2.6a; core/storage/cleanup.ts, migration
// 20261202120000): the system job removes, from every registered bucket (`company` for the logo,
// `inventory` for product images), the objects older than the undo window that no current row
// references and that no audit entry of the window references — and keeps the others: a current
// image, an image an undo of a recent operation can still put back, a fresh upload.
import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { closeDb } from "@/core/db";
import { cleanupUnreferencedUploads, UPLOAD_UNDO_WINDOW_DAYS } from "@/core/storage/cleanup";
import { randomObjectName } from "@/core/storage/images";
import { readObject, removeObjects, storeObject } from "@/core/storage/store";
import { pngBytes } from "@/tests/fixtures/images";
import { asSystem, closeFixtureDb, fixtureDb, skipDb } from "@/tests/helpers/db";

describe.skipIf(skipDb)("cleanup of unreferenced uploads", () => {
  const productId = randomUUID();
  const names = {
    current: randomObjectName("products", "png"),
    replaced: randomObjectName("products", "png"),
    orphan: randomObjectName("products", "png"),
    fresh: randomObjectName("products", "png"),
    logo: randomObjectName("logos", "png"),
  };

  /** Makes an object look uploaded `days` ago. */
  const age = (bucket: string, name: string, days: number) =>
    fixtureDb()`
      update storage.objects set created_at = now() - make_interval(days => ${days})
      where bucket_id = ${bucket} and name = ${name}
    `;

  const exists = async (bucket: string, name: string) =>
    (await readObject("record-image-read", bucket, name)) !== null;

  beforeAll(async () => {
    for (const name of [names.current, names.replaced, names.orphan, names.fresh]) {
      await storeObject("record-image-store", "inventory", name, pngBytes, "image/png");
    }
    await storeObject("company-logo-store", "company", names.logo, pngBytes, "image/png");
    for (const name of [names.current, names.replaced, names.orphan]) {
      await age("inventory", name, UPLOAD_UNDO_WINDOW_DAYS + 5);
    }
    await age("company", names.logo, UPLOAD_UNDO_WINDOW_DAYS + 5);
    // A product that had `replaced` and now has `current`: the audit entry of that change (now,
    // inside the window) still names `replaced`, which an undo would put back.
    await asSystem(async (tx) => {
      await tx`
        insert into app.inventory_products (id, sku, name, image_path)
        values (${productId}, ${`CLN-${productId.slice(0, 8)}`}, 'Limpieza', ${names.replaced})
      `;
      await tx`update app.inventory_products set image_path = ${names.current} where id = ${productId}`;
    });
  });

  afterAll(async () => {
    await asSystem((tx) => tx`delete from app.inventory_products where id = ${productId}`);
    await removeObjects("record-image-store", "inventory", Object.values(names).slice(0, 4));
    await removeObjects("company-logo-store", "company", [names.logo]);
    await closeFixtureDb();
    await closeDb();
  });

  it("knows the columns that hold uploads, per bucket", async () => {
    const columns = await fixtureDb()<
      { bucket: string; table_name: string; column_name: string }[]
    >`
      select bucket, table_name, column_name from app.core_upload_columns order by bucket
    `;
    expect(columns).toEqual(
      expect.arrayContaining([
        { bucket: "company", table_name: "app.core_settings", column_name: "logo_path" },
        { bucket: "inventory", table_name: "app.inventory_products", column_name: "image_path" },
      ]),
    );
  });

  it("removes only old objects that nothing references, in every registered bucket", async () => {
    const { removed } = await cleanupUnreferencedUploads();
    expect(removed.inventory ?? []).toContain(names.orphan);
    expect(removed.company ?? []).toContain(names.logo);
    for (const kept of [names.current, names.replaced, names.fresh]) {
      expect(Object.values(removed).flat()).not.toContain(kept);
    }
    expect(await exists("inventory", names.orphan)).toBe(false);
    expect(await exists("company", names.logo)).toBe(false);
    expect(await exists("inventory", names.current)).toBe(true);
    expect(await exists("inventory", names.replaced)).toBe(true);
    expect(await exists("inventory", names.fresh)).toBe(true);
    // A second run finds nothing more of these.
    const again = await cleanupUnreferencedUploads();
    expect(Object.values(again.removed).flat()).not.toContain(names.orphan);
  });

  it("refuses a window or a limit that is not positive, and is not open to people", async () => {
    await expect(cleanupUnreferencedUploads({ windowDays: 0 })).rejects.toBeTruthy();
    const [grant] = await fixtureDb()<{ allowed: boolean }[]>`
      select has_function_privilege('authenticated', 'app.unreferenced_uploads(integer, integer)', 'execute') as allowed
    `;
    expect(grant?.allowed).toBe(false);
  });
});
