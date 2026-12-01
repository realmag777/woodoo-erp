// Generated access-control suite (DIRECTRICES 14.1, 2.3, 2.4): every registered model (the
// core's, the modules', and a fixture model with every field type) × every role × list, get,
// create, update, delete, CSV export — through the services, directly in the database under RLS,
// through the HTTP surface (CSV route handler, form server action), through MCP (the tools a key
// with every level gets: key ∩ role = the role, stage 7a) and through REST (the endpoints the same
// key may use, stage 8a: list, get by id, create, update, delete) — plus IDOR attempts and
// the custom field definitions of every model (capability + model levels, 2.5). The
// expectation of each case comes from the model definition (expectedAccess). A last test proves
// the suite is not vacuous: with one permission default changed in a copy of a definition, the
// same observations no longer match.
import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { closeDb, type Actor } from "@/core/db";
import { createEngine, type Engine } from "@/core/engine";
import { formatInput } from "@/core/fields/input";
import { generateKey } from "@/core/keys/format";
import { toolBase } from "@/core/mcp/model-tools";
import { mcpTextContext } from "@/core/mcp/text";
import { createToolset, type Toolset } from "@/core/mcp/toolset";
import { modelPath, restModels } from "@/core/rest/models";
import { createMemoryModuleStateStore } from "@/core/modules";
import type { ModelDefinition } from "@/core/models/types";
import { keyForbiddenSubjects, roles, type Role } from "@/core/permissions";
import { formFields } from "@/core/views/record-actions";
import { modules } from "@/modules";
import { createAllTypesModel, type AllTypesModel } from "@/tests/fixtures/models/all-types";
import {
  asSystem,
  closeFixtureDb,
  createTestUser,
  deleteTestUsers,
  fixtureDb,
  insertKey,
  skipDb,
  type TestUser,
} from "@/tests/helpers/db";
import { restClient } from "@/tests/helpers/rest";

import {
  actions,
  expectedAccess,
  expectedCustomFields,
  expectedDatabase,
  fixtureTableName,
  observeCustomFields,
  observeDatabase,
  formChangesTitle,
  prepareModel,
  prepareRelationSamples,
  removeModuleRows,
  sampleValues,
  updatePatch,
  type Action,
  type ModelFixture,
  type Outcome,
} from "./suite";

// The HTTP surface runs as whoever `current.user` is; Next.js request APIs are replaced.
const current = vi.hoisted(() => ({
  user: null as null | { actor: { kind: "human"; userId: string } },
  engine: null as unknown,
}));
vi.mock("@/core/auth/session", () => ({
  requireUser: async () => {
    if (!current.user) throw new Error("no user");
    return { actor: current.user.actor, user: {} };
  },
}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ host: "127.0.0.1:3300", origin: "http://127.0.0.1:3300" }),
}));
vi.mock("next-intl/server", () => ({
  getLocale: async () => "es",
  getTranslations: async () => (key: string) => key,
}));
vi.mock("@/app/_server/engine", () => ({ getEngine: async () => current.engine }));

import { saveRecordAction } from "@/app/_server/record-actions";
import { GET as exportRoute } from "@/app/api/models/[subject]/export/route";

// A rule the definitions cannot express (14.1): writing pipeline stages also needs the
// capability crm_pipeline, which no key may carry, so RLS refuses a key's stage update.
const keyWriteBlocked = new Set(["crm.stage"]);

const isRefusal = (error: unknown) =>
  error instanceof Error &&
  "code" in error &&
  ["forbidden", "unsupported", "not_found"].includes(String((error as { code: string }).code));

async function succeeds(run: () => Promise<unknown>): Promise<boolean> {
  try {
    await run();
    return true;
  } catch (error) {
    if (isRefusal(error)) return false;
    throw error;
  }
}

