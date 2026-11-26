// The company logo (stage 2.6a, DIRECTRICES 14.5, 14.1): uploads checked by content (PNG, JPEG,
// WebP accepted; SVG, HTML renamed to .png, oversize and polyglots refused), random object names
// in the private bucket, the settings row written through the record service (undoable), served
// only to signed-in people with safe headers — and the bucket closed to `anon` and
// `authenticated`, both through SQL and through the Storage API.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { closeDb, withActor } from "@/core/db";
import { createEngine, type Engine } from "@/core/engine";
import { createMemoryModuleStateStore } from "@/core/modules";
import { PermissionError } from "@/core/permissions";
import {
  LOGO_BUCKET,
  LOGO_MAX_BYTES,
  logoHeaders,
  logoResponse,
  readLogo,
  uploadLogo,
} from "@/core/settings/logo";
import { readSettings } from "@/core/settings/service";
import { uploadLogoForView } from "@/core/settings/view";
import { readObject, removeObject } from "@/core/storage/store";
import { createViewContext } from "@/core/views/format";
import es from "@/messages/es.json";
import {
  htmlBytes,
  jpegBytes,
  oversizedPng,
  pngBytes,
  polyglotBytes,
  svgBytes,
  webpBytes,
} from "@/tests/fixtures/images";
import {
  asSystem,
  closeFixtureDb,
  createTestUser,
  deleteTestUsers,
  skipDb,
  type TestUser,
} from "@/tests/helpers/db";
import { noteSharedChange } from "@/tests/helpers/shared-state";

vi.mock("next-intl/server", () => ({
  getLocale: async () => "es",
  getTranslations: async () => (key: string) => key,
}));

const translate = (key: string, params?: Record<string, string | number>) => {
  const found = key
    .split(".")
    .reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], es);
  if (typeof found !== "string") return key;
  return found.replace(/\{(\w+)[^}]*\}/g, (_, name: string) => String(params?.[name] ?? name));
};
const context = createViewContext("es", translate);

const file = (bytes: Uint8Array, name: string, type: string) =>
  new File([new Uint8Array(bytes)], name, { type });

const sameOrigin = () =>
  new Request("http://127.0.0.1:3300/api/settings/logo", {
    headers: { "sec-fetch-site": "same-origin" },
  });

