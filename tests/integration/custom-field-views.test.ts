// The server logic behind the Settings page of custom fields, the JSON Schema route and the
// CSV stream (DIRECTRICES 2.4, 2.5, 4.1, 11.2): page data per person, previews as localized
// text with field errors under their inputs, apply with token and count, the undo dialog of a
// definition change, the JSON Schema response with its status codes, and a CSV export that
// stops when the client goes away.
import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  customFieldsPageData,
  applyCustomFieldForView,
  previewCustomFieldForView,
} from "@/core/custom-fields/view";
import type { CustomFieldDraft } from "@/core/custom-fields/view-types";
import { closeDb } from "@/core/db";
import { createEngine, type Engine } from "@/core/engine";
import { createMemoryModuleStateStore } from "@/core/modules";
import { csvExportResponse } from "@/core/views/csv-export";
import { createViewContext } from "@/core/views/format";
import { applyUndoForView, previewUndoForView } from "@/core/views/record-actions";
import { modelSchemaResponse } from "@/core/views/schema-response";
import es from "@/messages/es.json";
import { createAllTypesModel, type AllTypesModel } from "@/tests/fixtures/models/all-types";
import {
  asSystem,
  closeFixtureDb,
  createTestUser,
  deleteTestUsers,
  skipDb,
  type TestUser,
} from "@/tests/helpers/db";

function translate(key: string, params?: Record<string, string | number>): string {
  const found = key
    .split(".")
    .reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], es);
  if (typeof found !== "string") return key;
  return found.replace(/\{(\w+)[^}]*\}/g, (_, name: string) =>
    String(params?.[name] ?? `{${name}}`),
  );
}

const context = createViewContext("es", translate);

const draft = (extra: Partial<CustomFieldDraft> = {}): CustomFieldDraft => ({
  type: "choice",
  labels: { es: "Talla" },
  help: {},
  required: false,
  defaultValue: null,
  options: [
    { value: "s", labels: { es: "S" } },
    { value: "m", labels: { es: "M" } },
  ],
  showInList: true,
  searchable: true,
  ...extra,
});

