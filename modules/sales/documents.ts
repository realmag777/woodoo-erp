// The PDFs of the sales module (manifest `documents`, served by the core's documents route):
// a quotation or order and a delivery note, on the core's one document template (core/pdf;
// invoicing reuses it in stage 6). Each reads the record as the signed-in person — read permission
// first, then RLS (none for someone who may not read it: the route answers 404, IDOR 14.1) — with
// the company's and the customer's tax data (DIRECTRICES 9.3), in the person's language (4.1,
// 4.4). Values are drawn as text (14.2); nothing claims tax compliance (9.4).
import "server-only";

import { withActor, type Actor } from "@/core/db";
import type { Engine } from "@/core/engine";
import type { ModuleDocument, RenderedDocument } from "@/core/modules";
import { addressLines, readDocumentCompany } from "@/core/pdf/company";
import { renderDocumentPdf, type PdfDocumentInput, type PdfParty } from "@/core/pdf/document";
import { requirePermission } from "@/core/permissions/can";
import type { ViewContext } from "@/core/views/format";
import { withUnit } from "@/modules/inventory/api";

import { readDelivery, readDeliveryLines } from "./deliveries";
import { readLines, readTaxRates } from "./lines";
import { documentTotals } from "./lib/totals";
import { DELIVERY_SUBJECT, ORDER_SUBJECT } from "./models";

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface OrderFacts {
  readonly number: string;
  readonly status: string;
  readonly customerId: string;
  readonly customerName: string;
  readonly quotationDate: string;
  readonly validUntil: string | null;
  readonly notes: string | null;
}

async function orderFacts(actor: Actor, id: string): Promise<OrderFacts | null> {
  if (!uuidPattern.test(id)) return null;
  const [row] = await withActor(
    actor,
    (tx) => tx<
      {
        number: string;
        status: string;
        customer_id: string;
        customer_name: string | null;
        quotation_date: string;
        valid_until: string | null;
        notes: string | null;
      }[]
    >`
      select number, status, customer_id::text,
        app.sales_customer_name(customer_id) as customer_name,
        quotation_date::text, valid_until::text, notes
      from app.sales_orders where id = ${id}::uuid
    `,
  );
  if (!row) return null;
  return {
    number: row.number,
    status: row.status,
    customerId: row.customer_id,
    customerName: row.customer_name ?? "",
    quotationDate: row.quotation_date,
    validUntil: row.valid_until,
    notes: row.notes,
  };
}

/** The customer's tax data (crm's public API; the name alone without read on contacts). */
/** The unit of each line's product, for "3,25 kg" on the document (round 2, C10). */
function productUnits(
  engine: Engine,
  actor: Actor,
  lines: readonly { readonly productId: string | null }[],
): Promise<ReadonlyMap<string, string>> {
  return engine.modules.getModuleApi("inventory").productUnits(
    actor,
    lines.flatMap((line) => (line.productId ? [line.productId] : [])),
  );
}

async function customerParty(
  engine: Engine,
  actor: Actor,
  context: ViewContext,
  id: string,
  fallbackName: string,
): Promise<PdfParty> {
  const heading = context.t("sales.pdf.customer");
  let contact = null;
  try {
    contact = await engine.modules.getModuleApi("crm").getContactSummary(actor, id);
  } catch {
    contact = null;
  }
  if (!contact) return { heading, name: fallbackName, lines: [] };
  const { address } = contact;
  return {
    heading,
    name: contact.name,
    lines: [
      contact.taxId ? context.t("sales.pdf.taxId", { taxId: contact.taxId }) : null,
      ...addressLines(address, context.locale),
    ],
  };
}

async function companyParty(
  actor: Actor,
  context: ViewContext,
): Promise<PdfDocumentInput["company"]> {
  const company = await readDocumentCompany(actor, context.locale);
  return {
    name: company.name,
    lines: [
      company.legalName,
      company.taxId ? context.t("sales.pdf.taxId", { taxId: company.taxId }) : null,
      ...company.address,
      company.contact,
    ],
    logo: company.logo,
  };
}

const footer = (context: ViewContext) => (page: number, pages: number) =>
  context.t("sales.pdf.page", { page, pages });

/** A date (YYYY-MM-DD) at noon UTC, so no time zone moves it to another day. */
const day = (context: ViewContext, value: string) =>
  context.formatters.date(`${value.slice(0, 10)}T12:00:00Z`);

