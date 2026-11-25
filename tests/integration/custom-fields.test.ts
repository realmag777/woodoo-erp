// Custom fields without code against the local database (DIRECTRICES 11, 3.6, 13, 14.1): the
// service's preview → apply → undo for create, edit, reorder, archive, restore and hard delete;
// key, type and option rules; value validation through the record service with the same field
// type rules; every surface reading the resolver (schema, list, filters, CSV, JSON Schema); and
// the rights — capability, model levels, admin-only hard delete, access keys — in the service and
// directly under RLS. A fixture model with every field type keeps other tests' models untouched.
import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  CUSTOM_FIELD_SUBJECT,
  missingLabelLanguages,
  type CustomFieldPreview,
} from "@/core/custom-fields";
import { checkUndoRights } from "@/core/changes/engine";
import type { AuditEntry } from "@/core/changes/undo";
import { closeDb, withActor, type Actor, type Tx } from "@/core/db";
import { createEngine, type Engine } from "@/core/engine";
import type { FormatContext } from "@/core/fields/registry";
import { createFormatters } from "@/core/i18n/format";
import { modelJsonSchema } from "@/core/models/json-schema";
import { createMemoryModuleStateStore } from "@/core/modules";
import { RecordError } from "@/core/records";
import { labelText } from "@/core/views/format";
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

const context: FormatContext = {
  formatters: createFormatters("es"),
  label: (label) =>
    typeof label === "string" ? (label.split(".").at(-1) ?? label) : (label.es ?? ""),
  yes: "Sí",
  no: "No",
};

const sizes = ["s", "m", "l", "xl"].map((value) => ({
  value,
  labels: { es: value.toUpperCase(), en: value.toUpperCase() },
}));