describe.skipIf(skipDb)("generated access-control suite", () => {
  let engine: Engine;
  let fixtureModel: AllTypesModel;
  const users = {} as Record<Role, TestUser>;
  const fixtures = new Map<string, ModelFixture>();
  const outcomes: Outcome[] = [];
  let definitions: ModelDefinition[] = [];
  // MCP: per role, the toolset of a key whose map grants every model and capability.
  const toolsets = new Map<Role, { toolset: Toolset; names: Set<string> }>();
  // REST: per role, a usable REST key with the same map.
  const restKeys = new Map<Role, string>();

  async function restKey(role: Role): Promise<string> {
    let plaintext = restKeys.get(role);
    if (!plaintext) {
      const generated = generateKey("rest");
      const subjects = definitions.map((definition) => definition.subject);
      const permissions = {
        models: Object.fromEntries(subjects.map((subject) => [subject, "delete"])),
        capabilities: { custom_fields: true, bulk: true, undo: true },
      };
      const sql = fixtureDb();
      await sql`
        insert into app.core_access_keys (user_id, type, name, prefix, secret_hash, permissions)
        values (${users[role].userId}, 'rest', 'suite', ${generated.prefix},
          ${generated.secretHash}, ${sql.json(permissions)})
      `;
      plaintext = generated.plaintext;
      restKeys.set(role, plaintext);
    }
    return plaintext;
  }

  async function mcpTools(role: Role) {
    let found = toolsets.get(role);
    if (!found) {
      const subjects = definitions.map((definition) => definition.subject);
      const keyId = await insertKey(users[role], "mcp", {
        models: Object.fromEntries(subjects.map((subject) => [subject, "delete"])),
        capabilities: { custom_fields: true, bulk: true, undo: true },
      });
      const actor: Actor = { kind: "agent", userId: users[role].userId, keyId, keyName: "suite" };
      const toolset = createToolset({
        engine,
        actor,
        manifests: modules,
        context: mcpTextContext(modules),
      });
      found = { toolset, names: new Set((await toolset.list()).map((tool) => tool.name)) };
      toolsets.set(role, found);
    }
    return found;
  }

  beforeAll(async () => {
    fixtureModel = await createAllTypesModel(fixtureTableName());
    engine = await createEngine(modules, {
      extraModels: [fixtureModel.definition],
      moduleState: createMemoryModuleStateStore(),
    });
    current.engine = engine;
    for (const role of roles) users[role] = await createTestUser(role);
    definitions = [...engine.models.all()];
    await prepareRelationSamples(engine, definitions, users.admin.userId);
    for (const definition of definitions)
      fixtures.set(
        definition.subject,
        await prepareModel(
          engine,
          definition,
          Object.fromEntries(roles.map((role) => [role, users[role].userId])),
        ),
      );
  }, 120_000);

  afterAll(async () => {
    for (const fixture of fixtures.values()) await fixture.restore?.();
    if (engine) await removeModuleRows(engine, definitions);
    await fixtureModel?.drop();
    await deleteTestUsers([
      ...Object.values(users),
      ...[...fixtures.values()].flatMap((f) => f.users),
    ]);
    await closeFixtureDb();
    await closeDb();
  });

  /** Observes every action of `role` on one model, on all three surfaces. */
  async function observe(definition: ModelDefinition, role: Role): Promise<Outcome[]> {
    const fixture = fixtures.get(definition.subject) as ModelFixture;
    const user = users[role];
    const subject = definition.subject;
    const expected = expectedAccess(definition, role);
    const record = (
      surface: Outcome["surface"],
      action: Action,
      actual: boolean,
      wanted = expected[action],
    ) => ({
      model: subject,
      role,
      surface,
      action,
      expected: wanted,
      actual,
    });
    const results: Outcome[] = [];

    // (a) Services.
    results.push(
      record("service", "list", await succeeds(() => engine.data.list(user.actor, subject, {}))),
    );
    results.push(
      record(
        "service",
        "get",
        await succeeds(async () => {
          // IDOR: a known id gives the record to readers and nothing to anyone else.
          const found = await engine.data.get(user.actor, subject, fixture.targetId);
          if (!found) throw Object.assign(new Error("no record"), { code: "not_found" });
        }),
      ),
    );
    let written = "";
    const exported = await succeeds(() =>
      engine.data.exportCsv(
        user.actor,
        subject,
        {},
        {
          context: { formatters: {} as never, label: () => "x", yes: "y", no: "n" },
          write: (chunk) => void (written += chunk),
        },
      ),
    );
    results.push(record("service", "export", exported && written.length > 0));
    results.push(
      record(
        "service",
        "create",
        await succeeds(() =>
          engine.records.save(user.actor, subject, {
            values: sampleValues(engine, definition, `svc-${role}`),
          }),
        ),
      ),
    );
    const patch = updatePatch(definition, role);
    results.push(
      record(
        "service",
        "update",
        await succeeds(() =>
          engine.records.save(user.actor, subject, { id: fixture.targetId, values: patch }),
        ),
      ),
    );
    results.push(
      record(
        "service",
        "delete",
        await succeeds(() => engine.records.remove(user.actor, subject, fixture.deletable[role])),
      ),
    );

    // (b) The database under RLS, with this role's claims.
    const db = await observeDatabase(engine, fixture, user.actor, role);
    const dbExpected = expectedDatabase(definition, role);
    results.push(record("database", "list", db.read, dbExpected.read));
    results.push(record("database", "get", db.read, dbExpected.read));
    results.push(record("database", "create", db.create, dbExpected.create));
    results.push(record("database", "update", db.update, dbExpected.update));
    // Models soft-delete: a hard DELETE never removes a row, whoever tries.
    results.push(record("database", "delete", db.hardDelete, false));
    // A soft delete in the database needs the delete level, not only write (module tables:
    // app.enable_soft_delete_guard; carried over from 2.4).
    if (db.softDelete !== null) {
      results.push({
        ...record("database", "delete", db.softDelete, dbExpected.softDelete),
        detail: "soft delete (deleted_at)",
      });
    }

    // (c) HTTP: the CSV route handler and the form's server action.
    current.user = { actor: user.actor };
    const response = await exportRoute(
      new Request(`http://127.0.0.1:3300/api/models/${subject}/export`),
      {
        params: Promise.resolve({ subject }),
      },
    );
    const body = await response.text();
    const csvOk =
      response.status === 200 &&
      response.headers.get("content-type")?.startsWith("text/csv") === true;
    if (!csvOk)
      expect(body, `${subject} ${role}: refusal carries no data`).not.toContain(fixture.targetId);
    results.push(record("http", "export", csvOk));

    const admin = users.admin;
    const schema = await engine.resolver.getModelSchema(subject, admin.actor);
    const before = await engine.data.get(admin.actor, subject, fixture.targetId);
    const form = new FormData();
    form.set("__subject", subject);
    form.set("__id", fixture.targetId);
    for (const field of formFields(schema)) {
      const value = before?.record.values[field.key];
      if (field.type === "boolean") {
        if (value === true) form.set(field.key, "on");
      } else if (field.type === "multichoice") {
        for (const item of (value as string[] | undefined) ?? []) form.append(field.key, item);
      } else {
        form.set(field.key, formatInput(field, value, { locale: "es", timeZone: "Europe/Madrid" }));
      }
    }
    if (formChangesTitle(definition)) {
      form.set(definition.titleField, `Formulario ${role}`);
    } else {
      for (const [key, value] of Object.entries(patch)) {
        if (typeof value === "boolean") {
          if (value) form.set(key, "on");
          else form.delete(key);
        } else form.set(key, String(value));
      }
    }
    const state = await saveRecordAction({ status: "idle" }, form);
    results.push(
      record("http", "update", state.status === "saved" || state.status === "unchanged"),
    );
    const after = await engine.data.get(admin.actor, subject, fixture.targetId);
    if (state.status === "error") {
      // IDOR through the action: a refused save changed nothing.
      expect(after?.record.values[definition.titleField]).toBe(
        before?.record.values[definition.titleField],
      );
    }
    current.user = null;

    // (d) MCP: a key with every level and capability gets exactly the role's tools; a key never
    // carries the models no key may have (2.6). The get tool answers the record by its id (IDOR:
    // only to readers, who alone have the tool).
    const mcp = await mcpTools(role);
    const base = toolBase(subject);
    const keyable =
      definition.keyAccess !== false &&
      !(keyForbiddenSubjects as readonly string[]).includes(subject);
    const has = (suffix: string) => mcp.names.has(`${base}_${suffix}`);
    results.push(record("mcp", "list", has("list"), keyable && expected.list));
    let got = false;
    if (has("get")) {
      const tool = await mcp.toolset.find(`${base}_get`);
      const answer = await tool?.run({ id: fixture.targetId });
      got =
        (answer?.data as { record?: { id?: string } } | undefined)?.record?.id === fixture.targetId;
    }
    results.push(record("mcp", "get", got, keyable && expected.get));
    results.push(
      record(
        "mcp",
        "create",
        has("create"),
        keyable && expected.create && !definition.serviceWrites,
      ),
    );
    results.push(record("mcp", "update", has("update"), keyable && expected.update));
    results.push(record("mcp", "delete", has("delete"), keyable && expected.delete));

    // (e) REST: the same key map as a REST key; a model no key may carry has no endpoint at all.
    // Reads by id give the record only to readers (IDOR); writes are tried so that an allowed one
    // passes the permission check (key ∩ role) without changing anything: a create with a key
    // that is no field (422, checked after the permission, so nothing is ever created), an empty
    // patch of the target (it reads the row for update, so RLS answers too), the delete of an id
    // that does not exist (404). A refusal is 403, 404 or 405.
    const rest = restClient(engine);
    const key = await restKey(role);
    const path = `/${modelPath(definition)}`;
    const served = keyable && restModels(engine).has(modelPath(definition));
    const listed = await rest("GET", path, { key });
    results.push(record("rest", "list", listed.status === 200, keyable && expected.list));
    const byId = await rest("GET", `${path}/${fixture.targetId}`, { key });
    const gotTarget =
      byId.status === 200 &&
      (byId.body.data as { id?: string } | undefined)?.id === fixture.targetId;
    if (!gotTarget) {
      expect(JSON.stringify(byId.body), `${subject} ${role}: REST refusal`).not.toContain(
        fixture.targetId,
      );
    }
    results.push(record("rest", "get", gotTarget, keyable && expected.get));
    const posted = await rest("POST", path, { key, body: { not_a_field: true } });
    results.push(
      record(
        "rest",
        "create",
        posted.status === 422,
        keyable && expected.create && !definition.serviceWrites,
      ),
    );
    const patched = await rest("PATCH", `${path}/${fixture.targetId}`, { key, body: {} });
    results.push(
      record(
        "rest",
        "update",
        patched.status === 200,
        keyable && expected.update && !keyWriteBlocked.has(subject),
      ),
    );
    const deleted = await rest("DELETE", `${path}/${randomUUID()}`, { key });
    results.push(
      record("rest", "delete", served && deleted.status === 404, keyable && expected.delete),
    );
    return results;
  }

  it("covers every registered model, the core's and the modules' included", () => {
    expect(definitions.map((d) => d.subject)).toEqual(
      expect.arrayContaining([
        "core.user",
        "core.settings",
        "core.module_state",
        "core.role_permission",
        fixtureModel.subject,
        ...modules.flatMap((manifest) => (manifest.models ?? []).map((model) => model.subject)),
      ]),
    );
    expect(actions).toHaveLength(6);
  });

  it("matches the definitions for every model, role and action on every surface", async () => {
    for (const definition of definitions) {
      for (const role of roles) outcomes.push(...(await observe(definition, role)));
    }
    const mismatches = outcomes.filter((o) => o.expected !== o.actual);
    expect(mismatches).toEqual([]);
    // Every model × role × action is checked on the service surface.
    expect(outcomes.filter((o) => o.surface === "service")).toHaveLength(
      definitions.length * roles.length * 6,
    );
    // …and through MCP (no export tool), with tools given and refused.
    const mcp = outcomes.filter((o) => o.surface === "mcp");
    expect(mcp).toHaveLength(definitions.length * roles.length * 5);
    expect(mcp.some((o) => o.actual) && mcp.some((o) => !o.actual)).toBe(true);
    // …and through REST (no export endpoint: CSV is the web export), given and refused.
    const restOutcomes = outcomes.filter((o) => o.surface === "rest");
    expect(restOutcomes).toHaveLength(definitions.length * roles.length * 5);
    expect(restOutcomes.some((o) => o.actual) && restOutcomes.some((o) => !o.actual)).toBe(true);
    // Both answers occur: the suite is not all-allowed or all-refused.
    expect(outcomes.some((o) => o.actual)).toBe(true);
    expect(outcomes.some((o) => !o.actual)).toBe(true);
  }, 300_000);

  it("gives custom field definitions the custom_fields capability and the model's own levels", async () => {
    // One definition per model (as the admin, through the service), so readers have one to see.
    const seen: string[] = [];
    // Only this test's fields go afterwards: the demo has fields of its own (crm.contact).
    const keys: string[] = [];
    try {
      for (const definition of definitions) {
        const key = `acc_visible_${Math.random().toString(36).slice(2, 8)}`;
        keys.push(key);
        const preview = await engine.customFields.previewCreate(users.admin.actor, {
          subject: definition.subject,
          key,
          type: "text",
          labels: { es: "Visible" },
        });
        await engine.customFields.apply(users.admin.actor, preview.token as string, preview.count);
        seen.push(definition.subject);
      }
      const mismatches: unknown[] = [];
      let allowed = 0;
      for (const definition of definitions) {
        for (const role of roles) {
          const expected = expectedCustomFields(definition, role);
          const actual = await observeCustomFields(engine, definition, users[role].actor, role);
          const wanted = {
            read: expected.read,
            createService: expected.create,
            createDatabase: expected.create,
          };
          if (JSON.stringify(actual) !== JSON.stringify(wanted)) {
            mismatches.push({ model: definition.subject, role, expected: wanted, actual });
          }
          if (actual.createService) allowed++;
        }
      }
      expect(mismatches).toEqual([]);
      // Both answers occur: only the admin manages fields by default.
      expect(allowed).toBe(definitions.length);
    } finally {
      await asSystem(
        (tx) =>
          tx`delete from app.core_custom_fields where subject in ${tx(seen.length > 0 ? seen : [""])} and key in ${tx(keys.length > 0 ? keys : [""])}`,
      );
    }
  }, 120_000);

  it("is not vacuous: a changed permission default in a copy of a definition is caught", async () => {
    expect(outcomes.length).toBeGreaterThan(0);
    const real = fixtureModel.definition;
    // readonly: none → write in the copy; the database still says none.
    const changed: ModelDefinition = {
      ...real,
      permissions: { ...real.permissions, readonly: "write" },
    };
    const recomputed = outcomes
      .filter((o) => o.model === real.subject && o.role === "readonly" && o.surface === "service")
      .map((o) => ({ ...o, expected: expectedAccess(changed, "readonly")[o.action] }));
    const caught = recomputed.filter((o) => o.expected !== o.actual).map((o) => o.action);
    expect(caught).toEqual(expect.arrayContaining(["list", "get", "export", "create", "update"]));

    // And for core.user: giving `sales` read in a copy is caught too.
    const user = engine.models.require("core.user");
    const userCopy: ModelDefinition = { ...user, permissions: { sales: "read" } };
    const salesCases = outcomes.filter(
      (o) => o.model === "core.user" && o.role === "sales" && o.surface === "service",
    );
    expect(
      salesCases.filter((o) => expectedAccess(userCopy, "sales")[o.action] !== o.actual).length,
    ).toBeGreaterThan(0);
  });
});