describe.skipIf(skipDb)("company logo", () => {
  let engine: Engine;
  let admin: TestUser;
  let sales: TestUser;
  let original: string | null;
  // The company's logo is everyone's: noted before the tests change it (helpers/shared-state.ts).
  let forgetLogo: () => void = () => undefined;
  const stored: string[] = [];
  const startedAt = new Date();

  beforeAll(async () => {
    engine = await createEngine([], { moduleState: createMemoryModuleStateStore() });
    admin = await createTestUser("admin");
    sales = await createTestUser("sales");
    original = (await readSettings(admin.actor)).logoPath;
    forgetLogo = noteSharedChange({ kind: "settings", before: { logo_path: original } });
  });

  afterAll(async () => {
    await asSystem(
      (tx) => tx`update app.core_settings set logo_path = ${original} where singleton`,
    );
    forgetLogo();
    // The objects this run stored (an undo may need old logos in the app; not in a test).
    const names = await asSystem(
      (tx) => tx<{ name: string }[]>`
        select name from storage.objects where bucket_id = ${LOGO_BUCKET} and created_at >= ${startedAt}
      `,
    );
    for (const { name } of names) {
      if (name !== original) await removeObject("company-logo-store", LOGO_BUCKET, name);
    }
    await deleteTestUsers([admin, sales]);
    await closeFixtureDb();
    await closeDb();
  });

  it("accepts PNG, JPEG and WebP under random names, as one undoable operation", async () => {
    for (const [bytes, type, ext] of [
      [pngBytes, "image/png", "png"],
      [jpegBytes, "image/jpeg", "jpg"],
      [webpBytes, "image/webp", "webp"],
    ] as const) {
      const result = await uploadLogo(engine, admin.actor, file(bytes, `logo.${ext}`, type));
      expect(result.status).toBe("saved");
      const { logoPath } = await readSettings(sales.actor);
      expect(logoPath).toMatch(new RegExp(`^logos/[0-9a-f-]{36}\\.${ext}$`));
      expect(logoPath).not.toContain("logo.");
      stored.push(logoPath as string);
      const logo = await readLogo(sales.actor);
      expect(logo).toMatchObject({ mime: type, ext });
      expect(Buffer.from(logo?.bytes ?? []).equals(Buffer.from(bytes))).toBe(true);
    }
    expect(new Set(stored).size).toBe(3);
  });

  it.each([
    ["SVG", svgBytes, "logo.svg", "image/svg+xml", "not_an_image"],
    ["HTML renamed to .png", htmlBytes, "logo.png", "image/png", "not_an_image"],
    ["a polyglot (PNG header + script)", polyglotBytes, "logo.png", "image/png", "unsafe"],
    ["an oversized PNG", oversizedPng(LOGO_MAX_BYTES), "logo.png", "image/png", "too_large"],
    ["an empty file", new Uint8Array(), "logo.png", "image/png", "empty"],
  ])("refuses %s", async (_, bytes, name, type, reason) => {
    const before = (await readSettings(admin.actor)).logoPath;
    expect(await uploadLogo(engine, admin.actor, file(bytes, name, type))).toEqual({
      status: "refused",
      reason,
    });
    expect((await readSettings(admin.actor)).logoPath).toBe(before);
  });

  it("refuses anything that is not a file", async () => {
    expect(await uploadLogo(engine, admin.actor, "logo.png")).toEqual({
      status: "refused",
      reason: "empty",
    });
  });

  it("refuses people without the settings capability before reading the file", async () => {
    const spy = vi.fn(async () => new ArrayBuffer(0));
    const probe = Object.assign(file(pngBytes, "logo.png", "image/png"), { arrayBuffer: spy });
    await expect(uploadLogo(engine, sales.actor, probe)).rejects.toBeInstanceOf(PermissionError);
    expect(spy).not.toHaveBeenCalled();
  });

  it("explains refusals, localized, and offers undo after a save", async () => {
    const form = new FormData();
    form.set("logo", file(svgBytes, "logo.svg", "image/svg+xml"));
    const refused = await uploadLogoForView(engine, admin.actor, form, context);
    expect(refused).toEqual({
      status: "error",
      message: es.settings.company.logo.refused.not_an_image,
    });
    const big = new FormData();
    big.set("logo", file(oversizedPng(LOGO_MAX_BYTES), "logo.png", "image/png"));
    expect((await uploadLogoForView(engine, admin.actor, big, context)).message).toBe(
      es.settings.company.logo.refused.too_large.replace("{max}", "512"),
    );
    const denied = new FormData();
    denied.set("logo", file(pngBytes, "logo.png", "image/png"));
    expect(await uploadLogoForView(engine, sales.actor, denied, context)).toEqual({
      status: "error",
      message: es.errors.permissions.forbidden,
    });

    const before = (await readSettings(admin.actor)).logoPath;
    const saved = await uploadLogoForView(engine, admin.actor, denied, context);
    expect(saved.status).toBe("saved");
    const preview = await engine.changes.previewUndo(admin.actor, saved.operationId as string);
    await engine.changes.apply(admin.actor, preview.token as string, preview.count);
    expect((await readSettings(admin.actor)).logoPath).toBe(before);
  });

  it("serves the logo to signed-in people only, with the sniffed type and nosniff", async () => {
    const unauthenticated = await logoResponse(sameOrigin(), null);
    expect(unauthenticated.status).toBe(401);
    expect(await unauthenticated.text()).not.toContain("logos/");

    const crossSite = await logoResponse(
      new Request("http://127.0.0.1:3300/api/settings/logo", {
        headers: { "sec-fetch-site": "cross-site" },
      }),
      sales.actor,
    );
    expect(crossSite.status).toBe(403);

    await uploadLogo(engine, admin.actor, file(pngBytes, "logo.png", "image/png"));
    const served = await logoResponse(sameOrigin(), sales.actor);
    expect(served.status).toBe(200);
    expect(served.headers.get("content-type")).toBe("image/png");
    expect(served.headers.get("x-content-type-options")).toBe("nosniff");
    expect(served.headers.get("content-security-policy")).toContain("sandbox");
    expect(Buffer.from(await served.arrayBuffer()).equals(pngBytes)).toBe(true);
    expect(logoHeaders({ mime: "image/webp", ext: "webp" })["Content-Disposition"]).toBe(
      'inline; filename="logo.webp"',
    );

    await asSystem((tx) => tx`update app.core_settings set logo_path = null where singleton`);
    expect((await logoResponse(sameOrigin(), sales.actor)).status).toBe(404);
  });

  it("finds no object for a name the bucket does not hold", async () => {
    expect(await readObject("company-logo-read", LOGO_BUCKET, "logos/missing.png")).toBeNull();
  });

  it("keeps the bucket private: no policy for authenticated or anon, through SQL or the API", async () => {
    const [bucket] = await asSystem(
      (tx) =>
        tx`select public, file_size_limit::int as file_size_limit, allowed_mime_types from storage.buckets where id = 'company'`,
    );
    expect(bucket).toEqual({
      public: false,
      file_size_limit: LOGO_MAX_BYTES,
      allowed_mime_types: ["image/png", "image/jpeg", "image/webp"],
    });
    const objects = await withActor(admin.actor, (tx) =>
      tx`select name from storage.objects where bucket_id = 'company'`.catch(() => []),
    );
    expect(objects).toEqual([]);
    const insert = await withActor(sales.actor, (tx) =>
      tx`insert into storage.objects (bucket_id, name) values ('company', 'logos/x.png')`.then(
        () => "inserted",
        (error: { code: string }) => error.code,
      ),
    ).catch((error: { code: string }) => error.code);
    expect(insert).not.toBe("inserted");

    // The Storage API with the publishable key (what a browser could hold): nothing.
    const url = process.env.SUPABASE_URL as string;
    const key = process.env.SUPABASE_PUBLISHABLE_KEY as string;
    const path = stored[0] as string;
    const download = await fetch(`${url}/storage/v1/object/company/${path}`, {
      headers: { apikey: key, Authorization: `Bearer ${key}` },
    });
    expect(download.ok).toBe(false);
    const listed = await fetch(`${url}/storage/v1/object/list/company`, {
      method: "POST",
      headers: { apikey: key, Authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({ prefix: "logos" }),
    });
    expect(listed.ok ? await listed.json() : []).toEqual([]);
    const upload = await fetch(`${url}/storage/v1/object/company/logos/intruder.png`, {
      method: "POST",
      headers: { apikey: key, Authorization: `Bearer ${key}`, "content-type": "image/png" },
      body: new Uint8Array(pngBytes),
    });
    expect(upload.ok).toBe(false);
    const publicUrl = await fetch(`${url}/storage/v1/object/public/company/${path}`);
    expect(publicUrl.ok).toBe(false);
  });
});
