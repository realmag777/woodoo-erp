// Company settings (stage 2.6a; DIRECTRICES 1.9, 2.3, 2.6, 3.6, 4.3, 9.1, 9.2, 14.1): the single
// row's RLS for every role, keys and guests; the database checks of tax rates and invoice series;
// invoice counters that never go back; the saves of the Settings pages through the record
// service with undo; a partial form with a wrong NIF; the system default language for guests.
// Restores the row at the end (other test files read it); noted in the shared-state journal first
// (tests/helpers/shared-state.ts), so a run killed meanwhile is put right by the next run.
//
// It runs in the "exclusive" project (vitest.config.mts), after every other test file and alone:
// it changes the company's default language, which every new profile (app.default_language())
// and every guest reads, so no other test may run while it is changed.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { closeDb, withActor, withAnonymous, type Actor } from "@/core/db";
import { createEngine, type Engine } from "@/core/engine";
import { createMemoryModuleStateStore } from "@/core/modules";
import { PermissionError } from "@/core/permissions";
import { RecordError } from "@/core/records";
import { readDefaultLanguage } from "@/core/settings/language";
import { SETTINGS_SUBJECT } from "@/core/settings/model";
import { seriesCountersOf } from "@/core/settings/rules";
import {
  canChangeSettings,
  readSettings,
  saveInvoiceSeries,
  saveTaxRates,
  SERIES_RELOADED_KEY,
} from "@/core/settings/service";
import { saveInvoiceSeriesForView, saveTaxRatesForView } from "@/core/settings/view";
import { createViewContext } from "@/core/views/format";
import { buildFormData } from "@/core/views/record/form-data";
import {
  applyUndoForView,
  previewUndoForView,
  saveRecordFromForm,
} from "@/core/views/record-actions";
import es from "@/messages/es.json";
import {
  asSystem,
  closeFixtureDb,
  createTestUser,
  deleteTestUsers,
  insertKey,
  skipDb,
  type TestUser,
} from "@/tests/helpers/db";
import { noteSharedChange, settingsColumns } from "@/tests/helpers/shared-state";

vi.mock("next-intl/server", () => ({
  getLocale: async () => "es",
  getTranslations: async () => (key: string) => key,
}));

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

async function profileLocale(userId: string): Promise<string | undefined> {
  const [row] = await asSystem(
    (tx) =>
      tx<{ locale: string }[]>`select locale from app.core_profiles where user_id = ${userId}`,
  );
  return row?.locale;
}

const rates = [
  { id: "iva21", label: { es: "IVA general", en: "Standard VAT" }, rate_bp: 2100, default: true },
  { id: "iva10", label: { es: "IVA reducido", en: "Reduced VAT" }, rate_bp: 1000, default: false },
];
const seriesF = {
  code: "F",
  prefix: "F{YYYY}-",
  padding: 4,
  rectifying: false,
  active: true,
  next_number: {},
};

class Rollback extends Error {}
async function tryAs(
  actor: Actor,
  fn: (tx: Parameters<Parameters<typeof withActor>[1]>[0]) => Promise<unknown>,
) {
  try {
    await withActor(actor, async (tx) => {
      await fn(tx);
      throw new Rollback();
    });
    return null;
  } catch (error) {
    return error instanceof Rollback ? null : (error as { code?: string; message?: string });
  }
}

