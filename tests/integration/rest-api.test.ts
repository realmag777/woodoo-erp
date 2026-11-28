// The REST API (DIRECTRICES 10, 2.6, 3.4, 13.1, 14.1, 14.3), through the handler behind /api/v1
// with the real module list: per endpoint no key → 401, wrong type / revoked → 401, no permission
// → 403, success, validation error → 422 in the one format; IDOR through ids; rate limits with
// headers and 429; single writes as one audited operation (actor integration) and their undo;
// bulk preview → apply with the exact count → undo; module actions; the OpenAPI document
// validated with an OpenAPI 3.1 schema validator, custom fields included. Every record it writes
// is its own and removed afterwards; demo data is never changed.
import { Validator } from "@seriousme/openapi-schema-validator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { closeDb } from "@/core/db";
import { createEngine, type Engine } from "@/core/engine";
import { createKey, revokeKey, type KeyPermissionsInput } from "@/core/keys";
import { createMemoryModuleStateStore } from "@/core/modules";
import { rateLimitBucketHash } from "@/core/rate-limit";
import { REST_FAILED_AUTH_LIMIT, REST_REQUESTS_PER_MINUTE } from "@/core/rest/auth";
import { modules } from "@/modules";
import {
  asSystem,
  closeFixtureDb,
  createTestUser,
  deleteTestUsers,
  fixtureDb,
  skipDb,
  type TestUser,
} from "@/tests/helpers/db";
import { testIp } from "@/tests/helpers/mcp";
import { restClient, type RestAnswer } from "@/tests/helpers/rest";

const CONTACT = "crm.contact";
const CONTACTS = "/crm/contacts";
const FIELD_KEY = "rest_t_zona";

