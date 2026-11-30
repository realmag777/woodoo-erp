-- Module invoicing, user-testing round 1 (docs/qa/round-1/triage.md, task A):
-- - VAT per rate: an invoice's tax is, per tax rate, the sum of its lines' nets at that rate x the
--   rate, rounded once (half away from zero, as modules/sales/lib/totals.ts rateTax). Issued
--   invoices are immutable: those issued before this migration keep the sum of their lines' taxes
--   (`tax_rounding = 'line'`); every new invoice, every draft, and a rectifying invoice of a new
--   invoice uses the rate rule. A rectifying invoice always follows its original, so a full
--   rectification adds up to zero to the cent. The column is set by the guard, never by people.
-- - J01: an order may have several invoices (one per partial delivery): the one-per-order rule is
--   gone; instead, an order line is never invoiced beyond its ordered quantity (lines' guard).
-- - J04: an invoice may get several partial rectifying invoices, one draft at a time; each line
--   (`source_line_id`, the original line it corrects) never beyond what is still not rectified,
--   and the money never beyond what is left of the original (no tolerance). Rounding never adds
--   up to more than the original: the line that takes the last of an original line takes exactly
--   its net and tax still left (the app computes it), and a rectifying invoice's VAT per rate is
--   rounded on the running sum of the bases rectified so far at that rate (this one and the ones
--   issued before it): all of them together take back exactly the original's VAT. The original
--   is cancelled once every line is rectified (or its balance reaches zero).
-- - Drafts are not owed: amount due 0 until issued.
-- - J02: "partly paid" state; J03: a refund (payment of kind `refund`, money out) settles what a
--   rectifying invoice gave back on a paid invoice; the state reads "refund due" meanwhile.
-- - Rectifying, like issuing, needs the `invoicing_issue` capability.

-- Invoices ----------------------------------------------------------------------------------------

-- Existing rows (issued under the old rule) get 'line'; new rows 'rate'.
alter table app.invoicing_invoices
  add column tax_rounding text not null default 'line' check (tax_rounding in ('line', 'rate'));
alter table app.invoicing_invoices alter column tax_rounding set default 'rate';
-- Drafts follow the new rule too (nothing issued is touched; no guard or audit on this fix-up).
alter table app.invoicing_invoices disable trigger user;
update app.invoicing_invoices set tax_rounding = 'rate'
where status = 'draft' and kind = 'normal';
alter table app.invoicing_invoices enable trigger user;

drop index app.invoicing_invoices_one_per_order;
create index invoicing_invoices_order_idx on app.invoicing_invoices (order_id)
  where order_id is not null;
-- One draft rectifying invoice per invoice at a time (issued ones may be several).
drop index app.invoicing_invoices_one_rectifying;
create unique index invoicing_invoices_one_rectifying_draft on app.invoicing_invoices (rectifies_id)
  where rectifies_id is not null and deleted_at is null and status = 'draft';
create index invoicing_invoices_rectifies_idx on app.invoicing_invoices (rectifies_id)
  where rectifies_id is not null;

-- The original line a rectifying line corrects.
alter table app.invoicing_invoice_lines
  add column source_line_id uuid references app.invoicing_invoice_lines (id);
create index invoicing_invoice_lines_source_idx on app.invoicing_invoice_lines (source_line_id)
  where source_line_id is not null;
create index invoicing_invoice_lines_order_line_idx on app.invoicing_invoice_lines (order_line_id)
  where order_line_id is not null;

-- Payments: money in (a payment) or out (a refund to the customer).
alter table app.invoicing_payments
  add column kind text not null default 'payment' check (kind in ('payment', 'refund'));

-- Amounts and state ----------------------------------------------------------------------------

-- Tax of an invoice. Issued before round 1 (`line`): the sum of its lines' taxes. Otherwise per
-- rate: round(base x rate), where for a rectifying invoice the base is taken on top of what the
-- rectifying invoices of the same original issued before it already took back at that rate —
-- round(earlier + own) - round(earlier) — so their VAT adds up to the original's exactly. Issue
-- order is `issued_at` (set under the original's row lock); a draft comes after every issued one.
create or replace function app.invoicing_invoice_tax(p_invoice uuid)
returns bigint
language sql
stable
security invoker
set search_path = ''
as $$
  select case
    when i.tax_rounding = 'line' then (
      select coalesce(sum(l.amount_tax), 0)
      from app.invoicing_invoice_lines l
      where l.invoice_id = i.id and l.deleted_at is null
    )
    else (
      select coalesce(sum(
        round((r.earlier + r.base)::numeric * r.bp / 10000) - round(r.earlier::numeric * r.bp / 10000)
      ), 0)
      from (
        select l.tax_rate_bp as bp, sum(l.amount_net) as base,
          case when i.kind = 'rectifying' then coalesce((
            select sum(pl.amount_net)
            from app.invoicing_invoice_lines pl
            join app.invoicing_invoices p on p.id = pl.invoice_id
            where p.rectifies_id = i.rectifies_id and p.id <> i.id and p.status = 'issued'
              and p.deleted_at is null and pl.deleted_at is null
              and pl.tax_rate_id = l.tax_rate_id and pl.tax_rate_bp = l.tax_rate_bp
              and (i.issued_at is null or (p.issued_at, p.id) < (i.issued_at, i.id))
          ), 0) else 0 end as earlier
        from app.invoicing_invoice_lines l
        where l.invoice_id = i.id and l.deleted_at is null
        group by l.tax_rate_id, l.tax_rate_bp
      ) r
    )
  end::bigint
  from app.invoicing_invoices i where i.id = p_invoice
$$;

create or replace function app.invoicing_invoice_total(p_invoice uuid)
returns bigint
language sql
stable
security invoker
set search_path = ''
as $$
  select (app.invoicing_invoice_net(p_invoice) + app.invoicing_invoice_tax(p_invoice))::bigint
$$;

-- What was received less what was refunded.
create or replace function app.invoicing_amount_paid(p_invoice uuid)
returns bigint
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(sum(case when p.kind = 'refund' then -p.amount else p.amount end), 0)::bigint
  from app.invoicing_payments p
  where p.invoice_id = p_invoice and p.deleted_at is null
$$;

-- Whether every line of an issued invoice is rectified by issued rectifying invoices (or its
-- balance is down to zero): then it is cancelled.
create function app.invoicing_fully_rectified(p_invoice uuid)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select app.invoicing_balance(p_invoice) <= 0 or not exists (
    select 1 from app.invoicing_invoice_lines l
    where l.invoice_id = p_invoice and l.deleted_at is null
      and l.quantity > coalesce((
        select -sum(rl.quantity)
        from app.invoicing_invoice_lines rl
        join app.invoicing_invoices r on r.id = rl.invoice_id
        where rl.source_line_id = l.id and rl.deleted_at is null
          and r.status = 'issued' and r.deleted_at is null
      ), 0)
  )
$$;

-- What is still to be paid (positive) or to be given back to the customer (negative): an issued
-- ordinary invoice's balance less what was paid; a cancelled one only ever gives back; nothing for
-- a draft (not owed until issued) or a rectifying invoice.
create or replace function app.invoicing_amount_due(p_invoice uuid)
returns bigint
language sql
stable
security invoker
set search_path = ''
as $$
  select case
    when i.status = 'draft' or i.kind = 'rectifying' then 0
    when i.status = 'cancelled' then
      least(app.invoicing_balance(i.id) - app.invoicing_amount_paid(i.id), 0)
    else app.invoicing_balance(i.id) - app.invoicing_amount_paid(i.id)
  end::bigint
  from app.invoicing_invoices i where i.id = p_invoice
$$;

-- The state people see: draft, issued (unpaid), partly_paid, paid, overdue (unpaid after its due
-- date), refund_due (we owe the customer money back) or cancelled.
create or replace function app.invoicing_state(p_invoice uuid)
returns text
language sql
stable
security invoker
set search_path = ''
as $$
  select case
    when i.status = 'draft' then 'draft'
    when i.kind = 'rectifying' then 'issued'
    when x.due < 0 then 'refund_due'
    when i.status = 'cancelled' then 'cancelled'
    when x.due = 0 then 'paid'
    when i.due_date < (now() at time zone 'Europe/Madrid')::date then 'overdue'
    when app.invoicing_amount_paid(i.id) > 0 then 'partly_paid'
    else 'issued'
  end
  from app.invoicing_invoices i
  cross join lateral (select app.invoicing_amount_due(i.id) as due) x
  where i.id = p_invoice
$$;

-- What is to be given back to the customer, 0 or more (the model's `amount_refund`).
create function app.invoicing_amount_refund(p_invoice uuid)
returns bigint
language sql
stable
security invoker
set search_path = ''
as $$
  select greatest(-app.invoicing_amount_due(p_invoice), 0)::bigint
$$;

revoke execute on function app.invoicing_fully_rectified(uuid) from public;
revoke execute on function app.invoicing_amount_refund(uuid) from public;
grant execute on function app.invoicing_fully_rectified(uuid) to authenticated;
grant execute on function app.invoicing_amount_refund(uuid) to authenticated;

-- Guards ------------------------------------------------------------------------------------------

-- The invoices' guard of 20261207120000_invoicing_payments.sql, with the rounding rule kept by the
-- guard, several invoices per order, several (partial) rectifying invoices per invoice, the
-- capability to rectify, and the cancel once every line is rectified.
create or replace function app.invoicing_invoices_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_system boolean := app.actor_type() = 'system';
  -- What may still change on an issued invoice: its status, only to cancelled (checked below).
  v_open text[] := array['updated_at', 'updated_by', 'status'];
  v_series jsonb;
  v_date date;
  v_year integer;
  v_seq integer;
  v_number text;
  v_contact app.crm_contacts;
  v_order app.sales_orders;
  v_original app.invoicing_invoices;
  v_company app.core_settings;
begin
  if tg_op = 'UPDATE' and old.status <> 'draft' then
    if (to_jsonb(new) - v_open) is distinct from (to_jsonb(old) - v_open)
      or (
        new.status is distinct from old.status
        and not (
          old.status = 'issued' and new.status = 'cancelled' and old.kind = 'normal'
          and app.invoicing_fully_rectified(old.id)
        )
      )
    then
      raise exception using errcode = '23514', constraint = 'invoicing_invoices_locked',
        message = 'an issued invoice cannot be changed';
    end if;
    return new;
  end if;

  -- Cleared in a form: the default (30 days), or what it was.
  new.payment_terms_days := coalesce(new.payment_terms_days,
    case when tg_op = 'UPDATE' then old.payment_terms_days end, 30);

  if tg_op = 'INSERT' then
    new.reference := case when v_system and new.reference is not null then new.reference
      else '#' || upper(right(replace(new.id::text, '-', ''), 8)) end;
    if not v_system then
      if new.status <> 'draft' then
        raise exception using errcode = '23514',
          constraint = 'invoicing_invoices_status_transition', message = 'a new invoice is a draft';
      end if;
      new.tax_rounding := 'rate';
      new.series := null;
      new.number := null;
      new.number_year := null;
      new.number_seq := null;
      new.issue_date := null;
      new.due_date := null;
      new.issued_at := null;
      new.bill_name := null;
      new.bill_tax_id := null;
      new.bill_address := null;
      new.company_name := null;
      new.company_legal_name := null;
      new.company_tax_id := null;
      new.company_address := null;
      new.currency := coalesce(
        (select s.currency from app.core_settings s where s.singleton), new.currency
      );
    end if;
  elsif not v_system then
    new.tax_rounding := old.tax_rounding;
    if new.order_id is distinct from old.order_id then
      raise exception using errcode = '23514', constraint = 'invoicing_invoices_order_fixed',
        message = 'an invoice stays on its order';
    end if;
    if new.kind is distinct from old.kind or new.rectifies_id is distinct from old.rectifies_id then
      raise exception using errcode = '23514', constraint = 'invoicing_invoices_rectifies_fixed',
        message = 'a rectifying invoice stays on the invoice it corrects';
    end if;
    -- Made from an order or correcting an invoice: billed to that customer (6a review).
    if new.customer_id is distinct from old.customer_id
      and (old.order_id is not null or old.rectifies_id is not null)
    then
      raise exception using errcode = '23514', constraint = 'invoicing_invoices_customer_fixed',
        message = 'this invoice keeps the customer of its order or of the invoice it corrects';
    end if;
    if new.status = 'draft' and (
      new.reference is distinct from old.reference or
      new.number is distinct from old.number or new.series is distinct from old.series
      or new.number_year is distinct from old.number_year
      or new.number_seq is distinct from old.number_seq
      or new.issue_date is distinct from old.issue_date or new.due_date is distinct from old.due_date
      or new.issued_at is distinct from old.issued_at
      or new.bill_name is distinct from old.bill_name
      or new.bill_tax_id is distinct from old.bill_tax_id
      or new.bill_address is distinct from old.bill_address
      or new.company_name is distinct from old.company_name
      or new.company_legal_name is distinct from old.company_legal_name
      or new.company_tax_id is distinct from old.company_tax_id
      or new.company_address is distinct from old.company_address
    ) then
      raise exception using errcode = '23514', constraint = 'invoicing_invoices_number_fixed',
        message = 'numbers, dates and tax data are set when the invoice is issued';
    end if;
  end if;

  -- The customer: an active contact.
  if tg_op = 'INSERT' or new.customer_id is distinct from old.customer_id
    or (new.status = 'issued' and old.status = 'draft')
  then
    select * into v_contact from app.crm_contacts c
    where c.id = new.customer_id and c.deleted_at is null;
    if v_contact.id is null then
      raise exception using errcode = '23514', constraint = 'invoicing_invoices_customer_inactive',
        message = 'the customer of an invoice must be an active contact';
    end if;
  end if;

  -- From an order: an order that may be invoiced, its own customer (its lines' guard keeps each
  -- order line within its ordered quantity).
  if tg_op = 'INSERT' and new.order_id is not null and not v_system then
    select * into v_order from app.sales_orders o where o.id = new.order_id for share;
    if v_order.id is null
      or v_order.status not in ('confirmed', 'partially_delivered', 'delivered')
      or v_order.customer_id <> new.customer_id
    then
      raise exception using errcode = '23514', constraint = 'invoicing_invoices_order_status',
        message = 'an invoice comes from a confirmed order, for its customer';
    end if;
  end if;

  -- A rectifying invoice: of an issued ordinary invoice, for its customer, by someone who may
  -- issue, one draft at a time; it follows the original's rounding rule.
  if tg_op = 'INSERT' and new.kind = 'rectifying' and not v_system then
    if not app.can('invoicing_issue', 'write') then
      raise exception using errcode = '42501',
        message = 'rectifying needs the invoicing_issue capability';
    end if;
    select * into v_original from app.invoicing_invoices i where i.id = new.rectifies_id for share;
    if v_original.id is null or v_original.kind <> 'normal' or v_original.status <> 'issued'
      or v_original.deleted_at is not null or v_original.customer_id <> new.customer_id
      or new.order_id is not null
    then
      raise exception using errcode = '23514', constraint = 'invoicing_invoices_rectifies',
        message = 'a rectifying invoice corrects an issued invoice, for its customer';
    end if;
    if exists (
      select 1 from app.invoicing_invoices i
      where i.rectifies_id = new.rectifies_id and i.deleted_at is null and i.status = 'draft'
    ) then
      raise exception using errcode = '23514', constraint = 'invoicing_invoices_already_rectified',
        message = 'this invoice already has a draft rectifying invoice';
    end if;
    new.tax_rounding := v_original.tax_rounding;
  end if;

  if tg_op = 'UPDATE' and new.status is distinct from old.status then
    if new.status <> 'issued' then
      raise exception using errcode = '23514', constraint = 'invoicing_invoices_status_transition',
        message = 'a draft is only issued';
    end if;
    if new.deleted_at is not null then
      raise exception using errcode = '23514', constraint = 'invoicing_invoices_status_transition',
        message = 'a deleted draft is not issued';
    end if;
    if not v_system and not app.can('invoicing_issue', 'write') then
      raise exception using errcode = '42501', message = 'issuing needs the invoicing_issue capability';
    end if;
    if not exists (
      select 1 from app.invoicing_invoice_lines l
      where l.invoice_id = new.id and l.deleted_at is null
    ) then
      raise exception using errcode = '23514', constraint = 'invoicing_invoices_no_lines',
        message = 'an invoice needs at least one line to be issued';
    end if;
    -- A rectifying invoice takes something back, never more than what is left of the original:
    -- per line, never beyond its quantity not yet rectified; in money, never below zero.
    if new.kind = 'rectifying' then
      select * into v_original from app.invoicing_invoices i where i.id = new.rectifies_id for update;
      if v_original.status <> 'issued'
        or app.invoicing_invoice_total(new.id) >= 0
        or app.invoicing_balance(v_original.id) + app.invoicing_invoice_total(new.id) < 0
        or exists (
          select 1 from app.invoicing_invoice_lines s
          where s.invoice_id = v_original.id and s.deleted_at is null
            and s.quantity < coalesce((
              select -sum(rl.quantity)
              from app.invoicing_invoice_lines rl
              join app.invoicing_invoices r on r.id = rl.invoice_id
              where rl.source_line_id = s.id and rl.deleted_at is null and r.deleted_at is null
                and (r.status = 'issued' or r.id = new.id)
            ), 0)
        )
      then
        raise exception using errcode = '23514', constraint = 'invoicing_invoices_over_rectified',
          message = 'a rectifying invoice takes back at most what is left of the original';
      end if;
    end if;

    -- The series: the one asked for, else the first active one of the invoice's kind (Settings).
    select e.item into v_series
    from app.core_settings s, jsonb_array_elements(s.invoice_series) with ordinality as e(item, pos)
    where s.singleton
      and (e.item ->> 'active')::boolean
      and (e.item ->> 'rectifying')::boolean = (new.kind = 'rectifying')
      and (new.series is null or e.item ->> 'code' = new.series)
    order by e.pos
    limit 1;
    if v_series is null then
      raise exception using errcode = '23514', constraint = 'invoicing_invoices_series',
        message = 'there is no active invoice series';
    end if;

    -- People issue today; a system job (the seed) may date what it issues.
    v_date := case when v_system and new.issue_date is not null then new.issue_date
      else (now() at time zone 'Europe/Madrid')::date end;
    v_year := extract(year from v_date)::integer;

    -- The counter row, locked until the issue commits or rolls back: no gaps, no repeats.
    insert into app.invoicing_series_counters (series, year, last_number)
    values (v_series ->> 'code', v_year, 0)
    on conflict (series, year) do nothing;
    select c.last_number + 1 into v_seq
    from app.invoicing_series_counters c
    where c.series = v_series ->> 'code' and c.year = v_year
    for update;
    update app.invoicing_series_counters c set last_number = v_seq
    where c.series = v_series ->> 'code' and c.year = v_year;

    v_number := app.invoicing_format_number(v_series ->> 'prefix',
      (v_series ->> 'padding')::integer, v_year, v_seq);
    -- Another series whose prefix gives the same text (a renamed series): refused, not repeated.
    if exists (select 1 from app.invoicing_invoices i where i.number = v_number) then
      raise exception using errcode = '23514', constraint = 'invoicing_invoices_number_taken',
        message = 'this invoice number is already used';
    end if;

    select * into v_company from app.core_settings s where s.singleton;

    new.series := v_series ->> 'code';
    new.number_year := v_year;
    new.number_seq := v_seq;
    new.number := v_number;
    new.reference := v_number;
    new.issue_date := v_date;
    new.due_date := v_date + new.payment_terms_days;
    -- The clock, not the transaction's start: issued_at orders rectifying invoices of one original
    -- (their VAT), and they are issued one at a time under the original's row lock.
    new.issued_at := clock_timestamp();
    new.bill_name := v_contact.name;
    new.bill_tax_id := nullif(btrim(v_contact.tax_id), '');
    new.bill_address := nullif(concat_ws(E'\n',
      nullif(btrim(v_contact.street), ''),
      nullif(btrim(concat_ws(' ', nullif(btrim(v_contact.postal_code), ''),
        nullif(btrim(v_contact.city), ''))), ''),
      nullif(btrim(concat_ws(', ', nullif(btrim(v_contact.province), ''),
        nullif(btrim(v_contact.country), ''))), '')
    ), '');
    new.company_name := v_company.company_name;
    new.company_legal_name := nullif(btrim(v_company.legal_name), '');
    new.company_tax_id := nullif(btrim(v_company.tax_id), '');
    new.company_address := nullif(concat_ws(E'\n',
      nullif(btrim(v_company.street), ''),
      nullif(btrim(concat_ws(' ', nullif(btrim(v_company.postal_code), ''),
        nullif(btrim(v_company.city), ''))), ''),
      nullif(btrim(concat_ws(', ', nullif(btrim(v_company.province), ''),
        nullif(btrim(v_company.country), ''))), '')
    ), '');
  end if;
  return new;
end
$$;

-- Once a rectifying invoice is issued and every line of its original is rectified (or the
-- original adds up to zero), the original is cancelled, in the same operation.
create or replace function app.invoicing_invoices_rectified()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.kind = 'rectifying' and old.status = 'draft' and new.status = 'issued'
    and app.invoicing_fully_rectified(new.rectifies_id)
  then
    update app.invoicing_invoices set status = 'cancelled'
    where id = new.rectifies_id and status = 'issued';
  end if;
  return null;
end
$$;

-- The lines' guard of 20261206130000_invoicing_schema.sql, plus: a rectifying line's original
-- line is a line of the invoice it corrects and stays; an order line is never invoiced beyond its
-- ordered quantity (all ordinary invoices together, drafts included; serialised per order line).
create or replace function app.invoicing_invoice_lines_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_invoice app.invoicing_invoices;
  v_invoiced numeric;
  v_ordered numeric;
begin
  if tg_op = 'UPDATE' and new.invoice_id is distinct from old.invoice_id then
    raise exception using errcode = '23514', constraint = 'invoicing_invoice_lines_invoice_fixed',
      message = 'a line stays on its invoice';
  end if;
  -- The invoice row is locked: a line and the issue of its invoice never interleave.
  select * into v_invoice
  from app.invoicing_invoices i where i.id = new.invoice_id for share;
  if v_invoice.status is distinct from 'draft' then
    raise exception using errcode = '23514', constraint = 'invoicing_invoice_lines_locked',
      message = 'lines change only while the invoice is a draft';
  end if;
  -- (A missing rate is left to the NOT NULL constraint, after the row policy.)
  if app.actor_type() <> 'system' and new.tax_rate_id is not null
    and (
      tg_op = 'INSERT' or new.tax_rate_id is distinct from old.tax_rate_id
      or new.tax_rate_bp is distinct from old.tax_rate_bp
    )
    and not exists (
      select 1 from app.core_settings s, jsonb_array_elements(s.tax_rates) as r
      where s.singleton and r ->> 'id' = new.tax_rate_id
        and (r ->> 'rate_bp')::integer = new.tax_rate_bp
    )
  then
    raise exception using errcode = '23514', constraint = 'invoicing_invoice_lines_tax_rate',
      message = 'the tax rate must be one of the company''s, with its rate';
  end if;
  if app.actor_type() <> 'system' then
    if (tg_op = 'UPDATE' and new.source_line_id is distinct from old.source_line_id)
      or (
        tg_op = 'INSERT' and new.source_line_id is not null
        and not exists (
          select 1 from app.invoicing_invoice_lines s
          where s.id = new.source_line_id and s.invoice_id = v_invoice.rectifies_id
        )
      )
    then
      raise exception using errcode = '23514', constraint = 'invoicing_invoice_lines_source',
        message = 'a rectifying line corrects a line of the invoice it rectifies';
    end if;
    if new.order_line_id is not null and new.deleted_at is null and v_invoice.kind = 'normal'
      and (
        tg_op = 'INSERT' or new.quantity is distinct from old.quantity
        or new.order_line_id is distinct from old.order_line_id
        or old.deleted_at is not null
      )
    then
      perform pg_advisory_xact_lock(hashtextextended('invoicing.order_line:' || new.order_line_id, 0));
      select ol.quantity into v_ordered from app.sales_order_lines ol where ol.id = new.order_line_id;
      select coalesce(sum(l.quantity), 0) into v_invoiced
      from app.invoicing_invoice_lines l
      join app.invoicing_invoices i on i.id = l.invoice_id
      where l.order_line_id = new.order_line_id and l.id <> new.id and l.deleted_at is null
        and i.deleted_at is null and i.kind = 'normal';
      if v_ordered is null or v_invoiced + new.quantity > v_ordered then
        raise exception using errcode = '23514',
          constraint = 'invoicing_invoice_lines_over_invoiced',
          message = 'an order line is not invoiced beyond its ordered quantity';
      end if;
    end if;
  end if;
  if tg_op = 'INSERT' and new.position = 0 then
    select coalesce(max(l.position), 0) + 1 into new.position
    from app.invoicing_invoice_lines l
    where l.invoice_id = new.invoice_id;
  end if;
  return new;
end
$$;

-- Payments and refunds, AFTER the row is written (after its row policy), under the invoice's row
-- lock: a payment on an issued ordinary invoice, never beyond what is due; a refund on an issued
-- or cancelled ordinary invoice, never beyond what is to be given back. A row being removed (an
-- undo) is never refused. System jobs (the seed) are exempt.
create or replace function app.invoicing_payments_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_invoice app.invoicing_invoices;
  v_left bigint;
begin
  if app.actor_type() = 'system' then
    return null;
  end if;
  if tg_op = 'UPDATE' and (
    new.invoice_id is distinct from old.invoice_id or new.kind is distinct from old.kind
  ) then
    raise exception using errcode = '23514', constraint = 'invoicing_payments_invoice_fixed',
      message = 'a payment stays on its invoice';
  end if;
  select * into v_invoice from app.invoicing_invoices i where i.id = new.invoice_id for update;
  if new.deleted_at is not null then
    return null;
  end if;
  if v_invoice.status = 'draft' then
    raise exception using errcode = '23514', constraint = 'invoicing_payments_draft',
      message = 'a draft invoice takes no payments';
  end if;
  if v_invoice.kind <> 'normal' or v_invoice.deleted_at is not null
    or (new.kind = 'payment' and v_invoice.status <> 'issued')
  then
    raise exception using errcode = '23514', constraint = 'invoicing_payments_closed',
      message = 'a cancelled or rectifying invoice takes no payments';
  end if;
  v_left := app.invoicing_balance(v_invoice.id) - app.invoicing_amount_paid(v_invoice.id);
  if new.kind = 'payment' and v_left < 0 then
    raise exception using errcode = '23514', constraint = 'invoicing_payments_over_due',
      message = 'a payment cannot exceed what is still due';
  end if;
  if new.kind = 'refund' and v_left > 0 then
    raise exception using errcode = '23514', constraint = 'invoicing_payments_over_refund',
      message = 'a refund cannot exceed what is to be given back';
  end if;
  return null;
end
$$;