describe.skipIf(skipDb)("custom fields", () => {
  let model: AllTypesModel;
  let engine: Engine;
  let batched: Engine;
  let admin: TestUser;
  let manager: TestUser;
  let sales: TestUser;
  let readonly: TestUser;
  let ids: string[];
  const tag = randomUUID().replace(/-/g, "").slice(0, 8);

  beforeAll(async () => {
    model = await createAllTypesModel(`t_cf_${tag}`);
    const options = {
      extraModels: [model.definition],
      moduleState: createMemoryModuleStateStore(),
    };
    engine = await createEngine([], options);
    // Two records per batch: a hard delete of five values runs in three batches (13.3).
    batched = await createEngine([], { ...options, batchSize: 2 });
    [admin, manager, sales, readonly] = await Promise.all([
      createTestUser("admin"),
      createTestUser("manager"),
      createTestUser("sales"),
      createTestUser("readonly"),
    ]);
    ids = await model.seed(
      Array.from({ length: 6 }, (_, i) => ({ name: `Camiseta ${i + 1}`, stage: "draft" })),
    );
  });

  afterAll(async () => {
    await asSystem((tx) => tx`delete from app.core_custom_fields where subject = ${model.subject}`);
    await model?.drop();
    await deleteTestUsers([admin, manager, sales, readonly].filter(Boolean));
    await closeFixtureDb();
    await closeDb();
  });

  const field = (key: string, extra: Record<string, unknown> = {}) => ({
    subject: model.subject,
    key,
    type: "text",
    labels: { es: `Campo ${key}`, en: `Field ${key}` },
    ...extra,
  });

  async function applied(actor: Actor, preview: CustomFieldPreview, using = engine) {
    expect(preview.token).toBeTruthy();
    return using.customFields.apply(actor, preview.token as string, preview.count);
  }

  async function create(key: string, extra: Record<string, unknown> = {}) {
    const preview = await engine.customFields.previewCreate(admin.actor, field(key, extra));
    await applied(admin.actor, preview);
    const created = (await engine.customFields.list(admin.actor, model.subject)).find(
      (candidate) => candidate.key === key,
    );
    if (!created) throw new Error(`field ${key} not created`);
    return created;
  }

  const customOf = async (id: string) => {
    const [row] = await fixtureDb()<{ custom: Record<string, unknown> }[]>`
      select custom from ${fixtureDb()(model.table)} where id = ${id}
    `;
    return row?.custom ?? {};
  };

  it("creates a field as one previewed operation of kind custom_field on core.custom_field", async () => {
    const preview = await engine.customFields.previewCreate(
      admin.actor,
      field("talla", {
        type: "choice",
        labels: { es: "Talla", en: "Size" },
        options: sizes,
        showInList: true,
        searchable: true,
      }),
    );
    expect(preview).toMatchObject({ count: 1, model: model.subject, valueCount: 0 });
    expect(preview.items[0]).toMatchObject({ subject: CUSTOM_FIELD_SUBJECT, op: "create" });
    // A wrong count is refused (13.4); the right one applies.
    await expect(
      engine.customFields.apply(admin.actor, preview.token as string, 2),
    ).rejects.toMatchObject({ code: "count_mismatch" });
    const result = await applied(admin.actor, preview);
    expect(result).toMatchObject({ status: "applied", applied: 1 });

    const [operation] = await fixtureDb()<
      { kind: string; subject: string; record_count: number }[]
    >`
      select kind, subject, record_count from app.core_operations where id = ${result.operationId}
    `;
    expect(operation).toEqual({
      kind: "custom_field",
      subject: CUSTOM_FIELD_SUBJECT,
      record_count: 1,
    });
    const [audit] = await fixtureDb()<{ subject: string; action: string }[]>`
      select subject, action from app.core_audit_log where operation_id = ${result.operationId}
    `;
    expect(audit).toEqual({ subject: CUSTOM_FIELD_SUBJECT, action: "insert" });
  });

  it("shows the field on every surface the resolver feeds (11.2)", async () => {
    const schema = await engine.resolver.getModelSchema(model.subject, manager.actor);
    const talla = schema.field("talla");
    expect(talla).toMatchObject({ custom: true, storage: { kind: "custom", key: "talla" } });
    expect(schema.form.at(-1)?.rows).toContainEqual(["talla"]);
    expect(schema.list.columns.map((f) => f.key)).toContain("talla");
    expect(schema.filters.map((f) => f.key)).toContain("talla");
    expect(modelJsonSchema(schema, "create").properties).toMatchObject({
      talla: { type: ["string", "null"], enum: ["s", "m", "l", "xl"], "x-custom-field": true },
    });

    // Values: the record service validates them with the field type registry (11.3).
    await engine.records.save(manager.actor, model.subject, {
      id: ids[0] as string,
      values: { talla: "m" },
    });
    await expect(
      engine.records.save(manager.actor, model.subject, {
        id: ids[1] as string,
        values: { talla: "xxl" },
      }),
    ).rejects.toMatchObject({
      code: "invalid",
      issues: [{ field: "talla", messageKey: "validation.invalidChoice" }],
    });
    expect(await customOf(ids[0] as string)).toEqual({ talla: "m" });

    // Filter (GIN containment), list value, CSV column after the built-ins.
    const filtered = await engine.data.list(manager.actor, model.subject, {
      filters: [{ field: "talla", operator: "in", values: ["m"] }],
    });
    expect(filtered.rows.map((row) => row.id)).toEqual([ids[0]]);
    expect(filtered.rows[0]?.values.talla).toBe("m");
    let csv = "";
    await engine.data.exportCsv(
      manager.actor,
      model.subject,
      {},
      {
        context,
        write: (chunk) => void (csv += chunk),
      },
    );
    const [header, ...lines] = csv.replace(/^﻿/, "").trim().split("\r\n");
    expect(header?.split(",").at(-1)).toBe("Talla");
    expect(lines.some((line) => line.endsWith(",M"))).toBe(true);
  });

  it("refuses malformed, reserved, built-in and taken keys, and an empty default-language label", async () => {
    const issueOf = async (input: object) => {
      try {
        await engine.customFields.previewCreate(admin.actor, input);
      } catch (error) {
        return error as { code: string; issues: { field: string; messageKey: string }[] };
      }
      throw new Error("not refused");
    };
    expect((await issueOf(field("Bad Key"))).issues).toContainEqual({
      field: "key",
      messageKey: "customFields.errors.keyFormat",
    });
    expect((await issueOf(field("custom"))).issues).toContainEqual({
      field: "key",
      messageKey: "customFields.errors.keyReserved",
    });
    expect((await issueOf(field("name"))).issues).toContainEqual({
      field: "key",
      messageKey: "customFields.errors.keyBuiltin",
    });
    expect(await issueOf(field("talla"))).toMatchObject({
      code: "key_taken",
      issues: [{ field: "key", messageKey: "customFields.errors.keyTaken" }],
    });
    expect(
      (await issueOf(field("sin_etiqueta", { labels: { es: " ", en: "Only English" } }))).issues,
    ).toContainEqual({
      field: "labels.es",
      messageKey: "customFields.errors.labelRequired",
    });
    expect(
      (
        await issueOf(
          field("opciones", { type: "choice", options: [{ value: "A B", labels: {} }] }),
        )
      ).issues,
    ).toEqual(
      expect.arrayContaining([
        { field: "options.0.value", messageKey: "customFields.errors.optionValue" },
        { field: "options.0.labels.es", messageKey: "customFields.errors.optionLabelRequired" },
      ]),
    );
    expect(
      (await issueOf(field("defecto", { type: "number", defaultValue: "abc" }))).issues,
    ).toContainEqual({
      field: "defaultValue",
      messageKey: "customFields.errors.defaultInvalid",
    });
    await expect(
      engine.customFields.previewCreate(admin.actor, { ...field("extra"), unknown: true }),
    ).rejects.toMatchObject({ code: "invalid" });
    await expect(
      engine.customFields.previewCreate(
        admin.actor,
        field("en_definiciones", { subject: CUSTOM_FIELD_SUBJECT }),
      ),
    ).rejects.toMatchObject({ code: "not_a_model" });
  });

  it("changes the type only while no record holds a value", async () => {
    const nota = await create("nota");
    const changed = await engine.customFields.previewUpdate(admin.actor, nota.id, {
      type: "longtext",
    });
    await applied(admin.actor, changed);
    await engine.records.save(admin.actor, model.subject, {
      id: ids[1] as string,
      values: { nota: "Hola" },
    });
    await expect(
      engine.customFields.previewUpdate(admin.actor, nota.id, { type: "number" }),
    ).rejects.toMatchObject({ code: "type_locked", issues: [{ field: "type" }] });
    // The database refuses it too, whoever writes (backstop of the service).
    await expect(
      withActor(
        admin.actor,
        (tx) => tx`
        update app.core_custom_fields set type = 'number' where id = ${nota.id}
      `,
      ),
    ).rejects.toMatchObject({ code: "23514" });
  });

  it("keeps option values once used; their labels may change", async () => {
    const talla = (await engine.customFields.list(admin.actor, model.subject)).find(
      (f) => f.key === "talla",
    );
    if (!talla) throw new Error("no talla");
    // "m" is used by a record: renaming or removing its value is refused.
    await expect(
      engine.customFields.previewUpdate(admin.actor, talla.id, {
        options: sizes.map((o) => (o.value === "m" ? { ...o, value: "medium" } : o)),
      }),
    ).rejects.toMatchObject({ code: "option_in_use", params: { value: "m" } });
    // An unused value may go; a used value's label may change.
    const relabel = await engine.customFields.previewUpdate(admin.actor, talla.id, {
      options: sizes
        .filter((o) => o.value !== "xl")
        .map((o) => (o.value === "m" ? { ...o, labels: { es: "Mediana", en: "Medium" } } : o)),
    });
    await applied(admin.actor, relabel);
    const schema = await engine.resolver.getModelSchema(model.subject, admin.actor);
    const options = (
      schema.field("talla") as unknown as { options: { value: string; label: unknown }[] }
    ).options;
    expect(options.map((o) => o.value)).toEqual(["s", "m", "l"]);
    expect(options[1]?.label).toEqual({ es: "Mediana", en: "Medium" });
  });

  it("validates required fields on the next save and gives new records the default", async () => {
    const codigo = await create("codigo", { required: true, defaultValue: "SIN-CODIGO" });
    // Existing records stay valid: a save that does not touch the field passes.
    await engine.records.save(manager.actor, model.subject, {
      id: ids[2] as string,
      values: { name: "Camiseta 3b" },
    });
    // The form sends every field: an empty required value is refused.
    await expect(
      engine.records.save(manager.actor, model.subject, {
        id: ids[2] as string,
        values: { codigo: "" },
      }),
    ).rejects.toMatchObject({ issues: [{ field: "codigo", messageKey: "validation.required" }] });
    const created = await engine.records.save(manager.actor, model.subject, {
      values: { name: "Nueva" },
    });
    expect(await customOf(created.record.id)).toMatchObject({ codigo: "SIN-CODIGO" });
    ids.push(created.record.id);
    // A required field without a default must be given on create.
    const requerido = await create("requerido", { required: true });
    await expect(
      engine.records.save(manager.actor, model.subject, { values: { name: "Otra", codigo: "X" } }),
    ).rejects.toMatchObject({
      issues: [{ field: "requerido", messageKey: "validation.required" }],
    });
    for (const id of [codigo.id, requerido.id]) {
      await applied(admin.actor, await engine.customFields.previewArchive(admin.actor, id));
    }
  });

  it("archives a field: gone from every surface and from validation, values kept; restore brings it back", async () => {
    const talla = (await engine.customFields.list(admin.actor, model.subject)).find(
      (f) => f.key === "talla",
    );
    if (!talla) throw new Error("no talla");
    const archive = await applied(
      admin.actor,
      await engine.customFields.previewArchive(admin.actor, talla.id),
    );
    let schema = await engine.resolver.getModelSchema(model.subject, manager.actor);
    expect(schema.field("talla")).toBeUndefined();
    expect(modelJsonSchema(schema).properties).not.toHaveProperty("talla");
    await expect(
      engine.records.save(manager.actor, model.subject, {
        id: ids[0] as string,
        values: { talla: "s" },
      }),
    ).rejects.toMatchObject({ issues: [{ field: "talla", messageKey: "validation.notWritable" }] });
    // Saving other values of the record keeps the archived value.
    await engine.records.save(manager.actor, model.subject, {
      id: ids[0] as string,
      values: { name: "Camiseta 1b" },
    });
    expect(await customOf(ids[0] as string)).toMatchObject({ talla: "m" });
    await expect(engine.customFields.previewArchive(admin.actor, talla.id)).rejects.toMatchObject({
      code: "no_change",
    });

    // Undo of the archive is the generic undo of its operation.
    const undo = await engine.changes.previewUndo(admin.actor, archive.operationId);
    expect(undo.count).toBe(1);
    await engine.changes.apply(admin.actor, undo.token as string, undo.count);
    schema = await engine.resolver.getModelSchema(model.subject, manager.actor);
    expect(schema.field("talla")).toBeDefined();
    const row = await engine.data.get(manager.actor, model.subject, ids[0] as string);
    expect(row?.record.values.talla).toBe("m");

    // Archive and restore through the service as well.
    await applied(admin.actor, await engine.customFields.previewArchive(admin.actor, talla.id));
    await applied(admin.actor, await engine.customFields.previewRestore(admin.actor, talla.id));
    expect(
      (await engine.resolver.getModelSchema(model.subject, manager.actor)).field("talla"),
    ).toBeDefined();
  });

  it("reorders with up and down as one operation", async () => {
    const before = (await engine.customFields.list(admin.actor, model.subject)).filter(
      (f) => !f.archivedAt,
    );
    const second = before[1];
    if (!second) throw new Error("need two fields");
    const preview = await engine.customFields.previewMove(admin.actor, second.id, "up");
    await applied(admin.actor, preview);
    const after = (await engine.customFields.list(admin.actor, model.subject)).filter(
      (f) => !f.archivedAt,
    );
    expect(after.map((f) => f.key)).toEqual([
      before[1]?.key,
      before[0]?.key,
      ...before.slice(2).map((f) => f.key),
    ]);
    const schema = await engine.resolver.getModelSchema(model.subject, admin.actor);
    expect(schema.custom.map((f) => f.key)).toEqual(after.map((f) => f.key));
    await expect(
      engine.customFields.previewMove(admin.actor, after[0]?.id as string, "up"),
    ).rejects.toMatchObject({ code: "first_or_last" });
  });

  it("undo restores only the custom keys an operation changed (3.6)", async () => {
    await create("color");
    const id = ids[3] as string;
    const first = await engine.records.save(manager.actor, model.subject, {
      id,
      values: { color: "rojo" },
    });
    await engine.records.save(manager.actor, model.subject, { id, values: { nota: "después" } });
    const undo = await engine.changes.previewUndo(admin.actor, first.operationId as string);
    // The later change touched another custom field: nothing of it is overwritten.
    expect(undo.overwrites).toEqual([]);
    await engine.changes.apply(admin.actor, undo.token as string, undo.count);
    expect(await customOf(id)).toEqual({ nota: "después" });
    // A later change of the same custom field is named in the warning.
    const again = await engine.records.save(manager.actor, model.subject, {
      id,
      values: { color: "azul" },
    });
    await engine.records.save(manager.actor, model.subject, { id, values: { color: "verde" } });
    const warned = await engine.changes.previewUndo(admin.actor, again.operationId as string);
    expect(warned.overwrites).toEqual([expect.objectContaining({ fields: ["custom.color"] })]);
  });

  it("hard-deletes only for the admin, archived first, counting values; undo restores definition and values", async () => {
    const borrar = await create("borrar");
    const holders = [ids[0], ids[1], ids[2], ids[4], ids[5]] as string[];
    for (const id of holders) {
      await engine.records.save(admin.actor, model.subject, {
        id,
        values: { borrar: `valor ${id.slice(0, 4)}` },
      });
    }
    // Soft-deleted records lose the value too.
    await engine.records.remove(admin.actor, model.subject, ids[5] as string);

    await expect(engine.customFields.previewDelete(admin.actor, borrar.id)).rejects.toMatchObject({
      code: "not_archived",
    });
    await applied(admin.actor, await engine.customFields.previewArchive(admin.actor, borrar.id));
    // A manager — even one who could manage fields — and keys never hard-delete.
    await expect(engine.customFields.previewDelete(manager.actor, borrar.id)).rejects.toMatchObject(
      {
        code: "forbidden",
      },
    );

    const preview = await batched.customFields.previewDelete(admin.actor, borrar.id);
    expect(preview).toMatchObject({ valueCount: 5, count: 6 });
    expect(await batched.customFields.valueCount(admin.actor, model.subject, "borrar")).toBe(5);
    const result = await applied(admin.actor, preview, batched);
    expect(result).toMatchObject({ status: "applied", applied: 6, batches: 3 });
    for (const id of holders) expect(await customOf(id)).not.toHaveProperty("borrar");
    expect(
      (await engine.customFields.list(admin.actor, model.subject)).map((f) => f.key),
    ).not.toContain("borrar");
    // The key is never reused.
    await expect(
      engine.customFields.previewCreate(admin.actor, field("borrar")),
    ).rejects.toMatchObject({
      code: "key_taken",
    });

    // Undoing it needs what deleting needed: an admin's own key (custom_fields, undo, bulk,
    // write on the model) is refused at preview, before anything is restored.
    const keyId = await insertKey(admin, "mcp", {
      capabilities: { custom_fields: true, undo: true, bulk: true },
      models: { [model.subject]: "write" },
    });
    const agent: Actor = { kind: "agent", userId: admin.userId, keyId, keyName: "deshacer" };
    await expect(engine.changes.previewUndo(agent, result.operationId)).rejects.toMatchObject({
      code: "forbidden",
      params: { subject: CUSTOM_FIELD_SUBJECT, level: "delete" },
    });
    for (const id of holders) expect(await customOf(id)).not.toHaveProperty("borrar");

    const undo = await engine.changes.previewUndo(admin.actor, result.operationId);
    expect(undo.count).toBe(6);
    // The definition comes back first; the values follow (also into the soft-deleted record).
    expect(undo.items[0]).toMatchObject({ subject: CUSTOM_FIELD_SUBJECT, op: "restore" });
    expect(undo.items.slice(1).every((item) => item.op === "restore_custom")).toBe(true);
    await engine.changes.apply(admin.actor, undo.token as string, undo.count);
    for (const id of holders) expect(await customOf(id)).toHaveProperty("borrar");
    const restored = (await engine.customFields.list(admin.actor, model.subject)).find(
      (f) => f.key === "borrar",
    );
    expect(restored).toMatchObject({ deletedAt: null });
    expect(restored?.archivedAt).not.toBeNull();
  });

  it("refuses the undo of a hard delete to a manager granted custom_fields (delete is the admin's)", async () => {
    const origin = { kind: "custom_field", recordCount: 6 };
    const entry = (changedFields: string[]): AuditEntry => ({
      id: 1,
      subject: CUSTOM_FIELD_SUBJECT,
      recordId: randomUUID(),
      action: "update",
      before: null,
      after: null,
      changedFields,
    });
    // The grant lives only inside this transaction (rolled back), so no other test sees it.
    const outcome = await fixtureDb()
      .begin(async (tx) => {
        // A fixture grant (audited table): written as a system job, then the person acts.
        await tx`select set_config('app.actor_type', 'system', true)`;
        await tx`
          insert into app.core_role_permissions (role, subject, kind, level, source)
          values ('manager', 'custom_fields', 'capability', 'write', 'override')
          on conflict (role, subject) do update set level = 'write', source = 'override'
        `;
        await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: manager.userId, role: "authenticated" })}, true)`;
        await tx`select set_config('app.actor_type', 'human', true)`;
        await tx`set local role authenticated`;
        const db = tx as unknown as Tx;
        // An edit of the definition: the manager may undo it.
        await checkUndoRights(db, origin, [entry(["required"])]);
        const refused = await checkUndoRights(db, origin, [entry(["deleted_at"])]).catch(
          (error: unknown) => error,
        );
        throw Object.assign(new Error("rollback"), { refused });
      })
      .catch((error: { refused?: unknown }) => error.refused);
    expect(outcome).toMatchObject({
      code: "forbidden",
      params: { subject: CUSTOM_FIELD_SUBJECT, level: "delete" },
    });
  });

  it("never writes an ordinary undo into a record soft-deleted since (3.6)", async () => {
    await create("probe");
    const [x] = (await model.seed([{ name: "Sonda" }])) as [string];
    await engine.records.save(sales.actor, model.subject, { id: x, values: { probe: "a" } });
    const second = await engine.records.save(sales.actor, model.subject, {
      id: x,
      values: { probe: "b" },
    });
    await engine.records.remove(manager.actor, model.subject, x);
    const undo = await engine.changes.previewUndo(sales.actor, second.operationId as string);
    expect(undo).toMatchObject({ count: 0, token: null });
    expect(undo.excluded).toEqual([expect.objectContaining({ id: x, reason: "deleted" })]);
    expect(await customOf(x)).toEqual({ probe: "b" });
  });

  it("asks of an undo what the undone operation needed: delete for a delete, bulk for a bulk", async () => {
    // Sales: write and undo on the fixture model, but neither delete nor bulk.
    const [y, z] = (await model.seed([{ name: "Uno" }, { name: "Dos" }])) as [string, string];
    const removed = await engine.records.remove(manager.actor, model.subject, y);
    await expect(
      engine.changes.previewUndo(sales.actor, removed.operationId),
    ).rejects.toMatchObject({
      code: "forbidden",
      params: { subject: model.subject, level: "delete" },
    });
    const bulk = await engine.changes.preview(manager.actor, {
      subject: model.subject,
      items: [
        { op: "update", id: z, patch: { name: "Dos b" } },
        { op: "update", id: ids[1] as string, patch: { name: "Camiseta 2b" } },
      ],
    });
    const done = await engine.changes.apply(manager.actor, bulk.token as string, bulk.count);
    await expect(engine.changes.previewUndo(sales.actor, done.operationId)).rejects.toMatchObject({
      code: "forbidden",
      params: { subject: "bulk" },
    });
    // The manager has both: the same undos go through.
    for (const operation of [removed.operationId, done.operationId]) {
      const undo = await engine.changes.previewUndo(manager.actor, operation);
      await engine.changes.apply(manager.actor, undo.token as string, undo.count);
    }
  });

  it("undoes the creation of a field: archived, gone from the resolver, values kept", async () => {
    const preview = await engine.customFields.previewCreate(admin.actor, field("deshecho"));
    const created = await applied(admin.actor, preview);
    await engine.records.save(manager.actor, model.subject, {
      id: ids[0] as string,
      values: { deshecho: "se queda" },
    });
    expect(
      (await engine.resolver.getModelSchema(model.subject, manager.actor)).field("deshecho"),
    ).toBeDefined();
    const undo = await engine.changes.previewUndo(admin.actor, created.operationId);
    expect(undo).toMatchObject({ count: 1, items: [{ op: "cancel_create" }] });
    const result = await engine.changes.apply(admin.actor, undo.token as string, undo.count);
    expect(result).toMatchObject({ status: "applied", applied: 1 });
    // Undo of a creation archives the field (deviation 3): hidden everywhere, value kept.
    const field_ = (await engine.customFields.list(admin.actor, model.subject)).find(
      (candidate) => candidate.key === "deshecho",
    );
    expect(field_).toMatchObject({ deletedAt: null });
    expect(field_?.archivedAt).not.toBeNull();
    expect(
      (await engine.resolver.getModelSchema(model.subject, manager.actor)).field("deshecho"),
    ).toBeUndefined();
    expect(await customOf(ids[0] as string)).toMatchObject({ deshecho: "se queda" });
  });

  it("keeps at most 50 definitions per model, archived ones included, in the service and the database", async () => {
    const small = await createAllTypesModel(`t_cfl_${tag}`);
    try {
      const limited = await createEngine([], {
        extraModels: [small.definition],
        moduleState: createMemoryModuleStateStore(),
      });
      // 49 straight into the table (a system job), one archived.
      await asSystem(async (tx) => {
        for (let i = 0; i < 49; i++) {
          await tx`
            insert into app.core_custom_fields (subject, key, type, labels, archived_at)
            values (${small.subject}, ${`f${i}`}, 'text', '{"es":"F"}', ${i === 0 ? new Date() : null})
          `;
        }
      });
      const fiftieth = await limited.customFields.previewCreate(admin.actor, {
        ...field("quincuagesimo"),
        subject: small.subject,
      });
      await limited.customFields.apply(admin.actor, fiftieth.token as string, fiftieth.count);
      await expect(
        limited.customFields.previewCreate(admin.actor, {
          ...field("uno_mas"),
          subject: small.subject,
        }),
      ).rejects.toMatchObject({ code: "too_many_fields", params: { max: 50 } });
      await expect(
        asSystem(
          (tx) => tx`
          insert into app.core_custom_fields (subject, key, type, labels)
          values (${small.subject}, 'por_sql', 'text', '{"es":"SQL"}')
        `,
        ),
      ).rejects.toMatchObject({ code: "23514" });
    } finally {
      await asSystem(
        (tx) => tx`delete from app.core_custom_fields where subject = ${small.subject}`,
      );
      await small.drop();
    }
  });

  it("reports languages without a label and falls back to the default language", async () => {
    const solo = await create("solo_es", { labels: { es: "Solo español" } });
    expect(missingLabelLanguages(solo, ["es", "en"])).toEqual(["en"]);
    const schema = await engine.resolver.getModelSchema(model.subject, admin.actor);
    expect(labelText(schema.field("solo_es")?.label as never, "en", (key) => key)).toBe(
      "Solo español",
    );
  });

  describe("rights", () => {
    it("refuses people without the custom_fields capability, in the service and in the database", async () => {
      // Manager: write on the model, but custom_fields is the admin's by default.
      await expect(
        engine.customFields.previewCreate(manager.actor, field("del_gerente")),
      ).rejects.toMatchObject({
        code: "forbidden",
      });
      expect(await engine.customFields.managedModels(manager.actor)).toEqual([]);
      for (const user of [manager, sales, readonly]) {
        await expect(
          withActor(
            user.actor,
            (tx) => tx`
            insert into app.core_custom_fields (subject, key, type, labels)
            values (${model.subject}, 'directo', 'text', '{"es":"Directo"}')
          `,
          ),
        ).rejects.toMatchObject({ code: "42501" });
      }
      await expect(
        withActor(
          manager.actor,
          (tx) => tx`select app.custom_field_value_count(${model.subject}, 'talla')`,
        ),
      ).rejects.toMatchObject({ code: "42501" });
    });

    it("lets a manager whose role was granted custom_fields manage fields, never hard-delete", async () => {
      // The grant lives only inside this transaction (rolled back), so no other test sees it.
      const sql = fixtureDb();
      const refused = await sql
        .begin(async (tx) => {
          // A fixture grant (audited table): written as a system job, then the person acts.
          await tx`select set_config('app.actor_type', 'system', true)`;
          await tx`
            insert into app.core_role_permissions (role, subject, kind, level, source)
            values ('manager', 'custom_fields', 'capability', 'write', 'override')
            on conflict (role, subject) do update set level = 'write', source = 'override'
          `;
          await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: manager.userId, role: "authenticated" })}, true)`;
          await tx`select set_config('app.actor_type', 'human', true)`;
          await tx`set local role authenticated`;
          const [rights] = await tx<{ manage: boolean; remove: boolean }[]>`
            select app.can('core.custom_field', 'write') as manage,
              app.can('core.custom_field', 'delete') as remove
          `;
          throw Object.assign(new Error("rollback"), { rights });
        })
        .catch((error: { rights?: { manage: boolean; remove: boolean } }) => error.rights);
      expect(refused).toEqual({ manage: true, remove: false });
    });

    it("shows definitions only to readers of the model, and values stay with the model's levels", async () => {
      const visible = await withActor(
        sales.actor,
        (tx) => tx`
        select key from app.core_custom_fields where subject = ${model.subject}
      `,
      );
      expect(visible.length).toBeGreaterThan(0);
      const hidden = await withActor(
        readonly.actor,
        (tx) => tx`
        select key from app.core_custom_fields where subject = ${model.subject}
      `,
      );
      expect(hidden).toEqual([]);
      await expect(engine.customFields.list(readonly.actor, model.subject)).resolves.toEqual([]);
      const schema = await engine.resolver.getModelSchema(model.subject, readonly.actor);
      expect(schema.access.read).toBe(false);
      expect(schema.custom).toEqual([]);
    });

    it("lets an access key with custom_fields and write on the model create fields, never hard-delete", async () => {
      const keyId = await insertKey(admin, "mcp", {
        capabilities: { custom_fields: true },
        models: { [model.subject]: "write" },
      });
      const agent: Actor = { kind: "agent", userId: admin.userId, keyId, keyName: "prueba" };
      const preview = await engine.customFields.previewCreate(agent, field("del_agente"));
      const result = await applied(agent, preview);
      const [operation] = await fixtureDb()<{ actor_type: string }[]>`
        select actor_type from app.core_operations where id = ${result.operationId}
      `;
      expect(operation).toEqual({ actor_type: "agent" });
      const created = (await engine.customFields.list(admin.actor, model.subject)).find(
        (f) => f.key === "del_agente",
      );
      await applied(agent, await engine.customFields.previewArchive(agent, created?.id as string));
      await expect(
        engine.customFields.previewDelete(agent, created?.id as string),
      ).rejects.toMatchObject({
        code: "forbidden",
      });
      const rights = await withActor(
        agent,
        (tx) => tx<{ remove: boolean }[]>`
        select app.can('core.custom_field', 'delete') as remove
      `,
      );
      expect(rights).toEqual([{ remove: false }]);

      // Without the capability in its map, the same key is refused.
      const plain = await insertKey(admin, "mcp", { models: { [model.subject]: "write" } });
      await expect(
        engine.customFields.previewCreate(
          { kind: "agent", userId: admin.userId, keyId: plain, keyName: "sin" },
          field("sin_capacidad"),
        ),
      ).rejects.toMatchObject({ code: "forbidden" });
    });

    it("keeps definitions out of the generic preview and record service", async () => {
      const [anyField] = await engine.customFields.list(admin.actor, model.subject);
      await expect(
        engine.changes.preview(admin.actor, {
          subject: CUSTOM_FIELD_SUBJECT,
          items: [{ op: "update", id: anyField?.id as string, patch: { required: true } }],
        }),
      ).rejects.toBeInstanceOf(RecordError);
      await expect(
        engine.records.save(admin.actor, CUSTOM_FIELD_SUBJECT, { values: field("x") }),
      ).rejects.toMatchObject({ code: "unsupported" });
    });

    it("guards identity, tombstones and the hard delete in the database", async () => {
      const [anyField] = await engine.customFields.list(admin.actor, model.subject);
      await expect(
        withActor(
          admin.actor,
          (tx) =>
            tx`update app.core_custom_fields set key = 'otra' where id = ${anyField?.id as string}`,
        ),
      ).rejects.toMatchObject({ code: "42501" });
      // No delete grant: a hard delete is a tombstone written by the service.
      await expect(
        withActor(
          admin.actor,
          (tx) => tx`delete from app.core_custom_fields where id = ${anyField?.id as string}`,
        ),
      ).rejects.toMatchObject({ code: "42501" });
      // Inserting for something that is not a model table is refused.
      await expect(
        asSystem(
          (tx) => tx`
          insert into app.core_custom_fields (subject, key, type, labels)
          values ('core.custom_field', 'meta', 'text', '{"es":"Meta"}')
        `,
        ),
      ).rejects.toMatchObject({ code: "22023" });
    });
  });
});