export async function renderOrderPdf(
  engine: Engine,
  actor: Actor,
  context: ViewContext,
  id: string,
): Promise<RenderedDocument | null> {
  await requirePermission(actor, ORDER_SUBJECT, "read");
  const order = await orderFacts(actor, id);
  if (!order) return null;
  const { lines, rates } = await withActor(actor, async (tx) => ({
    lines: await readLines(tx, id),
    rates: await readTaxRates(tx),
  }));
  const f = context.formatters;
  const rateLabel = (rateId: string, bp: number) => {
    const rate = rates.find((candidate) => candidate.id === rateId);
    const percent = f.percent(bp / 10_000);
    return rate ? `${context.label(rate.label)} ${percent}` : percent;
  };
  const totals = documentTotals(lines);
  const units = await productUnits(engine, actor, lines);
  const quotation = order.status === "draft" || order.status === "sent";
  const title = context.t(quotation ? "sales.pdf.quotation" : "sales.pdf.order", {
    number: order.number,
  });
  const bytes = await renderDocumentPdf({
    title,
    meta: [
      { label: context.t("sales.pdf.date"), value: day(context, order.quotationDate) },
      ...(order.validUntil
        ? [{ label: context.t("sales.pdf.validUntil"), value: day(context, order.validUntil) }]
        : []),
    ],
    company: await companyParty(actor, context),
    customer: await customerParty(engine, actor, context, order.customerId, order.customerName),
    columns: [
      { label: context.t("sales.lines.description"), align: "left", width: 0.4 },
      { label: context.t("sales.lines.quantity"), align: "right", width: 0.1 },
      { label: context.t("sales.lines.unitPrice"), align: "right", width: 0.14 },
      { label: context.t("sales.lines.discount"), align: "right", width: 0.08 },
      { label: context.t("sales.lines.taxRate"), align: "right", width: 0.1 },
      { label: context.t("sales.lines.net"), align: "right", width: 0.18 },
    ],
    rows: lines.map((line) => [
      line.description,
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
          label: context.t("sales.lines.rateBase", { rate: rateLabel(rate.rateId, rate.rateBp) }),
          value: f.money(rate.base),
        },
        {
          label: context.t("sales.lines.rateTax", { rate: rateLabel(rate.rateId, rate.rateBp) }),
          value: f.money(rate.tax),
        },
      ]),
      { label: context.t("sales.lines.untaxed"), value: f.money(totals.untaxed) },
      { label: context.t("sales.lines.tax"), value: f.money(totals.tax) },
      { label: context.t("sales.lines.total"), value: f.money(totals.total), strong: true },
    ],
    notes: order.notes ? { heading: context.t("sales.pdf.notes"), text: order.notes } : null,
    footer: footer(context),
  });
  return { filename: `${order.number}.pdf`, contentType: "application/pdf", bytes };
}

export async function renderDeliveryPdf(
  engine: Engine,
  actor: Actor,
  context: ViewContext,
  id: string,
): Promise<RenderedDocument | null> {
  await requirePermission(actor, DELIVERY_SUBJECT, "read");
  const found = await withActor(actor, async (tx) => {
    const delivery = await readDelivery(tx, id);
    return delivery ? { delivery, lines: await readDeliveryLines(tx, delivery.id) } : null;
  });
  if (!found) return null;
  const { delivery, lines } = found;
  const order = await orderFacts(actor, delivery.orderId).catch(() => null);
  const units = await productUnits(engine, actor, lines);
  const f = context.formatters;
  const bytes = await renderDocumentPdf({
    title: context.t("sales.pdf.delivery", { number: delivery.number }),
    meta: [
      {
        label: context.t("sales.pdf.date"),
        value: f.date(delivery.validatedAt ?? delivery.createdAt),
      },
      ...(order ? [{ label: context.t("sales.pdf.orderRef"), value: order.number }] : []),
      {
        label: context.t("sales.pdf.status"),
        value: context.t(`sales.delivery.statuses.${delivery.status}`),
      },
    ],
    company: await companyParty(actor, context),
    customer: order
      ? await customerParty(engine, actor, context, order.customerId, order.customerName)
      : { name: "", lines: [] },
    columns: [
      { label: context.t("sales.lines.description"), align: "left", width: 0.8 },
      { label: context.t("sales.lines.quantity"), align: "right", width: 0.2 },
    ],
    rows: lines.map((line) => [
      line.description,
      withUnit(
        f.number(line.quantity / 1000, { maximumFractionDigits: 3 }),
        line.productId ? units.get(line.productId) : undefined,
        context.label,
      ),
    ]),
    footer: footer(context),
  });
  return { filename: `${delivery.number}.pdf`, contentType: "application/pdf", bytes };
}

const document = (
  render: (
    engine: Engine,
    actor: Actor,
    context: ViewContext,
    id: string,
  ) => Promise<RenderedDocument | null>,
): ModuleDocument => ({
  render: ({ engine, actor, context }, id) =>
    render(engine as Engine, actor as Actor, context as ViewContext, id),
});

export const orderDocument = document(renderOrderPdf);
export const deliveryDocument = document(renderDeliveryPdf);
