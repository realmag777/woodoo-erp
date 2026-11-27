// Invoice series (DIRECTRICES 9.2, docs/design.md 11.8): code, prefix and digits of each series —
// F for invoices and R for rectifying ones by default. Needs the `settings` capability;
// everyone else gets the permission-denied state and no data. Saved through the record service;
// the counters belong to invoicing (app.invoicing_series_counters), not to the series.
import type { Metadata } from "next";
import { connection } from "next/server";
import { getTranslations } from "next-intl/server";

import { requireUser } from "@/core/auth/session";
import { InvoiceSeriesEditor } from "@/core/settings/components/invoice-series-editor";
import { SectionDenied, SectionHeader } from "@/core/settings/components/section-header";
import { canChangeSettings, readSettings } from "@/core/settings/service";
import { viewContext } from "@/core/views/format";

import { applyUndoAction, previewUndoAction } from "@/app/_server/record-actions";
import { saveInvoiceSeriesAction } from "@/app/_server/settings-actions";

export const instant = false;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("settings.sections.invoiceSeries.title") };
}

export default async function InvoiceSeriesPage() {
  const [{ actor }, context] = await Promise.all([requireUser(), viewContext()]);
  const { t } = context;
  const title = t("settings.sections.invoiceSeries.title");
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
  // The year of the example numbers: request time, never prerendered.
  await connection();
  const year = new Date().getFullYear();

  return (
    <section className="flex max-w-[720px] flex-col gap-6">
      <SectionHeader title={title} description={t("settings.invoiceSeries.description")} />
      <InvoiceSeriesEditor
        series={settings.invoiceSeries}
        year={year}
        save={saveInvoiceSeriesAction}
        previewUndo={previewUndoAction}
        applyUndo={applyUndoAction}
      />
    </section>
  );
}