describe.skipIf(skipDb)("custom field views", () => {
  let model: AllTypesModel;
  let engine: Engine;
  let admin: TestUser;
  let manager: TestUser;
  let readonly: TestUser;
  let ids: string[];

  beforeAll(async () => {
    model = await createAllTypesModel(`t_cfv_${randomUUID().replace(/-/g, "").slice(0, 8)}`);
    engine = await createEngine([], {
      extraModels: [model.definition],
      moduleState: createMemoryModuleStateStore(),
    });
    [admin, manager, readonly] = await Promise.all([
      createTestUser("admin"),
      createTestUser("manager"),
      createTestUser("readonly"),
    ]);
    ids = await model.seed(Array.from({ length: 3 }, (_, i) => ({ name: `Fila ${i}` })));
  });

  afterAll(async () => {
    await asSystem((tx) => tx`delete from app.core_custom_fields where subject = ${model.subject}`);
    await model?.drop();
    await deleteTestUsers([admin, manager, readonly].filter(Boolean));
    await closeFixtureDb();
    await closeDb();
  });

  async function createField(key: string, extra: Partial<CustomFieldDraft> = {}) {
    const preview = await previewCustomFieldForView(
      engine,
      admin.actor,
      { action: "create", subject: model.subject, key, draft: draft(extra) },
      context,
    );
    if (preview.status !== "ready") throw new Error(`not ready: ${JSON.stringify(preview)}`);
    const applied = await applyCustomFieldForView(
      engine,
      admin.actor,
      { token: preview.token, count: preview.count, action: "create" },
      context,
    );
    if (applied.status !== "applied") throw new Error(applied.message);
    return { preview, applied };
  }

  it("previews a new field as labelled text and applies it with a localized message", async () => {
    const { preview, applied } = await createField("talla");
    expect(preview.items[0]?.title).toBe("Talla");
    expect(preview.items[0]?.changes).toEqual(
      expect.arrayContaining([
        { field: "Etiqueta", before: "—", after: "Talla" },
        { field: "Tipo", before: "—", after: "Opción única" },
        { field: "Opciones", before: "—", after: "S, M" },
      ]),
    );
    expect(applied.message).toBe(es.customFields.done.create);
  });

  it("returns field errors under their inputs and other refusals as text", async () => {
    const duplicate = await previewCustomFieldForView(
      engine,
      admin.actor,
      { action: "create", subject: model.subject, key: "talla", draft: draft() },
      context,
    );
    expect(duplicate).toMatchObject({
      status: "error",
      fieldErrors: { key: [es.customFields.errors.keyTaken] },
    });
    const noLabel = await previewCustomFieldForView(
      engine,
      admin.actor,
      {
        action: "create",
        subject: model.subject,
        key: "otra",
        draft: draft({ labels: { en: "X" } }),
      },
      context,
    );
    expect(noLabel).toMatchObject({
      status: "error",
      fieldErrors: { "labels.es": [es.customFields.errors.labelRequired] },
    });
    expect(
      await previewCustomFieldForView(
        engine,
        manager.actor,
        { action: "create", subject: model.subject, key: "x", draft: draft() },
        context,
      ),
    ).toEqual({ status: "error", message: es.errors.permissions.forbidden });
    expect(
      await previewCustomFieldForView(
        engine,
        admin.actor,
        { action: "archive", id: randomUUID() },
        context,
      ),
    ).toEqual({ status: "error", message: es.errors.customFields.notFound });
    expect(
      await previewCustomFieldForView(engine, admin.actor, { action: "nope" }, context),
    ).toEqual({
      status: "error",
      message: es.views.errors.generic,
    });
    expect(
      await applyCustomFieldForView(
        engine,
        admin.actor,
        { token: "x".repeat(20), count: 1, action: "create" },
        context,
      ),
    ).toEqual({ status: "error", message: es.errors.changes.confirmationInvalid });
    expect(await applyCustomFieldForView(engine, admin.actor, { token: "short" }, context)).toEqual(
      {
        status: "error",
        message: es.views.errors.generic,
      },
    );
  });

  it("gives the page data per person: managed models, fields, missing languages, delete right", async () => {
    const data = await customFieldsPageData(engine, admin.actor, model.subject, context);
    expect(data).toMatchObject({
      subject: model.subject,
      canDelete: true,
      defaultLanguage: "es",
      archived: [],
    });
    expect(data?.languages.map((language) => language.code)).toEqual(["es", "en"]);
    expect(data?.active).toEqual([
      expect.objectContaining({
        key: "talla",
        label: "Talla",
        typeLabel: "Opción única",
        missingLanguages: ["English"],
      }),
    ]);
    // An unknown requested model falls back to the first one the person manages.
    expect((await customFieldsPageData(engine, admin.actor, "x.y", context))?.subject).toBeTruthy();
    expect(await customFieldsPageData(engine, manager.actor, model.subject, context)).toBeNull();
    expect(await customFieldsPageData(engine, readonly.actor, model.subject, context)).toBeNull();
  });

  it("previews every action, reports nothing to change, and describes a hard delete's values", async () => {
    await createField("color", {
      type: "text",
      options: [],
      labels: { es: "Color", en: "Colour" },
    });
    const fields = await engine.customFields.list(admin.actor, model.subject);
    const color = fields.find((field) => field.key === "color");
    if (!color) throw new Error("no color");
    await engine.records.save(admin.actor, model.subject, {
      id: ids[0] as string,
      values: { color: "rojo" },
    });

    const unchanged = await previewCustomFieldForView(
      engine,
      admin.actor,
      { action: "update", id: color.id, draft: { required: false } },
      context,
    );
    expect(unchanged).toEqual({ status: "nothing", message: es.errors.customFields.noChange });
    const moved = await previewCustomFieldForView(
      engine,
      admin.actor,
      { action: "move", id: color.id, direction: "up" },
      context,
    );
    expect(moved).toMatchObject({ status: "ready", count: 2 });
    const typeLocked = await previewCustomFieldForView(
      engine,
      admin.actor,
      { action: "update", id: color.id, draft: { type: "number" } },
      context,
    );
    expect(typeLocked).toMatchObject({
      status: "error",
      fieldErrors: { type: [es.customFields.errors.typeLocked] },
    });

    const archive = await previewCustomFieldForView(
      engine,
      admin.actor,
      { action: "archive", id: color.id },
      context,
    );
    if (archive.status !== "ready") throw new Error("archive not ready");
    const archived = await applyCustomFieldForView(
      engine,
      admin.actor,
      { token: archive.token, count: archive.count, action: "archive" },
      context,
    );
    expect(archived).toMatchObject({ status: "applied", message: es.customFields.done.archive });

    // The generic undo dialog labels a definition change with the definition's own columns.
    if (archived.status !== "applied") throw new Error("not applied");
    const undo = await previewUndoForView(engine, admin.actor, archived.operationId, context);
    expect(undo).toMatchObject({
      status: "ready",
      count: 1,
      items: [{ title: "Color", changes: [{ field: "Archivado", restored: "—" }] }],
    });

    const remove = await previewCustomFieldForView(
      engine,
      admin.actor,
      { action: "delete", id: color.id },
      context,
    );
    expect(remove).toMatchObject({ status: "ready", count: 2, valueCount: 1 });
    if (remove.status !== "ready") throw new Error("delete not ready");
    expect(remove.items.at(-1)?.changes).toEqual([
      { field: "Valores guardados", before: expect.stringMatching(/^1 /), after: "Se eliminan" },
    ]);
    const restore = await previewCustomFieldForView(
      engine,
      admin.actor,
      { action: "restore", id: color.id },
      context,
    );
    expect(restore).toMatchObject({ status: "ready", count: 1 });
    const page = await customFieldsPageData(engine, admin.actor, model.subject, context);
    expect(page?.archived.map((field) => field.key)).toEqual(["color"]);
  });

  it("names custom fields in the undo dialog's overwrite warning", async () => {
    const first = await engine.records.save(admin.actor, model.subject, {
      id: ids[1] as string,
      values: { talla: "s" },
    });
    await engine.records.save(admin.actor, model.subject, {
      id: ids[1] as string,
      values: { talla: "m" },
    });
    const undo = await previewUndoForView(engine, admin.actor, first.operationId, context);
    expect(undo).toMatchObject({
      status: "ready",
      overwrites: [{ fields: ["Talla"] }],
      // The first save gave the record its first value: undo takes it away again.
      items: [{ changes: [{ field: "Talla", current: "M", restored: "—" }] }],
    });
    if (undo.status !== "ready") throw new Error("not ready");
    expect(
      await applyUndoForView(
        engine,
        admin.actor,
        { token: undo.token, count: undo.count },
        context,
      ),
    ).toMatchObject({
      status: "applied",
    });
  });

  it("serves the JSON Schema with the custom fields, or the right refusal", async () => {
    const ok = await modelSchemaResponse(
      engine,
      admin.actor,
      model.subject,
      new URLSearchParams("mode=create"),
      context,
    );
    expect(ok.status).toBe(200);
    const body = await ok.json();
    expect(body.properties.talla).toMatchObject({
      enum: ["s", "m"],
      title: "Talla",
      "x-custom-field": true,
    });
    expect(body.additionalProperties).toBe(false);
    const read = await (
      await modelSchemaResponse(engine, admin.actor, model.subject, new URLSearchParams(), context)
    ).json();
    expect(read.required).toEqual(["id"]);
    expect(
      (
        await modelSchemaResponse(
          engine,
          admin.actor,
          model.subject,
          new URLSearchParams("mode=x"),
          context,
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await modelSchemaResponse(
          engine,
          readonly.actor,
          model.subject,
          new URLSearchParams(),
          context,
        )
      ).status,
    ).toBe(403);
    expect(
      (await modelSchemaResponse(engine, admin.actor, "no.model", new URLSearchParams(), context))
        .status,
    ).toBe(404);
  });

  it("stops a CSV export when the client cancels the stream", async () => {
    await model.seed(Array.from({ length: 600 }, (_, i) => ({ name: `Lote ${i}` })));
    const response = await csvExportResponse(
      engine,
      admin.actor,
      model.subject,
      new URLSearchParams(),
      context,
    );
    expect(response.status).toBe(200);
    const reader = (response.body as ReadableStream<Uint8Array>).getReader();
    await reader.read();
    await reader.cancel();
    // The export ends quietly: nothing left open, nothing thrown at the caller.
    await new Promise((resolve) => setTimeout(resolve, 200));
    const again = await csvExportResponse(
      engine,
      admin.actor,
      model.subject,
      new URLSearchParams(),
      context,
    );
    expect((await again.text()).split("\r\n").length).toBeGreaterThan(600);
  });

  it("names the limit when another creation fills the model between preview and apply", async () => {
    const small = await createAllTypesModel(`t_cfc_${randomUUID().replace(/-/g, "").slice(0, 8)}`);
    try {
      const limited = await createEngine([], {
        extraModels: [small.definition],
        moduleState: createMemoryModuleStateStore(),
      });
      await asSystem(async (tx) => {
        for (let i = 0; i < 49; i++) {
          await tx`
            insert into app.core_custom_fields (subject, key, type, labels)
            values (${small.subject}, ${`f${i}`}, 'text', '{"es":"F"}')
          `;
        }
      });
      const preview = await previewCustomFieldForView(
        limited,
        admin.actor,
        { action: "create", subject: small.subject, key: "tarde", draft: draft() },
        context,
      );
      if (preview.status !== "ready") throw new Error("no preview");
      // Someone else takes the fiftieth place meanwhile.
      await asSystem(
        (tx) => tx`
          insert into app.core_custom_fields (subject, key, type, labels)
          values (${small.subject}, 'otro', 'text', '{"es":"Otro"}')
        `,
      );
      const applied = await applyCustomFieldForView(
        limited,
        admin.actor,
        { token: preview.token, count: preview.count, action: "create" },
        context,
      );
      expect(applied).toEqual({
        status: "error",
        message: es.errors.customFields.tooManyFields.replace("{max}", "50"),
      });
    } finally {
      await asSystem(
        (tx) => tx`delete from app.core_custom_fields where subject = ${small.subject}`,
      );
      await small.drop();
    }
  });
});
