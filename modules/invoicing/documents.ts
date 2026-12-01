// The invoice's PDF (manifest `documents`, served by the core's documents route) on the core's one
// document template (core/pdf, as sales' quotations and delivery notes). Read as the signed-in
// person — read permission first, then RLS (none for someone who may not read it: the route
// answers 404, IDOR 14.1) — with the company's tax data and the customer's as snapshotted when the
// invoice was issued (a draft shows the contact's current data), the company's as snapshotted
// then too (6b; the current data on a draft or an invoice issued before the snapshot existed), a
// rectifying invoice's original and reason, the lines, the totals per tax rate and the due date, in the person's language (DIRECTRICES 4.1, 4.4, 9.1, 9.3). Values are drawn
// as text (14.2); nothing claims compliance with any tax regulation (9.4).
import "server-only";

import { withActor, type Actor } from "@/core/db";
import type { Engine } from "@/core/engine";
import type { ModuleDocument, RenderedDocument } from "@/core/modules";
import { addressLines, readDocumentCompany, snapshotAddressLines } from "@/core/pdf/company";
import { renderDocumentPdf, type PdfParty } from "@/core/pdf/document";
import { requirePermission } from "@/core/permissions/can";
import type { ViewContext } from "@/core/views/format";
import { withUnit } from "@/modules/inventory/api";
import { documentTotals } from "@/modules/sales/api";

import { earlierBases, readInvoice, readLines, readTaxRates, type InvoiceHead } from "./invoices";
import { INVOICE_SUBJECT } from "./models";

/** The customer of the document: the snapshot once issued, else the contact as it is now. */
async function customerParty(
  engine: Engine,
  actor: Actor,
  context: ViewContext,
  invoice: InvoiceHead,
): Promise<PdfParty> {
  const heading = context.t("invoicing.pdf.customer");
  const taxIdLine = (taxId: string | null) =>
    taxId ? context.t("invoicing.pdf.taxId", { taxId }) : null;
  if (invoice.status !== "draft") {
    return {
      heading,
      name: invoice.billName ?? invoice.customerName,
      lines: [
        taxIdLine(invoice.billTaxId),
        ...snapshotAddressLines(invoice.billAddress, context.locale),
      ],
    };
  }
  let contact = null;
  try {
    contact = await engine.modules.getModuleApi("crm").getContactSummary(actor, invoice.customerId);
  } catch {
    contact = null;
  }
  if (!contact) return { heading, name: invoice.customerName, lines: [] };
  const { address } = contact;
  return {
    heading,
    name: contact.name,
    lines: [taxIdLine(contact.taxId), ...addressLines(address, context.locale)],
  };
}

/** A date (YYYY-MM-DD) at noon UTC, so no time zone moves it to another day. */
const day = (context: ViewContext, value: string) =>
  context.formatters.date(`${value.slice(0, 10)}T12:00:00Z`);

