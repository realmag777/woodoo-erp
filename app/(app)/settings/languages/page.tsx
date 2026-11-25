// Languages (DIRECTRICES 4.3, docs/design.md 11.8): the enabled languages — those with
// translation files — and the system default used for first visits (guests without a choice).
// Each person keeps their own language in their profile. Needs the `settings` capability.
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { requireUser } from "@/core/auth/session";
import { locales } from "@/core/i18n/config";
import { SectionDenied, SectionHeader } from "@/core/settings/components/section-header";
import { SETTINGS_SUBJECT } from "@/core/settings/model";
import { canChangeSettings, readSettings } from "@/core/settings/service";
import { viewContext } from "@/core/views/format";
import { buildFormData } from "@/core/views/record/form-data";
import { FormView } from "@/core/views/record/form-view";

import { getEngine } from "@/app/_server/engine";
import { applyUndoAction, previewUndoAction, saveRecordAction } from "@/app/_server/record-actions";

export const instant = false;

function ownName(locale: string): string {
  return new Intl.DisplayNames([locale], { type: "language" }).of(locale) ?? locale;
}

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("settings.sections.languages.title") };
}

export default async function LanguagesPage() {
  const [{ actor }, engine, context] = await Promise.all([
    requireUser(),
    getEngine(),
    viewContext(),
  ]);
  const { t } = context;
  const title = t("settings.sections.languages.title");
  if (!(await canChangeSettings(actor))) {
    return (
      <SectionDenied
        title={title}
        deniedTitle={t("views.denied.title")}
        deniedText={t("views.denied.text")}
      />
    );
  }
  const settings = await readSettings(actor);
  const [schema, found] = await Promise.all([
    engine.resolver.getModelSchema(SETTINGS_SUBJECT, actor),
    engine.data.get(actor, SETTINGS_SUBJECT, settings.id),
  ]);
  const form = buildFormData(schema, found?.record ?? { values: {} }, context, {
    sections: ["models.core_settings.sections.languages"],
  });

  return (
    <section className="flex max-w-[720px] flex-col gap-6">
      <SectionHeader title={title} description={t("settings.languages.description")} />
      <section aria-labelledby="enabled-languages" className="flex flex-col gap-2">
        <h2 id="enabled-languages" className="text-lg font-semibold">
          {t("settings.languages.enabled")}
        </h2>
        <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-card">
          {locales.map((locale) => (
            <li key={locale} className="flex items-center justify-between gap-4 px-4 py-3 text-sm">
              <span lang={locale} className="font-medium">
                {ownName(locale)}
              </span>
              <span className="font-mono text-xs text-muted-foreground">{locale}</span>
            </li>
          ))}
        </ul>
        <p className="text-xs text-muted-foreground">{t("settings.languages.ownChoice")}</p>
      </section>
      <FormView
        subject={SETTINGS_SUBJECT}
        recordId={settings.id}
        sections={form.sections}
        fields={form.fields}
        values={form.values}
        displays={form.displays}
        fieldKeys={form.keys}
        context={{ locale: context.locale, timeZone: context.timeZone }}
        canEdit={schema.access.update}
        save={saveRecordAction}
        previewUndo={previewUndoAction}
        applyUndo={applyUndoAction}
      />
    </section>
  );
}
