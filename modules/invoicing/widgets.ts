// The queries of the invoicing dashboard widgets (docs/design.md 11.6), as the actor under RLS with
// the read permission checked first: a widget a person may not read answers nothing. "Overdue" is
// the computed state (app.invoicing_state, Europe/Madrid); amounts are integer cents.
import "server-only";

import { withActor, type Actor } from "@/core/db";
import { can } from "@/core/permissions/can";

import { INVOICE_SUBJECT } from "./models";

export interface Receivables {
  /**
   * Issued invoices not yet paid (partly paid and overdue ones included): how many, and what is
   * still due. Drafts are not owed.
   */
  readonly unpaid: { readonly count: number; readonly amount: number };
  /** Of those, the ones past their due date. */
  readonly overdue: { readonly count: number; readonly amount: number };
  /** Money to give back to customers (paid invoices rectified afterwards). */
  readonly refunds: { readonly count: number; readonly amount: number };
}

export async function receivables(actor: Actor): Promise<Receivables | null> {
  if (!(await can(actor, INVOICE_SUBJECT, "read"))) return null;
  const [row] = await withActor(
    actor,
    (tx) => tx<
      {
        unpaid: number;
        unpaid_amount: string;
        overdue: number;
        overdue_amount: string;
        refunds: number;
        refunds_amount: string;
      }[]
    >`
      select count(*) filter (where x.due > 0)::int as unpaid,
        coalesce(sum(x.due) filter (where x.due > 0), 0)::text as unpaid_amount,
        count(*) filter (where x.state = 'overdue')::int as overdue,
        coalesce(sum(x.due) filter (where x.state = 'overdue'), 0)::text as overdue_amount,
        count(*) filter (where x.due < 0)::int as refunds,
        coalesce(-sum(x.due) filter (where x.due < 0), 0)::text as refunds_amount
      from (
        select app.invoicing_state(i.id) as state, app.invoicing_amount_due(i.id) as due
        from app.invoicing_invoices i
        where i.deleted_at is null and i.kind = 'normal' and i.status in ('issued', 'cancelled')
      ) x
    `,
  );
  return {
    unpaid: { count: row?.unpaid ?? 0, amount: Number(row?.unpaid_amount ?? 0) },
    overdue: { count: row?.overdue ?? 0, amount: Number(row?.overdue_amount ?? 0) },
    refunds: { count: row?.refunds ?? 0, amount: Number(row?.refunds_amount ?? 0) },
  };
}

export interface MonthRevenue {
  /** Taxable base invoiced this month, rectifying invoices subtracting (cents). */
  readonly amount: number;
  /** Invoices issued this month (rectifying ones included). */
  readonly count: number;
}

/** What was invoiced this month (Europe/Madrid): every issued invoice, net of rectifying ones. */
export async function monthRevenue(actor: Actor): Promise<MonthRevenue | null> {
  if (!(await can(actor, INVOICE_SUBJECT, "read"))) return null;
  const [row] = await withActor(
    actor,
    (tx) => tx<{ amount: string; count: number }[]>`
      select coalesce(sum(app.invoicing_invoice_net(i.id)), 0)::text as amount,
        count(*)::int as count
      from app.invoicing_invoices i
      where i.deleted_at is null and i.status <> 'draft'
        and i.issue_date >= date_trunc('month', (now() at time zone 'Europe/Madrid'))::date
        and i.issue_date < (date_trunc('month', (now() at time zone 'Europe/Madrid'))
          + interval '1 month')::date
    `,
  );
  return { amount: Number(row?.amount ?? 0), count: row?.count ?? 0 };
}
