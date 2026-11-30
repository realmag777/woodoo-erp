// Taxes (DIRECTRICES 9.1, docs/design.md 11.8): the company's tax rates — IVA 21 / 10 / 4 / 0 %
// by default — with one default rate for new lines. Needs the `settings` capability; everyone
// else gets the permission-denied state and no data. Saved through the record service.
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { requireUser } from "@/core/auth/session";
import { locales } from "@/core/i18n/config";
import { ownLanguageName } from "@/core/i18n/names";
import { SectionDenied, SectionHeader } from "@/core/settings/components/section-header";
import { TaxRatesEditor } from "@/core/settings/components/tax-rates-editor";
import { canChangeSettings, readSettings } from "@/core/settings/service";
import { viewContext } from "@/core/views/format";

import { applyUndoAction, previewUndoAction } from "@/app/_server/record-actions";
import { saveTaxRatesAction } from "@/app/_server/settings-actions";

export const instant = false;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("settings.sections.taxes.title") };
}

export default async function TaxesPage() {
  const [{ actor }, context] = await Promise.all([requireUser(), viewContext()]);
  const { t } = context;
  const title = t("settings.sections.taxes.title");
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
  const languages = locales.map((code) => ({
    code,
    name: ownLanguageName(code),
  }));

  return (
    <section className="flex max-w-[720px] flex-col gap-6">
      <SectionHeader title={title} description={t("settings.taxes.description")} />
      <TaxRatesEditor
        rates={settings.taxRates}
        languages={languages}
        locale={context.locale}
        save={saveTaxRatesAction}
        previewUndo={previewUndoAction}
        applyUndo={applyUndoAction}
      />
    </section>
  );
}