describe.skipIf(skipDb)("company settings", () => {
  let engine: Engine;
  let admin: TestUser;
  let manager: TestUser;
  let sales: TestUser;
  let readonly: TestUser;
  let snapshot: Record<string, unknown>;
  let id: string;
  let forgetSnapshot: () => void = () => undefined;

  beforeAll(async () => {
    engine = await createEngine([], { moduleState: createMemoryModuleStateStore() });
    admin = await createTestUser("admin");
    manager = await createTestUser("manager");
    sales = await createTestUser("sales");
    readonly = await createTestUser("readonly");
    const [row] = await asSystem(
      (tx) => tx`select id::text, to_jsonb(s) as row from app.core_settings s where singleton`,
    );
    id = (row as { id: string }).id;
    snapshot = (row as { row: Record<string, unknown> }).row;
    forgetSnapshot = noteSharedChange({
      kind: "settings",
      before: Object.fromEntries(settingsColumns.map((column) => [column, snapshot[column]])),
    });
  });

  afterAll(async () => {
    await asSystem(
      (tx) => tx`
        update app.core_settings set
          legal_name = ${snapshot.legal_name as string | null},
          tax_id = ${snapshot.tax_id as string | null},
          city = ${snapshot.city as string | null},
          default_language = ${snapshot.default_language as string},
          currency = ${snapshot.currency as string},
          tax_rates = ${tx.json(snapshot.tax_rates as never)},
          invoice_series = ${tx.json(snapshot.invoice_series as never)}
        where id = ${id}
      `,
    );
    forgetSnapshot();
    await deleteTestUsers([admin, manager, sales, readonly]);
    await closeFixtureDb();
    await closeDb();
  });

  describe("row level security", () => {
    it("lets every signed-in role read the single row", async () => {
      for (const user of [admin, manager, sales, readonly]) {
        const settings = await readSettings(user.actor);
        expect(settings.id).toBe(id);
        expect(settings.taxRates.length).toBeGreaterThan(0);
      }
    });

    it("lets only the settings capability write, in the service and in the database", async () => {
      expect(await canChangeSettings(admin.actor)).toBe(true);
      for (const user of [manager, sales, readonly]) {
        expect(await canChangeSettings(user.actor)).toBe(false);
        await expect(saveTaxRates(engine, user.actor, rates)).rejects.toBeInstanceOf(
          PermissionError,
        );
        // Straight SQL: the row is not even updatable for them (no error, no row).
        let updated = -1;
        await tryAs(user.actor, async (tx) => {
          updated = (await tx`update app.core_settings set city = 'X' returning 1`).length;
        });
        expect(updated).toBe(0);
        const insert = await tryAs(
          user.actor,
          (tx) =>
            tx`insert into app.core_settings (company_name, tax_rates, invoice_series)
            values ('X', ${tx.json(rates)}, ${tx.json([seriesF])})`,
        );
        expect(insert?.message).toMatch(/row-level security/);
      }
      // No one deletes it, the admin included.
      const removed = await tryAs(admin.actor, (tx) => tx`delete from app.core_settings`);
      expect(removed?.message).toMatch(/permission denied/);
      // A second row is impossible.
      const second = await tryAs(
        admin.actor,
        (tx) =>
          tx`insert into app.core_settings (company_name, tax_rates, invoice_series)
          values ('X', ${tx.json(rates)}, ${tx.json([seriesF])})`,
      );
      expect(second?.code).toBe("23505");
    });

    it("never lets an access key write it, whatever the key map says", async () => {
      const keyId = await insertKey(admin, "mcp", {
        models: { [SETTINGS_SUBJECT]: "write" },
        capabilities: { settings: true },
      });
      const agent: Actor = { kind: "agent", userId: admin.userId, keyId, keyName: "prueba" };
      expect(await canChangeSettings(agent)).toBe(false);
      let updated = -1;
      await tryAs(agent, async (tx) => {
        updated = (await tx`update app.core_settings set city = 'X' returning 1`).length;
      });
      expect(updated).toBe(0);
      // Reading stays open (documents of an agent need the company data).
      expect((await readSettings(agent)).id).toBe(id);
    });

    it("gives guests no table, only the default language", async () => {
      await expect(withAnonymous((tx) => tx`select 1 from app.core_settings`)).rejects.toThrow(
        /permission denied/,
      );
      expect(await readDefaultLanguage()).toBe(snapshot.default_language);
    });
  });

  describe("database checks", () => {
    it.each([
      ["no default rate", [{ ...rates[0], default: false }]],
      ["two defaults", [rates[0], { ...rates[1], default: true }]],
      ["duplicate ids", [rates[0], { ...rates[1], id: "iva21" }]],
      ["a rate over 100 %", [{ ...rates[0], rate_bp: 10_001 }]],
      ["a fractional basis point", [{ ...rates[0], rate_bp: 21.5 }]],
      ["an empty label", [{ ...rates[0], label: {} }]],
      ["an unknown property", [{ ...rates[0], extra: 1 }]],
      ["an empty list", []],
      ["not a list", { iva: 21 }],
    ])("refuses tax rates with %s", async (_, value) => {
      const error = await tryAs(
        { kind: "human", userId: admin.userId },
        (tx) => tx`update app.core_settings set tax_rates = ${tx.json(value as never)}`,
      );
      expect(error?.code).toBe("23514");
    });

    it.each([
      ["duplicate codes", [seriesF, seriesF]],
      ["a lower-case code", [{ ...seriesF, code: "f" }]],
      ["markup in the prefix", [{ ...seriesF, prefix: "<b>" }]],
      ["padding 9", [{ ...seriesF, padding: 9 }]],
      ["no active ordinary series", [{ ...seriesF, active: false }]],
      ["a bad counter", [{ ...seriesF, next_number: { "2026": 0 } }]],
      ["a missing property", [{ code: "F", prefix: "", padding: 4, active: true }]],
    ])("refuses invoice series with %s", async (_, value) => {
      const error = await tryAs(
        { kind: "human", userId: admin.userId },
        (tx) => tx`update app.core_settings set invoice_series = ${tx.json(value as never)}`,
      );
      expect(error?.code).toBe("23514");
    });
  });

  describe("saves through the record service", () => {
    it("saves tax rates as one operation and undoes them, describing them in the preview", async () => {
      const before = await readSettings(admin.actor);
      const changed = [
        ...rates,
        { id: "iva5", label: { es: "Especial" }, rate_bp: 500, default: false },
      ];
      const result = await saveTaxRates(engine, admin.actor, changed);
      expect(result.operationId).toBeTruthy();
      expect((await readSettings(sales.actor)).taxRates).toHaveLength(3);
      const [operation] = await asSystem(
        (tx) =>
          tx`select kind, subject, actor_type from app.core_operations where id = ${result.operationId}`,
      );
      expect(operation).toEqual({ kind: "save", subject: SETTINGS_SUBJECT, actor_type: "human" });

      const preview = await previewUndoForView(engine, admin.actor, result.operationId, context);
      expect(preview.status).toBe("ready");
      const change = preview.items?.[0]?.changes[0];
      expect(change?.field).toBe(es.models.core_settings.data.tax_rates);
      expect(change?.current).toContain("Especial 5");
      expect(change?.restored).not.toContain("Especial");
      const applied = await applyUndoForView(
        engine,
        admin.actor,
        { token: preview.token, count: preview.count },
        context,
      );
      expect(applied.status).toBe("applied");
      expect((await readSettings(admin.actor)).taxRates).toEqual(before.taxRates);
    });

    it("explains refused tax rates per value, localized", async () => {
      const state = await saveTaxRatesForView(
        engine,
        admin.actor,
        [
          { ...rates[0], rate_bp: 20_000 },
          { ...rates[1], default: true },
        ],
        context,
      );
      expect(state.status).toBe("error");
      expect(state.issues?.["tax_rates.0.rate_bp"]).toEqual([es.settings.errors.rateOutOfRange]);
      expect(state.issues?.tax_rates).toEqual([es.settings.errors.oneDefaultRate]);
      const denied = await saveTaxRatesForView(engine, sales.actor, rates, context);
      expect(denied).toEqual({ status: "error", message: es.errors.permissions.forbidden });
    });

    it("saves invoice series keeping their counters, and keeps numbered series", async () => {
      const original = (await readSettings(admin.actor)).invoiceSeries;
      // Invoicing (stage 6) numbered two invoices of F this year.
      await asSystem(
        (tx) =>
          tx`update app.core_settings set invoice_series = ${tx.json([
            { ...seriesF, next_number: { "2026": 3 } },
            { ...seriesF, code: "R", prefix: "R{YYYY}-", rectifying: true },
          ] as never)} where id = ${id}`,
      );
      // The page sends no counters (or forged ones): F keeps its own.
      const saved = await saveInvoiceSeries(engine, admin.actor, [
        { ...seriesF, prefix: "FA{YY}/", next_number: { "2026": 1 } },
        { ...seriesF, code: "R", prefix: "R{YYYY}-", rectifying: true },
        { ...seriesF, code: "FS", prefix: "FS{YYYY}-", active: false },
      ]);
      expect(saved.operationId).toBeTruthy();
      const now = (await readSettings(admin.actor)).invoiceSeries;
      expect(now.find((s) => s.code === "F")).toMatchObject({
        prefix: "FA{YY}/",
        next_number: { "2026": 3 },
      });
      expect(now.find((s) => s.code === "FS")?.next_number).toEqual({});

      // Removing F, which has numbered invoices, is refused by the service…
      await expect(
        saveInvoiceSeries(engine, admin.actor, [{ ...seriesF, code: "G", prefix: "G-" }]),
      ).rejects.toMatchObject({
        code: "invalid",
        issues: [{ field: "invoice_series", messageKey: "settings.errors.seriesNumbered" }],
      });
      // …and by the database, with the counters going back as well.
      const removed = await tryAs(
        { kind: "human", userId: admin.userId },
        (tx) =>
          tx`update app.core_settings set invoice_series = ${tx.json([{ ...seriesF, code: "G" }] as never)}`,
      );
      expect(removed).toMatchObject({ code: "23514" });
      const back = await tryAs(
        { kind: "human", userId: admin.userId },
        (tx) =>
          tx`update app.core_settings set invoice_series = ${tx.json([{ ...seriesF, next_number: { "2026": 2 } }] as never)}`,
      );
      expect(back).toMatchObject({ code: "23514" });

      // An undo after more invoices were numbered would move the counter back: refused, named.
      await asSystem(
        (tx) =>
          tx`update app.core_settings set invoice_series = jsonb_set(invoice_series, '{0,next_number,2026}', '5') where id = ${id}`,
      );
      const preview = await engine.changes.previewUndo(admin.actor, saved.operationId as string);
      const applied = await engine.changes.apply(
        admin.actor,
        preview.token as string,
        preview.count,
      );
      // The database guard refuses it, and names why (records/db-errors.ts).
      expect(applied.status).toBe("failed");
      expect(applied.failed[0]?.reason).toBe("settings.errors.seriesCounters");
      expect(
        (await readSettings(admin.actor)).invoiceSeries.find((s) => s.code === "F")?.next_number,
      ).toEqual({ "2026": 5 });

      const state = await saveInvoiceSeriesForView(
        engine,
        admin.actor,
        [{ ...seriesF, code: "f1!" }],
        context,
      );
      expect(state.issues?.["invoice_series.0.code"]).toEqual([es.settings.errors.codeInvalid]);

      await asSystem(
        (tx) =>
          tx`update app.core_settings set invoice_series = ${tx.json(original as never)} where id = ${id}`,
      );
    });

    it("refuses any counter change through the generic record path (only invoicing moves them)", async () => {
      const original = (await readSettings(admin.actor)).invoiceSeries;
      await asSystem(
        (tx) =>
          tx`update app.core_settings set invoice_series = ${tx.json([{ ...seriesF, next_number: { "2026": 4 } }] as never)} where id = ${id}`,
      );
      const save = (series: unknown[]) =>
        engine.records.save(admin.actor, SETTINGS_SUBJECT, {
          id,
          values: { invoice_series: series },
        });
      try {
        // Raised (a gap in the numbering), lowered, or dropped: refused by the model.
        for (const counters of [{ "2026": 9 }, { "2026": 2 }, {}, { "2026": 4, "2027": 1 }]) {
          await expect(save([{ ...seriesF, next_number: counters }])).rejects.toMatchObject({
            code: "invalid",
            issues: [
              {
                field: "invoice_series.0.next_number",
                messageKey: "settings.errors.countersFixed",
              },
            ],
          });
        }
        // A new series cannot start with counters either.
        await expect(
          save([
            { ...seriesF, next_number: { "2026": 4 } },
            { ...seriesF, code: "G", prefix: "G-", next_number: { "2026": 1 } },
          ]),
        ).rejects.toMatchObject({
          issues: [{ field: "invoice_series.1.next_number" }],
        });
        // A numbered series stays.
        await expect(save([{ ...seriesF, code: "G" }])).rejects.toMatchObject({
          issues: [
            {
              field: "invoice_series",
              messageKey: "settings.errors.seriesNumbered",
              params: { code: "F" },
            },
          ],
        });
        // The same counters: other changes go through.
        const kept = await save([{ ...seriesF, prefix: "F/", next_number: { "2026": 4 } }]);
        expect(kept.changed).toBe(true);
        expect((await readSettings(admin.actor)).invoiceSeries[0]?.next_number).toEqual({
          "2026": 4,
        });
      } finally {
        await asSystem(
          (tx) =>
            tx`update app.core_settings set invoice_series = ${tx.json(original as never)} where id = ${id}`,
        );
      }
    });

    it("reloads the series when invoicing numbered one while the page was open (2.6a review)", async () => {
      const original = (await readSettings(admin.actor)).invoiceSeries;
      const series = [
        { ...seriesF },
        { ...seriesF, code: "R", prefix: "R{YYYY}-", rectifying: true },
      ];
      await asSystem(
        (tx) =>
          tx`update app.core_settings set invoice_series = ${tx.json(series as never)} where id = ${id}`,
      );
      // The page loaded the series without counters…
      const loaded = seriesCountersOf((await readSettings(admin.actor)).invoiceSeries);
      // …then invoicing numbered an F invoice.
      await asSystem(
        (tx) =>
          tx`update app.core_settings set invoice_series = jsonb_set(invoice_series, '{0,next_number}', '{"2026": 2}') where id = ${id}`,
      );
      try {
        const edited = [{ ...seriesF, prefix: "FX-" }, series[1]];
        await expect(saveInvoiceSeries(engine, admin.actor, edited, loaded)).rejects.toMatchObject({
          issues: [{ field: "invoice_series", messageKey: SERIES_RELOADED_KEY }],
        });
        expect(
          await saveInvoiceSeriesForView(engine, admin.actor, edited, context, loaded),
        ).toEqual({ status: "error", message: es.settings.errors.seriesReloaded, reload: true });
        // A forged snapshot is a stale one.
        await expect(
          saveInvoiceSeries(engine, admin.actor, edited, { F: "x" }),
        ).rejects.toMatchObject({ issues: [{ messageKey: SERIES_RELOADED_KEY }] });

        // With the reloaded counters the same save goes through; F keeps its counter.
        const fresh = seriesCountersOf((await readSettings(admin.actor)).invoiceSeries);
        const saved = await saveInvoiceSeriesForView(engine, admin.actor, edited, context, fresh);
        expect(saved.status).toBe("saved");
        expect((await readSettings(admin.actor)).invoiceSeries[0]).toMatchObject({
          prefix: "FX-",
          next_number: { "2026": 2 },
        });

        // A counter that moves between the page's check and the write is the same stale view.
        const racing = {
          ...engine,
          records: {
            ...engine.records,
            save: async () => {
              throw new RecordError(
                "invalid",
                { subject: SETTINGS_SUBJECT },
                {
                  issues: [
                    {
                      field: "invoice_series.0.next_number",
                      messageKey: "settings.errors.countersFixed",
                    },
                  ],
                },
              );
            },
          },
        } as Engine;
        const now = seriesCountersOf((await readSettings(admin.actor)).invoiceSeries);
        await expect(saveInvoiceSeries(racing, admin.actor, edited, now)).rejects.toMatchObject({
          issues: [{ messageKey: SERIES_RELOADED_KEY }],
        });
      } finally {
        await asSystem(
          (tx) =>
            tx`update app.core_settings set invoice_series = ${tx.json(original as never)} where id = ${id}`,
        );
      }
    });

    it("saves only the fields of a partial form, with a localized NIF error, and undoes it", async () => {
      const form = (values: Record<string, string>) => {
        const data = new FormData();
        data.set("__subject", SETTINGS_SUBJECT);
        data.set("__id", id);
        data.set("__fields", Object.keys(values).join(","));
        for (const [key, value] of Object.entries(values)) data.set(key, value);
        return data;
      };
      const wrong = await saveRecordFromForm(
        engine,
        admin.actor,
        form({ tax_id: "B46000007" }),
        context,
      );
      expect(wrong).toMatchObject({
        status: "error",
        fieldErrors: { tax_id: [es.validation.invalidTaxId] },
      });

      // Only the default language is sent: company name and the rest stay untouched.
      const language = await saveRecordFromForm(
        engine,
        admin.actor,
        form({ default_language: "en" }),
        context,
      );
      expect(language.status).toBe("saved");
      expect(await readDefaultLanguage()).toBe("en");
      // A profile created without a language now takes English (the column default follows the
      // company default; tests/integration/users-admin.test.ts checks the expression).
      const newcomer = await createTestUser("readonly", { locale: null });
      try {
        expect(await profileLocale(newcomer.userId)).toBe("en");
      } finally {
        await deleteTestUsers([newcomer]);
      }
      const settings = await readSettings(admin.actor);
      expect(settings.companyName).toBe(snapshot.company_name);

      const saved = await saveRecordFromForm(
        engine,
        admin.actor,
        form({ tax_id: "b-46.000.006", city: "Gandia" }),
        context,
      );
      expect(saved.status).toBe("saved");
      const [row] = await asSystem(
        (tx) => tx`select tax_id, city from app.core_settings where id = ${id}`,
      );
      expect(row).toEqual({ tax_id: "B46000006", city: "Gandia" });

      const preview = await previewUndoForView(engine, admin.actor, language.operationId, context);
      await applyUndoForView(
        engine,
        admin.actor,
        { token: preview.token, count: preview.count },
        context,
      );
      expect(await readDefaultLanguage()).toBe(snapshot.default_language);
      const later = await createTestUser("readonly", { locale: null });
      try {
        expect(await profileLocale(later.userId)).toBe(snapshot.default_language);
      } finally {
        await deleteTestUsers([later]);
      }

      // A sales user's form save is refused.
      const denied = await saveRecordFromForm(engine, sales.actor, form({ city: "X" }), context);
      expect(denied).toMatchObject({ status: "error", formError: es.errors.permissions.forbidden });
    });

    it("builds a partial form of chosen sections for the Settings pages", async () => {
      const schema = await engine.resolver.getModelSchema(SETTINGS_SUBJECT, admin.actor);
      const found = await engine.data.get(admin.actor, SETTINGS_SUBJECT, id);
      if (!found) throw new Error("no settings record");
      const form = buildFormData(schema, found.record, context, {
        sections: ["models.core_settings.sections.languages"],
        relationTitles: found.relationTitles,
      });
      expect(form.keys).toEqual(["default_language"]);
      expect(form.sections).toEqual([
        { title: es.models.core_settings.sections.languages, rows: [["default_language"]] },
      ]);
      expect(form.fields.default_language).toMatchObject({
        label: es.models.core_settings.fields.default_language,
        options: [
          { value: "es", label: "español" },
          { value: "en", label: "English" },
        ],
      });
      expect(form.displays.country).toBe("España (ES)");
      // Every section by default; currency options named in the language of the page.
      const all = buildFormData(schema, found.record, context);
      expect(all.keys).toContain("tax_id");
      expect(all.fields.currency).toMatchObject({
        options: expect.arrayContaining([{ value: "EUR", label: "euro (EUR)" }]),
      });
    });

    it("refuses a malformed logo path and any data column value that fails its rules", async () => {
      await expect(
        engine.records.save(admin.actor, SETTINGS_SUBJECT, {
          id,
          values: { logo_path: "../x.png" },
        }),
      ).rejects.toBeInstanceOf(RecordError);
      await expect(
        engine.records.save(admin.actor, SETTINGS_SUBJECT, { id, values: { tax_rates: [] } }),
      ).rejects.toMatchObject({ code: "invalid" });
    });
  });
});