describe.skipIf(skipDb)("REST API", () => {
  let engine: Engine;
  let rest: ReturnType<typeof restClient>;
  let admin: TestUser;
  let manager: TestUser;
  const contacts: string[] = [];

  const key = async (owner: TestUser, permissions: KeyPermissionsInput, name = "ERP prueba") =>
    (await createKey(owner.actor, "rest", name, permissions)).plaintext;

  const full = (): KeyPermissionsInput => ({
    models: { [CONTACT]: "delete", "inventory.product": "read" },
    capabilities: { bulk: true, undo: true },
  });

  function expectError(answer: RestAnswer, status: number, code: string) {
    expect(answer.status).toBe(status);
    expect(answer.body.error).toMatchObject({ code, message: expect.any(String) });
    expect(answer.headers.get("cache-control")).toBe("no-store");
    // Never a stack trace or SQL.
    expect(JSON.stringify(answer.body)).not.toMatch(/\bat .+\(|stack|select |insert into/i);
  }

  async function created(answer: RestAnswer): Promise<string> {
    expect(answer.status).toBe(201);
    const id = String((answer.body.data as { id: string }).id);
    contacts.push(id);
    return id;
  }

  beforeAll(async () => {
    engine = await createEngine(modules, { moduleState: createMemoryModuleStateStore() });
    rest = restClient(engine);
    admin = await createTestUser("admin");
    manager = await createTestUser("manager");
  });

  afterAll(async () => {
    await asSystem(async (tx) => {
      if (contacts.length > 0) await tx`delete from app.crm_contacts where id in ${tx(contacts)}`;
      await tx`delete from app.core_custom_fields where key like 'rest_t_%'`;
    });
    await deleteTestUsers([admin, manager]);
    await closeFixtureDb();
    await closeDb();
  });

  describe("authentication", () => {
    it("refuses no key, cookies only, an MCP key, a revoked key and an expired key", async () => {
      expectError(await rest("GET", CONTACTS), 401, "unauthorized");
      // A browser session alone is no credential here (no CSRF surface).
      expectError(
        await rest("GET", CONTACTS, { headers: { cookie: "sb-127-auth-token=abc" } }),
        401,
        "unauthorized",
      );
      const mcp = await createKey(admin.actor, "mcp", "agente", { models: { [CONTACT]: "read" } });
      expectError(await rest("GET", CONTACTS, { key: mcp.plaintext }), 401, "unauthorized");

      const revoked = await createKey(admin.actor, "rest", "revocada", {
        models: { [CONTACT]: "read" },
      });
      expect((await rest("GET", CONTACTS, { key: revoked.plaintext })).status).toBe(200);
      await revokeKey(admin.actor, revoked.key.id);
      expectError(await rest("GET", CONTACTS, { key: revoked.plaintext }), 401, "unauthorized");

      const expiring = await createKey(admin.actor, "rest", "caducada", {
        models: { [CONTACT]: "read" },
      });
      await asSystem(
        (tx) => tx`
          update app.core_access_keys set expires_at = now() - interval '1 minute'
          where id = ${expiring.key.id}
        `,
      );
      const answer = await rest("GET", CONTACTS, { key: expiring.plaintext });
      expectError(answer, 401, "unauthorized");
      expect(answer.headers.get("www-authenticate")).toContain("Bearer");
    });

    it("limits failed attempts per client IP", async () => {
      const ip = testIp();
      for (let attempt = 0; attempt < REST_FAILED_AUTH_LIMIT.max; attempt++) {
        expect((await rest("GET", CONTACTS, { key: "wd_rest_nope", ip })).status).toBe(401);
      }
      const limited = await rest("GET", CONTACTS, { ip });
      expectError(limited, 429, "rate_limited");
      expect(limited.headers.get("retry-after")).toBe(String(REST_FAILED_AUTH_LIMIT.windowSeconds));
      expectError(await rest("GET", CONTACTS, { ip: testIp() }), 401, "unauthorized");
    });

    it("answers RateLimit-* headers and 429 past the per-key limit", async () => {
      const plaintext = await createKey(admin.actor, "rest", "ocupada", {
        models: { [CONTACT]: "read" },
      });
      const first = await rest("GET", CONTACTS, { key: plaintext.plaintext });
      expect(first.status).toBe(200);
      expect(first.headers.get("ratelimit-limit")).toBe(String(REST_REQUESTS_PER_MINUTE));
      expect(Number(first.headers.get("ratelimit-remaining"))).toBe(REST_REQUESTS_PER_MINUTE - 1);
      expect(Number(first.headers.get("ratelimit-reset"))).toBeGreaterThan(0);

      // The current and the previous window full: past the limit whatever the clock says.
      const bucket = rateLimitBucketHash(`rest:key:${plaintext.key.id}`);
      await fixtureDb()`
        insert into app.core_rate_limits (bucket, window_start, count)
        select ${bucket}, w, ${REST_REQUESTS_PER_MINUTE}
        from (select to_timestamp(floor(extract(epoch from clock_timestamp()) / 60) * 60) as now) t,
          lateral (values (t.now), (t.now - interval '60 seconds')) as v(w)
        on conflict (bucket, window_start) do update set count = excluded.count
      `;
      const limited = await rest("GET", CONTACTS, { key: plaintext.plaintext });
      expectError(limited, 429, "rate_limited");
      expect(limited.headers.get("ratelimit-remaining")).toBe("0");
      expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
    });
  });

  describe("generated endpoints", () => {
    it("lists with search, filters, sort, pages and a Link header", async () => {
      const plaintext = await key(admin, full());
      const tag = `Lista REST ${Date.now()}`;
      for (const n of [1, 2, 3]) {
        await created(
          await rest("POST", CONTACTS, {
            key: plaintext,
            body: { kind: "person", name: `${tag} ${n}`, city: n === 2 ? "Bilbao" : "Sevilla" },
          }),
        );
      }
      const page = await rest(
        "GET",
        `${CONTACTS}?q=${encodeURIComponent(tag)}&filter[kind]=person&sort=-name&per_page=2`,
        { key: plaintext },
      );
      expect(page.status).toBe(200);
      expect(page.body.meta).toEqual({ total: 3, page: 1, per_page: 2 });
      const rows = page.body.data as { id: string; name: string }[];
      expect(rows.map((row) => row.name)).toEqual([`${tag} 3`, `${tag} 2`]);
      const link = page.headers.get("link") ?? "";
      expect(link).toContain('rel="next"');
      expect(link).toContain("page=2");
      expect(link).not.toContain('rel="prev"');

      const filtered = await rest(
        "GET",
        `${CONTACTS}?q=${encodeURIComponent(tag)}&filter[city]=Bilbao&filter[kind][in]=person`,
        { key: plaintext },
      );
      expect((filtered.body.data as unknown[]).length).toBe(1);

      for (const bad of ["per_page=101", "sort=a,b", "filter[nope][eq]=1", "unknown=1"]) {
        const answer = await rest("GET", `${CONTACTS}?${bad}`, { key: plaintext });
        expectError(answer, 422, "validation_failed");
      }
    });

    it("creates, reads, updates and deletes as one audited operation each (integration)", async () => {
      const plaintext = await key(admin, full(), "ERP auditoría");
      const id = await created(
        await rest("POST", CONTACTS, {
          key: plaintext,
          body: { kind: "person", name: "REST Uno", city: "Madrid" },
        }),
      );
      const got = await rest("GET", `${CONTACTS}/${id}`, { key: plaintext });
      expect(got.status).toBe(200);
      expect(got.body.data).toMatchObject({ id, name: "REST Uno", city: "Madrid" });
      const etag = got.headers.get("etag") ?? "";
      expect(etag).toMatch(/^"\d+"$/);

      const changed = await rest("PATCH", `${CONTACTS}/${id}`, {
        key: plaintext,
        body: { city: "Toledo" },
        headers: { "if-match": etag },
      });
      expect(changed.status).toBe(200);
      expect(changed.body.data).toMatchObject({ name: "REST Uno", city: "Toledo" });
      const operationId = String(changed.body.meta?.operation_id);
      const [operation] = await fixtureDb()`
        select kind, actor_type, key_name from app.core_operations where id = ${operationId}
      `;
      expect(operation).toEqual({
        kind: "save",
        actor_type: "integration",
        key_name: "ERP auditoría",
      });
      const [audit] = await fixtureDb()`
        select actor_type, key_name from app.core_audit_log where operation_id = ${operationId}
      `;
      expect(audit).toEqual({ actor_type: "integration", key_name: "ERP auditoría" });

      // The old version again: the record changed since, so 409.
      expectError(
        await rest("PATCH", `${CONTACTS}/${id}`, {
          key: plaintext,
          body: { city: "Cuenca" },
          headers: { "if-match": etag },
        }),
        409,
        "conflict",
      );

      // Undo the change: a preview, then apply.
      const undo = await rest("POST", `/operations/${operationId}/undo`, { key: plaintext });
      expect(undo.status).toBe(200);
      const preview = undo.body.data as { token: string; count: number };
      const applied = await rest("POST", "/operations/apply", {
        key: plaintext,
        body: { token: preview.token, count: preview.count },
      });
      expect(applied.body.data).toMatchObject({ status: "applied", undo_of: operationId });
      expect((await rest("GET", `${CONTACTS}/${id}`, { key: plaintext })).body.data).toMatchObject({
        city: "Madrid",
      });

      const removed = await rest("DELETE", `${CONTACTS}/${id}`, { key: plaintext });
      expect(removed.status).toBe(200);
      expect(removed.body.data).toEqual({ id, deleted: true });
      // Deleted: not found any more (soft delete).
      expectError(await rest("GET", `${CONTACTS}/${id}`, { key: plaintext }), 404, "not_found");
    });

    it("answers 422 with details per field, and refuses unknown or hidden fields", async () => {
      const plaintext = await key(admin, full());
      const invalid = await rest("POST", CONTACTS, {
        key: plaintext,
        body: { kind: "robot", name: "" },
      });
      expectError(invalid, 422, "validation_failed");
      expect(invalid.body.error?.details?.map((detail) => detail.field).sort()).toEqual([
        "kind",
        "name",
      ]);
      const unknown = await rest("POST", CONTACTS, {
        key: plaintext,
        body: { kind: "person", name: "X", nickname: "y" },
      });
      expectError(unknown, 422, "validation_failed");
      expect(unknown.body.error?.details).toEqual([
        { field: "nickname", message: expect.any(String) },
      ]);
      expectError(
        await rest("POST", CONTACTS, { key: plaintext, body: "[1, 2]" }),
        422,
        "validation_failed",
      );
      expectError(
        await rest("POST", CONTACTS, { key: plaintext, body: "{not json" }),
        422,
        "validation_failed",
      );
      // A field the key may not see (cost needs write on products) is not there at all.
      const products = await rest("GET", "/inventory/products?per_page=1", { key: plaintext });
      expect(products.status).toBe(200);
      expect(Object.keys((products.body.data as object[])[0] ?? {})).not.toContain("cost");
    });

    it("refuses without permission (403), on serviceWrites models (405) and for many at once", async () => {
      const readOnly = await key(admin, { models: { [CONTACT]: "read" } });
      expectError(
        await rest("POST", CONTACTS, { key: readOnly, body: { kind: "person", name: "No" } }),
        403,
        "forbidden",
      );
      expectError(await rest("GET", "/inventory/products", { key: readOnly }), 403, "forbidden");
      const lines = await key(admin, { models: { "sales.order_line": "delete" } });
      expectError(
        await rest("POST", "/sales/order-lines", { key: lines, body: {} }),
        405,
        "method_not_allowed",
      );
      expectError(
        await rest("PATCH", CONTACTS, { key: readOnly, body: {} }),
        400,
        "preview_required",
      );
      expectError(await rest("GET", "/nope/things", { key: readOnly }), 404, "not_found");
      expectError(await rest("GET", "/core/users", { key: readOnly }), 404, "not_found");
    });

    it("never gives a record by id to a key that cannot see it (IDOR)", async () => {
      const plaintext = await key(admin, full());
      const id = await created(
        await rest("POST", CONTACTS, { key: plaintext, body: { kind: "person", name: "IDOR" } }),
      );
      // A key of the same owner without contacts: refused, nothing about the record.
      const other = await key(admin, { models: { "inventory.product": "read" } });
      const refused = await rest("GET", `${CONTACTS}/${id}`, { key: other });
      expectError(refused, 403, "forbidden");
      expect(JSON.stringify(refused.body)).not.toContain("IDOR");
      expectError(
        await rest("PATCH", `${CONTACTS}/${id}`, { key: other, body: { name: "Robado" } }),
        403,
        "forbidden",
      );
      expectError(await rest("DELETE", `${CONTACTS}/${id}`, { key: other }), 403, "forbidden");
      // An id of another model, an unknown id and a malformed one: 404 / 422, never a record.
      const product = (
        (await rest("GET", "/inventory/products?per_page=1", { key: plaintext })).body.data as {
          id: string;
        }[]
      )[0]?.id;
      expectError(
        await rest("GET", `${CONTACTS}/${product}`, { key: plaintext }),
        404,
        "not_found",
      );
      expectError(
        await rest("GET", `${CONTACTS}/00000000-0000-4000-8000-000000000000`, { key: plaintext }),
        404,
        "not_found",
      );
      expectError(
        await rest("GET", `${CONTACTS}/1%20or%201=1`, { key: plaintext }),
        404,
        "not_found",
      );
      // A manager's key never exceeds the manager: users are not reachable at all.
      const managers = await key(manager, { models: { [CONTACT]: "delete" } });
      expect((await rest("GET", `${CONTACTS}/${id}`, { key: managers })).status).toBe(200);
    });
  });

  describe("bulk and module actions", () => {
    it("previews a bulk change, refuses a wrong count, applies the exact one and undoes it", async () => {
      const plaintext = await key(admin, full());
      const ids: string[] = [];
      for (const n of [1, 2, 3]) {
        ids.push(
          await created(
            await rest("POST", CONTACTS, {
              key: plaintext,
              body: { kind: "person", name: `Lote REST ${n}`, city: "Lugo" },
            }),
          ),
        );
      }
      const preview = await rest("POST", "/bulk/preview", {
        key: plaintext,
        body: { model: CONTACT, ids, operation: { op: "set", field: "city", value: "Ourense" } },
      });
      expect(preview.status).toBe(200);
      const data = preview.body.data as {
        token: string;
        count: number;
        items: { id: string; changes: { field: string; before: unknown; after: unknown }[] }[];
      };
      expect(data.count).toBe(3);
      expect(data.items[0]?.changes).toEqual([{ field: "city", before: "Lugo", after: "Ourense" }]);
      // Nothing written yet.
      expect(
        (await rest("GET", `${CONTACTS}/${ids[0]}`, { key: plaintext })).body.data,
      ).toMatchObject({ city: "Lugo" });

      expectError(
        await rest("POST", "/operations/apply", {
          key: plaintext,
          body: { token: data.token, count: 2 },
        }),
        409,
        "count_mismatch",
      );
      const applied = await rest("POST", "/operations/apply", {
        key: plaintext,
        body: { token: data.token, count: 3 },
      });
      expect(applied.body.data).toMatchObject({ status: "applied", applied: 3 });
      // A token is used once.
      expectError(
        await rest("POST", "/operations/apply", {
          key: plaintext,
          body: { token: data.token, count: 3 },
        }),
        409,
        "confirmation_invalid",
      );
      const operationId = String((applied.body.data as { operation_id: string }).operation_id);
      const undo = await rest("POST", `/operations/${operationId}/undo`, { key: plaintext });
      const undoData = undo.body.data as { token: string; count: number };
      expect(undoData.count).toBe(3);
      await rest("POST", "/operations/apply", {
        key: plaintext,
        body: { token: undoData.token, count: undoData.count },
      });
      for (const id of ids) {
        expect(
          (await rest("GET", `${CONTACTS}/${id}`, { key: plaintext })).body.data,
        ).toMatchObject({ city: "Lugo" });
      }
    });

    it("refuses bulk and undo without their capabilities", async () => {
      const plain = await key(admin, { models: { [CONTACT]: "delete" } });
      expectError(
        await rest("POST", "/bulk/preview", {
          key: plain,
          body: {
            model: CONTACT,
            ids: [crypto.randomUUID()],
            operation: { op: "set", field: "city", value: "X" },
          },
        }),
        403,
        "forbidden",
      );
      expectError(
        await rest("POST", `/operations/${crypto.randomUUID()}/undo`, { key: plain }),
        403,
        "forbidden",
      );
      const bulk = await key(admin, full());
      expectError(
        await rest("POST", "/bulk/preview", {
          key: bulk,
          body: { model: CONTACT, operation: { op: "set", field: "city", value: "X" } },
        }),
        422,
        "validation_failed",
      );
      expectError(await rest("GET", "/bulk/preview", { key: bulk }), 405, "method_not_allowed");
    });

    it("refuses a module action at preview when the key lacks a right it needs (8a review)", async () => {
      const salesOnly = await key(admin, {
        models: { "sales.order": "write", "sales.order_line": "write", [CONTACT]: "read" },
        tools: { sales_order_confirm: true },
      });
      // The seed's sent quotation: refused before anything is previewed or written.
      const refused = await rest("POST", "/actions/sales_order_confirm", {
        key: salesOnly,
        body: { order_id: "5a1f0000-0000-4000-8000-000000000003" },
      });
      expectError(refused, 403, "forbidden");
      expect(refused.body.error?.message).toContain("inventory.stock_move");
    });

    it("previews a module action the key names, and hides the others", async () => {
      const allowed = await key(admin, {
        models: { "inventory.product": "read", "inventory.stock_move": "write" },
        tools: { inventory_stock_adjust: true },
      });
      const preview = await rest("POST", "/actions/inventory_stock_adjust", {
        key: allowed,
        body: { product: "HER-003", change: 2, reason: "Recuento REST" },
      });
      expect(preview.status).toBe(200);
      const data = preview.body.data as { token: string; count: number; summary: unknown };
      expect(data.count).toBe(1);
      expect(data.token).toMatch(/^wdc_/);
      expect(data.summary).toBeDefined();
      // Only previewed: never applied here, so stock is unchanged.

      const notNamed = await key(admin, {
        models: { "inventory.product": "read", "inventory.stock_move": "write" },
      });
      expectError(
        await rest("POST", "/actions/inventory_stock_adjust", {
          key: notNamed,
          body: { product: "HER-003", change: 2, reason: "x" },
        }),
        404,
        "not_found",
      );
      expectError(
        await rest("POST", "/actions/inventory_stock_adjust", {
          key: allowed,
          body: { product: "HER-003", change: "dos" },
        }),
        422,
        "validation_failed",
      );
    });
  });

  describe("OpenAPI", () => {
    it("is a valid OpenAPI 3.1 document, the key's own view with its custom fields", async () => {
      const preview = await engine.customFields.previewCreate(admin.actor, {
        subject: CONTACT,
        key: FIELD_KEY,
        type: "text",
        labels: { es: "Zona", en: "Zone" },
      });
      await engine.customFields.apply(admin.actor, preview.token as string, preview.count);

      const plaintext = await key(admin, full());
      const own = await rest("GET", "/openapi.json", { key: plaintext });
      expect(own.status).toBe(200);
      const document = own.body as {
        paths: Record<string, Record<string, unknown>>;
        components: { schemas: Record<string, { properties: Record<string, unknown> }> };
      };
      const validator = new Validator();
      const result = await validator.validate(document as never);
      expect(result.errors ?? []).toEqual([]);
      expect(result.valid).toBe(true);
      expect(document.components.schemas[CONTACT]?.properties[FIELD_KEY]).toMatchObject({
        "x-custom-field": true,
      });
      expect(Object.keys(document.paths[CONTACTS] ?? {}).sort()).toEqual(["get", "post"]);
      expect(document.paths["/bulk/preview"]).toBeDefined();
      // Products: read only for this key, and without the cost it may not see.
      expect(Object.keys(document.paths["/inventory/products"] ?? {})).toEqual(["get"]);
      expect(document.components.schemas["inventory.product"]?.properties).not.toHaveProperty(
        "cost",
      );
      // Models the key does not carry are not described.
      expect(document.paths["/sales/orders"]).toBeUndefined();

      // Without a key: the public shape, valid too, without custom fields.
      const open = await rest("GET", "/openapi.json");
      expect(open.status).toBe(200);
      const publicResult = await new Validator().validate(open.body as never);
      expect(publicResult.valid).toBe(true);
      const publicDoc = open.body as typeof document;
      expect(publicDoc.paths["/sales/orders"]).toBeDefined();
      expect(publicDoc.components.schemas[CONTACT]?.properties).not.toHaveProperty(FIELD_KEY);
      expect(publicDoc.components.schemas["inventory.product"]?.properties).not.toHaveProperty(
        "cost",
      );
      expect(publicDoc.paths["/core/users"]).toBeUndefined();
      // A bad key on the document is refused like anywhere else.
      expectError(await rest("GET", "/openapi.json", { key: "wd_rest_bad" }), 401, "unauthorized");
    });
  });
});
