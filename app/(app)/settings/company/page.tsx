// Company (docs/design.md 11.8, DIRECTRICES 9.3): company data, address, contact and currency of the
// settings row (`core.settings`) through the generic form as a partial form, plus the logo.
// Needs the `settings` capability (the admin by default); everyone else gets the
// permission-denied state and no data. Each save is one operation with "Undo".
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { requireUser } from "@/core/auth/session";
import { CUSTOM_SECTION_TITLE } from "@/core/models/resolver";
import { LogoCard } from "@/core/settings/components/logo-card";
import { LOGO_MAX_BYTES } from "@/core/settings/logo";
import { SectionDenied, SectionHeader } from "@/core/settings/components/section-header";
import { SETTINGS_SUBJECT } from "@/core/settings/model";
import { canChangeSettings, readSettings } from "@/core/settings/service";
import { viewContext } from "@/core/views/format";
import { buildFormData } from "@/core/views/record/form-data";
import { FormView } from "@/core/views/record/form-view";

import { getEngine } from "@/app/_server/engine";
import { applyUndoAction, previewUndoAction, saveRecordAction } from "@/app/_server/record-actions";
import { uploadLogoAction } from "@/app/_server/settings-actions";

export const instant = false;

const sections = [
  "models.core_settings.sections.company",
  "models.core_settings.sections.address",
  "models.core_settings.sections.contact",
  "models.core_settings.sections.money",
  CUSTOM_SECTION_TITLE,
];

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("settings.sections.company.title") };
}

export default async function CompanyPage() {
  const [{ actor }, engine, context] = await Promise.all([
    requireUser(),
    getEngine(),
    viewContext(),
  ]);
  const { t } = context;
  const title = t("settings.sections.company.title");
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
    sections,
    ...(found ? { relationTitles: found.relationTitles } : {}),
  });

  return (
    <section className="flex max-w-[720px] flex-col gap-6">
      <SectionHeader title={title} description={t("settings.company.description")} />
      <LogoCard
        // The object name is random per upload: a new image URL for every new logo.
        version={settings.logoPath ? settings.logoPath.slice(6, 14) : null}
        maxBytes={LOGO_MAX_BYTES}
        maxLabel={context.formatters.number(LOGO_MAX_BYTES / 1024)}
        upload={uploadLogoAction}
        previewUndo={previewUndoAction}
        applyUndo={applyUndoAction}
      />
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
