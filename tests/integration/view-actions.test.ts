// The server logic behind the generic form, the undo dialog and the CSV route (DIRECTRICES 1.9,
// 2.5, 3.6, 4.1): form data typed by field types, localized field and form errors (never SQL),
// undo preview with labelled, formatted changes and overwrite warnings, apply with token and
// count, and CSV responses with the right status before any data is sent.
import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { ChangeError } from "@/core/changes";
import { closeDb } from "@/core/db";
import { DataError } from "@/core/data/errors";
import { createEngine, type Engine } from "@/core/engine";
import { CoreError } from "@/core/errors";
import { createMemoryModuleStateStore } from "@/core/modules";
import { PermissionError } from "@/core/permissions";
import { RecordError } from "@/core/records";
import { csvExportResponse } from "@/core/views/csv-export";
import { createViewContext, labelText, toClientField, viewContext } from "@/core/views/format";
import {
  applyUndoForView,
  errorText,
  formFields,
  previewUndoForView,
  saveRecordFromForm,
} from "@/core/views/record-actions";
import { initialSaveState } from "@/core/views/save-state";
import es from "@/messages/es.json";
import { createAllTypesModel, type AllTypesModel } from "@/tests/fixtures/models/all-types";
import {
  closeFixtureDb,
  createTestUser,
  deleteTestUsers,
  skipDb,
  type TestUser,
} from "@/tests/helpers/db";

vi.mock("next-intl/server", () => ({
  getLocale: async () => "es",
  getTranslations: async () => (key: string) => `t:${key}`,
}));

/** A translator over the real Spanish messages (ICU placeholders filled naively). */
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

function form(subject: string, id: string, values: Record<string, string | string[]>): FormData {
  const data = new FormData();
  data.set("__subject", subject);
  data.set("__id", id);
  for (const [key, value] of Object.entries(values)) {
    for (const item of Array.isArray(value) ? value : [value]) data.append(key, item);
  }
  return data;
}

describe("view context", () => {
  it("labels from i18n keys or per-language text with fallback", () => {
    expect(labelText("views.yes", "es", translate)).toBe("Sí");
    expect(labelText({ es: "Talla", en: "Size" }, "en", translate)).toBe("Size");
    expect(labelText({ es: "Talla" }, "en", translate)).toBe("Talla");
    expect(labelText({ fr: "Taille" }, "en", translate)).toBe("Taille");
    expect(labelText({}, "en", translate)).toBe("");
    expect(context.yes).toBe("Sí");
  });

  it("builds the request context from next-intl", async () => {
    const live = await viewContext();
    expect(live.locale).toBe("es");
    expect(live.t("views.no")).toBe("t:views.no");
  });

  it("gives the browser plain fields without server-only parts", () => {
    const field = toClientField(
      {
        type: "choice",
        key: "role",
        label: "models.core_user.fields.role",
        options: [{ value: "admin", label: "models.core_user.roles.admin" }],
        storage: { kind: "column", column: "role" },
        custom: false,
        writable: true,
      },
      context,
    );
    expect(field).toMatchObject({
      label: "Rol",
      required: false,
      options: [{ value: "admin", label: "Administración" }],
    });
    expect(field).not.toHaveProperty("storage");
  });

  it("turns core errors into localized text, never internals", () => {
    expect(errorText(new PermissionError("forbidden"), context)).toBe(
      es.errors.permissions.forbidden,
    );
    expect(errorText(new RecordError("not_found"), context)).toBe(es.errors.records.notFound);
    expect(errorText(new DataError("invalid_query"), context)).toBe(es.errors.data.invalidQuery);
    expect(
      errorText(new ChangeError("undo_refused", { reason: "changes.undo.notSupported" }), context),
    ).toBe(es.changes.undo.notSupported);
    expect(errorText(new CoreError("x", "errors.x"), context)).toBe(es.views.errors.generic);
    expect(errorText(new Error("select * from secrets"), context)).toBe(es.views.errors.generic);
    expect(initialSaveState.status).toBe("idle");
  });
});

