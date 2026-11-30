// The invoicing module's MCP tools (DIRECTRICES 6.2, 6.3, 9.2; stage 7b). Each only previews; the
// common `apply` commits:
// - `invoicing_invoice_from_order`: a draft invoice from a confirmed or delivered order — what was
//   delivered and not yet invoiced (before any delivery: what was ordered) — at the order's prices,
//   with the totals per rate;
// - `invoicing_payment_register`: a payment of an issued invoice, at most what is still due.
// Issuing an invoice gives it its legal number and makes it final: it needs the `invoicing_issue`
// capability, which no access key may hold, so it stays with a person in the web UI.
import "server-only";

import { z } from "zod";

import type { McpToolDefinition } from "@/core/mcp/types";
import { documentTotals } from "@/modules/sales/api";

import { previewFromOrder } from "./invoices";
import { paymentMethods } from "./lib/status";
import {
  INVOICE_LINE_SUBJECT,
  INVOICE_SUBJECT,
  PAYMENT_REFERENCE_MAX,
  PAYMENT_SUBJECT,
} from "./models";
import { previewPayment } from "./payments";

const fromOrder: McpToolDefinition = {
  name: "invoicing_invoice_from_order",
  title: "Preview an invoice from an order",
  description:
    "Preview a draft invoice from a confirmed or delivered sales order: what was delivered and " +
    "not yet invoiced (before any delivery note: what was ordered and not yet invoiced), at the " +
    "order's prices, discounts and tax rates, with the totals per rate (cents). An order may " +
    "have several invoices, one per partial delivery. Nothing is written until apply with the " +
    "confirmation_token and count. Issuing " +
    "the invoice (its legal number) is done by a person in WooDoo: access keys cannot issue " +
    "invoices.",
  inputSchema: {
    type: "object",
    properties: { order_id: { type: "string", format: "uuid" } },
    required: ["order_id"],
    additionalProperties: false,
  },
  permission: { subject: INVOICE_SUBJECT, level: "write" },
  needs: [{ subject: INVOICE_LINE_SUBJECT, level: "write" }],
  write: true,
  async run({ engine, actor }, input) {
    const { order_id } = z.strictObject({ order_id: z.uuid() }).parse(input);
    const result = await previewFromOrder(engine, actor, order_id);
    const totals = documentTotals(
      result.lines.map((line) => ({
        rateId: line.tax_rate,
        rateBp: line.tax_rate_bp,
        net: line.amount_net,
        tax: line.amount_tax,
      })),
    );
    return {
      kind: "preview",
      preview: result.preview,
      meta: { invoice_id: result.invoiceId, order: result.order, amounts_in: "cents" },
      summary: {
        lines: result.lines.map((line) => ({
          description: line.description,
          quantity: line.quantity,
          unit_price: line.unit_price,
          discount_percent: line.discount,
          tax_rate: line.tax_rate,
          net: line.amount_net,
          tax: line.amount_tax,
        })),
        totals: {
          by_rate: totals.byRate.map((rate) => ({
            tax_rate: rate.rateId,
            percent: rate.rateBp / 100,
            base: rate.base,
            tax: rate.tax,
          })),
          untaxed: totals.untaxed,
          tax: totals.tax,
          total: totals.total,
        },
      },
    };
  },
};

const paymentArgs = z.strictObject({
  invoice_id: z.uuid(),
  amount: z.int().positive(),
  date: z.iso.date().optional(),
  method: z.enum(paymentMethods),
  reference: z.string().max(PAYMENT_REFERENCE_MAX).optional(),
});

const payment: McpToolDefinition = {
  name: "invoicing_payment_register",
  title: "Preview registering a payment",
  description:
    `Preview a payment of an issued invoice: amount in cents (at most what is still due), ` +
    `date YYYY-MM-DD (default today), method (${paymentMethods.join(", ")}) and an optional ` +
    `reference. Nothing is written until apply with the confirmation_token and count; undo ` +
    `takes it back.`,
  inputSchema: {
    type: "object",
    properties: {
      invoice_id: { type: "string", format: "uuid" },
      amount: { type: "integer", minimum: 1, description: "Cents." },
      date: { type: "string", format: "date" },
      method: { type: "string", enum: [...paymentMethods] },
      reference: { type: "string", maxLength: PAYMENT_REFERENCE_MAX },
    },
    required: ["invoice_id", "amount", "method"],
    additionalProperties: false,
  },
  permission: { subject: PAYMENT_SUBJECT, level: "write" },
  write: true,
  async run({ engine, actor }, input) {
    const args = paymentArgs.parse(input);
    const result = await previewPayment(engine, actor, {
      invoiceId: args.invoice_id,
      amount: args.amount,
      date: args.date ?? new Date().toISOString().slice(0, 10),
      method: args.method,
      reference: args.reference ?? null,
    });
    return {
      kind: "preview",
      preview: result.preview,
      meta: { invoice: result.invoice, due_before: result.due, amounts_in: "cents" },
    };
  },
};

export const invoicingMcpTools: readonly McpToolDefinition[] = [fromOrder, payment];
