// The "Cobros" tab of an invoice (slot `record.invoicing.invoice.tabs`): its payments as the
// signed-in person reads them — date, method, reference, amount — with what is paid and what is
// still due — or, once a rectifying invoice gave back more than was left to pay, what is to be given
// back to the customer (refunds are listed as negative amounts). Payments are registered from the invoice's actions ("Register payment") and taken
// back with the "Undo" of their toast or the history.
import { withActor } from "@/core/db";
import type { RecordTabProps } from "@/core/views/record/record-view";

import { readInvoice } from "../invoices";
import { readPayments } from "../payments";

const cell = "px-3 py-2 align-top";

export default async function InvoicePaymentsTab({ actor, recordId, context }: RecordTabProps) {
  const data = await withActor(actor, async (tx) => {
    const invoice = await readInvoice(tx, recordId);
    return invoice ? { invoice, payments: await readPayments(tx, invoice.id) } : null;
  });
  if (!data) return null;
  const { invoice, payments } = data;
  const { t, formatters: f } = context;
  return (
    <section
      aria-labelledby="invoicing-payments-title"
      className="flex max-w-[960px] flex-col gap-4"
    >
      <h2 id="invoicing-payments-title" className="text-lg font-semibold">
        {t("invoicing.payments.title")}
      </h2>
      {payments.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border px-4 py-8 text-center">
          <p className="font-medium">{t("invoicing.payments.empty")}</p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full text-sm" aria-labelledby="invoicing-payments-title">
            <thead className="bg-muted text-xs font-medium text-muted-foreground">
              <tr>
                <th scope="col" className={`${cell} text-start`}>
                  {t("invoicing.payment.fields.date")}
                </th>
                <th scope="col" className={`${cell} text-start`}>
                  {t("invoicing.payment.fields.method")}
                </th>
                <th scope="col" className={`${cell} text-start`}>
                  {t("invoicing.payment.fields.reference")}
                </th>
                <th scope="col" className={`${cell} text-end`}>
                  {t("invoicing.payment.fields.amount")}
                </th>
              </tr>
            </thead>
            <tbody>
              {payments.map((payment) => (
                <tr key={payment.id} className="border-t border-border" data-payment={payment.id}>
                  <td className={`${cell} tabular-nums`}>{f.date(`${payment.date}T12:00:00Z`)}</td>
                  <td className={cell}>
                    {payment.kind === "refund"
                      ? t("invoicing.payments.refundMethod", {
                          method: t(`invoicing.payment.methods.${payment.method}`),
                        })
                      : t(`invoicing.payment.methods.${payment.method}`)}
                  </td>
                  <td className={`${cell} break-words`}>{payment.reference ?? ""}</td>
                  <td className={`${cell} text-end font-medium tabular-nums`}>
                    {f.money(payment.kind === "refund" ? -payment.amount : payment.amount)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <dl className="ms-auto grid w-full max-w-sm grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm">
        <dt className="text-muted-foreground">{t("invoicing.payments.paid")}</dt>
        <dd className="text-end tabular-nums" data-total="paid">
          {f.money(invoice.amountPaid)}
        </dd>
        {invoice.amountRefund > 0 ? (
          <>
            <dt className="font-semibold text-danger">{t("invoicing.payments.refund")}</dt>
            <dd className="text-end font-semibold text-danger tabular-nums" data-total="refund">
              {f.money(invoice.amountRefund)}
            </dd>
          </>
        ) : (
          <>
            <dt className="font-semibold">{t("invoicing.payments.due")}</dt>
            <dd className="text-end font-semibold tabular-nums" data-total="due">
              {f.money(invoice.amountDue)}
            </dd>
          </>
        )}
      </dl>
    </section>
  );
}