export async function renderInvoicePdf(
  engine: Engine,
  actor: Actor,
  context: ViewContext,
  id: string,
): Promise<RenderedDocument | null> {
  await requirePermission(actor, INVOICE_SUBJECT, "read");
  const found = await withActor(actor, async (tx) => {
    const invoice = await readInvoice(tx, id);
    if (!invoice) return null;
    return {
      invoice,
      lines: await readLines(tx, invoice.id),
      rates: await readTaxRates(tx),
      earlier: await earlierBases(tx, invoice),
    };
  });
  if (!found) return null;
  const { invoice, lines, rates, earlier } = found;
  const f = context.formatters;
  const rateLabel = (rateId: string, bp: number) => {
    const rate = rates.find((candidate) => candidate.id === rateId);
    const percent = f.percent(bp / 10_000);
    return rate ? `${context.label(rate.label)} ${percent}` : percent;
  };
  const totals = documentTotals(lines, {
    perLine: invoice.taxRounding === "line",
    earlierBases: earlier,
  });
  const current = await readDocumentCompany(actor, context.locale);
  // Issued: the company as it was then, so a later change in Settings never rewrites it.
  const company = invoice.company
    ? {
        name: invoice.company.name,
        legalName:
          invoice.company.legalName && invoice.company.legalName !== invoice.company.name
            ? invoice.company.legalName
            : null,
        taxId: invoice.company.taxId,
        address: snapshotAddressLines(invoice.company.address, context.locale),
      }
    : current;
  const rectifying = invoice.kind === "rectifying";
  const notes = [
    rectifying && invoice.rectifyReason
      ? context.t("invoicing.pdf.reason", { reason: invoice.rectifyReason })
      : null,
    invoice.notes,
  ].filter((text): text is string => Boolean(text));
  const units = await engine.modules.getModuleApi("inventory").productUnits(
    actor,
    lines.flatMap((line) => (line.productId ? [line.productId] : [])),
  );
  const bytes = await renderDocumentPdf({
    title: invoice.number
      ? context.t(rectifying ? "invoicing.pdf.rectifying" : "invoicing.pdf.invoice", {
          number: invoice.number,
        })
      : context.t(rectifying ? "invoicing.pdf.rectifyingDraft" : "invoicing.pdf.draft", {
          reference: invoice.reference,
        }),
    meta: [
      ...(rectifying && invoice.rectifiesReference
        ? [{ label: context.t("invoicing.pdf.rectifies"), value: invoice.rectifiesReference }]
        : []),
      ...(invoice.issueDate
        ? [{ label: context.t("invoicing.pdf.issueDate"), value: day(context, invoice.issueDate) }]
        : []),
      ...(invoice.dueDate
        ? [{ label: context.t("invoicing.pdf.dueDate"), value: day(context, invoice.dueDate) }]
        : [
            {
              label: context.t("invoicing.pdf.paymentTerms"),
              value: context.t("invoicing.pdf.days", { days: invoice.paymentTermsDays }),
            },
          ]),
    ],
    company: {
      name: company.name,
      lines: [
        company.legalName,
        company.taxId ? context.t("invoicing.pdf.taxId", { taxId: company.taxId }) : null,
        ...company.address,
        // Contact details as they are now (not tax data: never snapshotted).
        current.contact,
      ],
      logo: current.logo,
    },
    customer: await customerParty(engine, actor, context, invoice),
    columns: [
      { label: context.t("invoicing.lines.description"), align: "left", width: 0.4 },
      { label: context.t("invoicing.lines.quantity"), align: "right", width: 0.1 },
      { label: context.t("invoicing.lines.unitPrice"), align: "right", width: 0.14 },
      { label: context.t("invoicing.lines.discount"), align: "right", width: 0.08 },
      { label: context.t("invoicing.lines.taxRate"), align: "right", width: 0.1 },
      { label: context.t("invoicing.lines.net"), align: "right", width: 0.18 },
    ],
    rows: lines.map((line) => [
      line.description,
      // "3,25 kg" (round 2, C10).
      withUnit(
        f.number(line.quantity / 1000, { maximumFractionDigits: 3 }),
        line.productId ? units.get(line.productId) : undefined,
        context.label,
      ),
      f.money(line.unitPrice),
      line.discount > 0 ? f.percent(line.discount / 10_000) : "",
      f.percent(line.rateBp / 10_000),
      f.money(line.net),
    ]),
    totals: [
      ...totals.byRate.flatMap((rate) => [
        {
          label: context.t("invoicing.lines.rateBase", {
            rate: rateLabel(rate.rateId, rate.rateBp),
          }),
          value: f.money(rate.base),
        },
        {
          label: context.t("invoicing.lines.rateTax", {
            rate: rateLabel(rate.rateId, rate.rateBp),
          }),
          value: f.money(rate.tax),
        },
      ]),
      { label: context.t("invoicing.lines.untaxed"), value: f.money(totals.untaxed) },
      { label: context.t("invoicing.lines.tax"), value: f.money(totals.tax) },
      { label: context.t("invoicing.lines.total"), value: f.money(totals.total), strong: true },
    ],
    notes:
      notes.length > 0
        ? { heading: context.t("invoicing.pdf.notes"), text: notes.join("\n\n") }
        : null,
    footer: (page, pages) => context.t("invoicing.pdf.page", { page, pages }),
  });
  return {
    filename: `${(invoice.number ?? invoice.reference).replace(/[^A-Za-z0-9_-]/g, "_")}.pdf`,
    contentType: "application/pdf",
    bytes,
  };
}

export const invoiceDocument: ModuleDocument = {
  render: ({ engine, actor, context }, id) =>
    renderInvoicePdf(engine as Engine, actor as Actor, context as ViewContext, id),
};