describe.skipIf(skipDb)("form, undo and CSV actions", () => {
  let model: AllTypesModel;
  let engine: Engine;
  let manager: TestUser;
  let readonly: TestUser;
  let id: string;

  beforeAll(async () => {
    model = await createAllTypesModel(`t_va_${randomUUID().replace(/-/g, "").slice(0, 10)}`);
    engine = await createEngine([], {
      extraModels: [model.definition],
      moduleState: createMemoryModuleStateStore(),
    });
    [manager, readonly] = await Promise.all([
      createTestUser("manager"),
      createTestUser("readonly"),
    ]);
    id = (
      await model.seed([{ name: "Primera", price: 1000, stage: "draft", colors: ["red"] }])
    )[0] as string;
  });

  afterAll(async () => {
    await model?.drop();
    await deleteTestUsers([manager, readonly].filter(Boolean));
    await closeFixtureDb();
    await closeDb();
  });

  it("lists the writable form fields in form order", async () => {
    const schema = await engine.resolver.getModelSchema(model.subject, manager.actor);
    expect(formFields(schema).map((f) => f.key)).toEqual([
      "name",
      "email",
      "phone",
      "qty",
      "price",
      "discount",
      "due",
      "seen_at",
      "active",
      "stage",
      "colors",
      "owner",
      "labels",
      "notes",
    ]);
  });

  it("saves typed form values in one operation, then reports no change", async () => {
    const values = {
      name: "Primera editada",
      price: "12,50",
      qty: "1,5",
      active: "on",
      colors: ["red", "blue"],
      labels: "uno, dos",
      seen_at: "2026-11-24T10:30",
      stage: "sent",
    };
    const saved = await saveRecordFromForm(
      engine,
      manager.actor,
      form(model.subject, id as string, values),
      context,
    );
    expect(saved).toMatchObject({ status: "saved", operationId: expect.any(String) });
    const record = await engine.data.get(manager.actor, model.subject, id as string);
    expect(record?.record.values).toMatchObject({
      name: "Primera editada",
      price: 1250,
      qty: 1.5,
      active: true,
      colors: ["red", "blue"],
      labels: ["uno", "dos"],
      stage: "sent",
      seen_at: expect.stringMatching(/^2026-11-24T09:30:00/),
    });
    const again = await saveRecordFromForm(
      engine,
      manager.actor,
      form(model.subject, id as string, values),
      context,
    );
    expect(again.status).toBe("unchanged");
  });

  it("returns localized field errors for unreadable and invalid values", async () => {
    const unreadable = await saveRecordFromForm(
      engine,
      manager.actor,
      form(model.subject, id as string, { name: "Ok", qty: "mucho", seen_at: "ayer" }),
      context,
    );
    expect(unreadable).toMatchObject({
      status: "error",
      fieldErrors: { qty: [es.validation.invalidNumber], seen_at: [es.validation.invalidDateTime] },
    });
    const invalid = await saveRecordFromForm(
      engine,
      manager.actor,
      form(model.subject, id as string, { name: "", price: "-1", email: "nope" }),
      context,
    );
    expect(invalid).toMatchObject({
      status: "error",
      formError: es.errors.records.invalid,
      fieldErrors: {
        name: [es.validation.required],
        price: [es.validation.tooSmall.replace("{min}", "0")],
        email: [es.validation.invalidEmail],
      },
    });
  });

  it("refuses without write, a bad target, and an unknown model — with text, not internals", async () => {
    const denied = await saveRecordFromForm(
      engine,
      readonly.actor,
      form(model.subject, id as string, { name: "X" }),
      context,
    );
    expect(denied).toEqual({ status: "error", formError: es.errors.permissions.forbidden });
    const bad = await saveRecordFromForm(
      engine,
      manager.actor,
      form(model.subject, "1 or 1=1", {}),
      context,
    );
    expect(bad).toEqual({ status: "error", formError: es.views.errors.generic });
    const unknown = await saveRecordFromForm(
      engine,
      manager.actor,
      form("x.y", randomUUID(), {}),
      context,
    );
    expect(unknown.status).toBe("error");
    expect(unknown.formError).not.toMatch(/select|insert|stack/i);
  });

  it("previews an undo with labels and formatted values, warns about later changes, applies it", async () => {
    const first = await engine.records.save(manager.actor, model.subject, {
      id: id as string,
      values: { price: 2000 },
    });
    // A later change of the same field: the undo will overwrite it (3.6).
    await engine.records.save(manager.actor, model.subject, {
      id: id as string,
      values: { price: 3000 },
    });
    const preview = await previewUndoForView(engine, manager.actor, first.operationId, context);
    expect(preview.status).toBe("ready");
    expect(preview.items?.[0]).toEqual({
      title: "Primera editada",
      changes: [
        {
          field: "test.fixture.price",
          current: expect.stringMatching(/^30,00\s€$/),
          restored: expect.stringMatching(/^12,50\s€$/),
        },
      ],
    });
    expect(preview.overwrites).toEqual([
      { title: "Primera editada", fields: ["test.fixture.price"] },
    ]);

    expect(
      await applyUndoForView(engine, manager.actor, { token: "x", count: 1 }, context),
    ).toEqual({
      status: "error",
      message: es.views.errors.generic,
    });
    expect(
      (await applyUndoForView(engine, manager.actor, { token: preview.token, count: 2 }, context))
        .status,
    ).toBe("error");
    const fresh = await previewUndoForView(engine, manager.actor, first.operationId, context);
    const applied = await applyUndoForView(
      engine,
      manager.actor,
      { token: fresh.token, count: fresh.count },
      context,
    );
    expect(applied.status).toBe("applied");
    const after = await engine.data.get(manager.actor, model.subject, id as string);
    expect(after?.record.values.price).toBe(1250);

    expect(
      (await previewUndoForView(engine, manager.actor, first.operationId, context)).status,
    ).toBe("refused");
    expect(await previewUndoForView(engine, manager.actor, "nope", context)).toEqual({
      status: "refused",
      message: es.views.errors.generic,
    });
  });

  it("says there is nothing left when the values are already back", async () => {
    const saved = await engine.records.save(manager.actor, model.subject, {
      id: id as string,
      values: { phone: "+34 600 111 222" },
    });
    await engine.records.save(manager.actor, model.subject, {
      id: id as string,
      values: { phone: null },
    });
    const preview = await previewUndoForView(engine, manager.actor, saved.operationId, context);
    expect(preview).toEqual({ status: "nothing", message: es.changes.undo.nothingLeft });
  });

  it("answers CSV requests with a status before any data", async () => {
    const ok = await csvExportResponse(
      engine,
      manager.actor,
      model.subject,
      new URLSearchParams("sort=name&dir=asc"),
      context,
    );
    expect(ok.status).toBe(200);
    expect(ok.headers.get("content-disposition")).toMatch(
      // Named in the person's language (the model's plural label), never by user input.
      /^attachment; filename="[a-z0-9-]+-\d{4}-\d{2}-\d{2}\.csv"$/,
    );
    expect(await ok.text()).toContain("Primera editada");

    const forbidden = await csvExportResponse(
      engine,
      readonly.actor,
      model.subject,
      new URLSearchParams(),
      context,
    );
    expect(forbidden.status).toBe(403);
    expect(await forbidden.text()).not.toContain("Primera");
    const invalid = await csvExportResponse(
      engine,
      manager.actor,
      model.subject,
      new URLSearchParams("sort=secret"),
      context,
    );
    expect(invalid.status).toBe(400);
    const unknown = await csvExportResponse(
      engine,
      manager.actor,
      "x.y",
      new URLSearchParams(),
      context,
    );
    expect(unknown.status).toBe(404);
  });
});
