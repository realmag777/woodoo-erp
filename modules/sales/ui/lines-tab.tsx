// The "Líneas" tab of an order (slot `record.sales.order.tabs`, docs/design.md 11.3, 11.4): reads
// the order's lines, the company's tax rates and the totals per rate as the signed-in person —
// all amounts computed on the server (lib/totals.ts) and formatted in their language — and renders
// the lines editor. Lines can be changed only while the order is a draft or sent, by people with
// write on lines; everyone else gets the same table, read-only. Once confirmed, each line also shows
// what was delivered (validated delivery notes) and — when a module answers the filter
// `sales.order.invoiced_quantities` (invoicing) — what was invoiced (round 1, J01).
import { withActor } from "@/core/db";
import { can } from "@/core/permissions/can";
import type { RecordTabProps } from "@/core/views/record/record-view";
import { withUnit } from "@/modules/inventory/api";

import { deliveredQuantities, readLines, readTaxRates } from "../lines";
import { linesEditable } from "../lib/status";
import { documentTotals } from "../lib/totals";
import { LINE_SUBJECT } from "../models";
import { readOrder } from "../orders";

import { LinesEditor, type EditorLine, type EditorRate } from "./lines-editor";

export default async function OrderLinesTab({
  engine,
  actor,
  recordId,
  context,
  actions,
}: RecordTabProps) {
  const data = await withActor(actor, async (tx) => {
    const order = await readOrder(tx, recordId);
    if (!order) return null;
    const lines = await readLines(tx, recordId);
    const rates = await readTaxRates(tx);
    if (linesEditable(order.status)) return { order, lines, rates, progress: null };
    const delivered = await deliveredQuantities(tx, order.id);
    const invoiced = await engine.modules.hooks.applyFilters(
      "sales.order.invoiced_quantities",
      null,
      { orderId: order.id },
      { tx, actor },
    );
    return { order, lines, rates, progress: { delivered, invoiced } };
  });
  if (!data || !actions) return null;
  const { order, lines, progress } = data;
  const editable = linesEditable(order.status);
  const [canWrite, canRemove] = await Promise.all([
    can(actor, LINE_SUBJECT, "write"),
    can(actor, LINE_SUBJECT, "delete"),
  ]);
  const f = context.formatters;
  const input = (value: number, digits: number) =>
    f.number(value, { maximumFractionDigits: digits, useGrouping: false });
  const percent = (bp: number) => f.percent(bp / 10_000);
  // A unit after every quantity of a product ("3,25 kg", round 2 C10); free text lines have none.
  const units = await engine.modules.getModuleApi("inventory").productUnits(
    actor,
    lines.flatMap((line) => (line.productId ? [line.productId] : [])),
  );
  const amount = (thousandths: number, productId: string | null) => {
    const text = f.number(thousandths / 1000, { maximumFractionDigits: 3 });
    return withUnit(text, productId ? units.get(productId) : undefined, context.label);
  };

  const rates: EditorRate[] = data.rates.map((rate) => ({
    id: rate.id,
    label: `${context.label(rate.label)} (${percent(rate.rate_bp)})`,
    isDefault: rate.default,
  }));
  const rateLabel = (id: string, bp: number) => {
    const rate = data.rates.find((candidate) => candidate.id === id);
    return rate ? `${context.label(rate.label)} (${percent(bp)})` : percent(bp);
  };

  const editorLines: EditorLine[] = lines.map((line) => ({
    id: line.id,
    version: line.version,
    productId: line.productId,
    description: line.description,
    quantity: amount(line.quantity, line.productId),
    quantityInput: input(line.quantity / 1000, 3),
    unitPrice: f.money(line.unitPrice),
    unitPriceInput: f.number(line.unitPrice / 100, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
      useGrouping: false,
    }),
    discount: line.discount > 0 ? f.percent(line.discount / 10_000) : "",
    discountInput: line.discount > 0 ? input(line.discount / 100, 2) : "",
    rateId: line.rateId,
    rate: rateLabel(line.rateId, line.rateBp),
    net: f.money(line.net),
    ...(progress
      ? {
          delivered: amount(progress.delivered.get(line.id) ?? 0, line.productId),
          ...(progress.invoiced
            ? { invoiced: amount(progress.invoiced[line.id] ?? 0, line.productId) }
            : {}),
        }
      : {}),
  }));
  const totals = documentTotals(lines);

  return (
    <LinesEditor
      orderId={order.id}
      lines={editorLines}
      progress={progress ? { delivered: true, invoiced: progress.invoiced !== null } : null}
      rates={rates}
      totals={{
        byRate: totals.byRate.map((rate) => ({
          key: `${rate.rateId}:${rate.rateBp}`,
          label: rateLabel(rate.rateId, rate.rateBp),
          base: f.money(rate.base),
          tax: f.money(rate.tax),
        })),
        untaxed: f.money(totals.untaxed),
        tax: f.money(totals.tax),
        total: f.money(totals.total),
      }}
      locked={!editable}
      canEdit={editable && canWrite && actions.command !== undefined}
      canRemove={editable && canRemove && actions.command !== undefined}
      actions={actions}
    />
  );
}
