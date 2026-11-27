-- Module invoicing (stage 6b): payments, the computed paid / overdue state, rectifying invoices, and
-- the two carry-overs of the 6a review (a draft made from an order keeps its customer; the
-- company's tax data is snapshotted on issue). The new payments table follows the module table
-- recipe (modules/README.md): RLS through app.can, no hard delete, audit, a `custom` JSONB with one
-- GIN index (DIRECTRICES 2.3, 3.3, 3.4, 11.1).
--
-- - Payment state is computed when read, never stored: an issued invoice is "paid" once its
--   payments cover what is due (its total, less what rectifying invoices took back), "overdue"
--   while unpaid after its due date (Europe/Madrid). So registering or undoing a payment writes
--   only the payment, and the 6a lock of an issued invoice stays as it was — the one change it now
--   lets through is issued -> cancelled, when issued rectifying invoices bring it to zero.
-- - A payment goes on an issued ordinary invoice only (not a draft, not a cancelled or rectifying
--   one) and never beyond what is still due: an overpayment is refused, not kept as a credit.
--   Payments of one invoice are serialised on its row.
-- - A rectifying invoice copies an issued invoice with negative quantities, for the same customer,
--   with a reason; one per invoice. Its lines change while it is a draft; issuing it numbers it in
--   the rectifying series (its own counter, gap-free as in 6a) and, when the original then adds up
--   to zero, cancels the original. It never takes back more than the original.

-- Statuses: "paid" and "overdue" are computed, so the column keeps draft, issued, cancelled.
alter table app.invoicing_invoices drop constraint invoicing_invoices_status_check;
alter table app.invoicing_invoices add constraint invoicing_invoices_status_check
  check (status in ('draft', 'issued', 'cancelled'));

alter table app.invoicing_invoices
  add column kind text not null default 'normal' check (kind in ('normal', 'rectifying')),
  -- The invoice a rectifying invoice corrects, and why.
  add column rectifies_id uuid references app.invoicing_invoices (id),
  add column rectify_reason text check (char_length(rectify_reason) <= 500),
  -- The company's tax data when the invoice was issued (DIRECTRICES 9.3; 6a review).
  add column company_name text check (char_length(company_name) <= 200),
  add column company_legal_name text check (char_length(company_legal_name) <= 200),
  add column company_tax_id text check (char_length(company_tax_id) <= 20),
  add column company_address text check (char_length(company_address) <= 600),
  add constraint invoicing_invoices_rectifying
    check ((kind = 'rectifying') = (rectifies_id is not null)),
  add constraint invoicing_invoices_reason
    check (kind = 'normal' or char_length(btrim(coalesce(rectify_reason, ''))) between 1 and 500);

-- One rectifying invoice per invoice (a deleted draft frees it).
create unique index invoicing_invoices_one_rectifying on app.invoicing_invoices (rectifies_id)
  where rectifies_id is not null and deleted_at is null;

-- Lines of a rectifying invoice are negative: the sign follows the invoice (the guard below).
alter table app.invoicing_invoice_lines drop constraint invoicing_invoice_lines_quantity;
alter table app.invoicing_invoice_lines add constraint invoicing_invoice_lines_quantity
  check (quantity <> 0);
alter table app.invoicing_invoice_lines drop constraint invoicing_invoice_lines_amount_net_check;
alter table app.invoicing_invoice_lines drop constraint invoicing_invoice_lines_amount_tax_check;
alter table app.invoicing_invoice_lines add constraint invoicing_invoice_lines_amount_net_check
  check (amount_net between -99999999999 and 99999999999);
alter table app.invoicing_invoice_lines add constraint invoicing_invoice_lines_amount_tax_check
  check (amount_tax between -99999999999 and 99999999999);

-- Payments ----------------------------------------------------------------------------------------

create table app.invoicing_payments (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references app.invoicing_invoices (id),
  payment_date date not null default (now() at time zone 'Europe/Madrid')::date,
  amount bigint not null constraint invoicing_payments_amount
    check (amount between 1 and 99999999999),
  method text not null check (method in ('transfer', 'card', 'cash', 'direct_debit')),
  reference text check (char_length(reference) <= 100),
  custom jsonb not null default '{}'::jsonb,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid
);

create index invoicing_payments_custom_gin on app.invoicing_payments
  using gin (custom jsonb_path_ops);
create index invoicing_payments_invoice_idx on app.invoicing_payments (invoice_id);

alter table app.invoicing_payments enable row level security;
grant select, insert, update on app.invoicing_payments to authenticated;

create policy invoicing_payments_select on app.invoicing_payments
  for select to authenticated
  using ((select app.can('invoicing.payment', 'read')));
create policy invoicing_payments_insert on app.invoicing_payments
  for insert to authenticated
  with check ((select app.can('invoicing.payment', 'write')));
create policy invoicing_payments_update on app.invoicing_payments
  for update to authenticated
  using ((select app.can('invoicing.payment', 'write')))
  with check ((select app.can('invoicing.payment', 'write')));

select app.enable_audit('app.invoicing_payments', 'invoicing.payment');
select app.enable_soft_delete_guard('app.invoicing_payments', 'invoicing.payment');

-- Amounts and state, as the caller may read them --------------------------------------------------

-- What an invoice adds up to with the issued rectifying invoices that correct it.
create function app.invoicing_balance(p_invoice uuid)
returns bigint
language sql
stable
security invoker
set search_path = ''
as $$
  select app.invoicing_invoice_total(p_invoice) + coalesce((
    select sum(app.invoicing_invoice_total(r.id)) from app.invoicing_invoices r
    where r.rectifies_id = p_invoice and r.status = 'issued' and r.deleted_at is null
  ), 0)::bigint
$$;

create function app.invoicing_amount_paid(p_invoice uuid)
returns bigint
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(sum(p.amount), 0)::bigint from app.invoicing_payments p
  where p.invoice_id = p_invoice and p.deleted_at is null
$$;

-- What is still to be paid: an issued ordinary invoice's balance less its payments; a draft's
-- total; nothing for a cancelled or a rectifying invoice.
create function app.invoicing_amount_due(p_invoice uuid)
returns bigint
language sql
stable
security invoker
set search_path = ''
as $$
  select case
    when i.status = 'draft' then app.invoicing_invoice_total(i.id)
    when i.status = 'cancelled' or i.kind = 'rectifying' then 0
    else app.invoicing_balance(i.id) - app.invoicing_amount_paid(i.id)
  end::bigint
  from app.invoicing_invoices i where i.id = p_invoice
$$;

-- The state people see: draft, issued (unpaid), paid, overdue (unpaid after its due date) or
-- cancelled. Computed at read time (Simplifications: no job).
create function app.invoicing_state(p_invoice uuid)
returns text
language sql
stable
security invoker
set search_path = ''
as $$
  select case
    when i.status in ('draft', 'cancelled') then i.status
    when i.kind = 'rectifying' then 'issued'
    when app.invoicing_amount_due(i.id) <= 0 then 'paid'
    when i.due_date < (now() at time zone 'Europe/Madrid')::date then 'overdue'
    else 'issued'
  end
  from app.invoicing_invoices i where i.id = p_invoice
$$;

revoke execute on function app.invoicing_balance(uuid) from public;
revoke execute on function app.invoicing_amount_paid(uuid) from public;
revoke execute on function app.invoicing_amount_due(uuid) from public;
revoke execute on function app.invoicing_state(uuid) from public;
grant execute on function app.invoicing_balance(uuid) to authenticated;
grant execute on function app.invoicing_amount_paid(uuid) to authenticated;
grant execute on function app.invoicing_amount_due(uuid) to authenticated;
grant execute on function app.invoicing_state(uuid) to authenticated;

-- Guards ------------------------------------------------------------------------------------------

-- The invoices' guard of 20261206130000_invoicing_schema.sql, with rectifying invoices, the
-- customer kept on a draft made from an order or correcting an invoice, the company's tax data on
-- issue, and the one change an issued invoice still takes: cancelled once rectified to zero.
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
          and app.invoicing_balance(old.id) = 0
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

  -- From an order: one invoice each, an order that may be invoiced, its own customer.
  if tg_op = 'INSERT' and new.order_id is not null and not v_system then
    select * into v_order from app.sales_orders o where o.id = new.order_id for share;
    if v_order.id is null
      or v_order.status not in ('confirmed', 'partially_delivered', 'delivered')
      or v_order.customer_id <> new.customer_id
    then
      raise exception using errcode = '23514', constraint = 'invoicing_invoices_order_status',
        message = 'an invoice comes from a confirmed order, for its customer';
    end if;
    if exists (
      select 1 from app.invoicing_invoices i
      where i.order_id = new.order_id and i.deleted_at is null
    ) then
      raise exception using errcode = '23514', constraint = 'invoicing_invoices_order_invoiced',
        message = 'this order already has an invoice';
    end if;
  end if;

  -- A rectifying invoice: of an issued ordinary invoice, for its customer, one per invoice.
  if tg_op = 'INSERT' and new.kind = 'rectifying' and not v_system then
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
      where i.rectifies_id = new.rectifies_id and i.deleted_at is null
    ) then
      raise exception using errcode = '23514', constraint = 'invoicing_invoices_already_rectified',
        message = 'this invoice already has a rectifying invoice';
    end if;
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
    -- A rectifying invoice takes something back, never more than what is left of the original.
    if new.kind = 'rectifying' then
      select * into v_original from app.invoicing_invoices i where i.id = new.rectifies_id for update;
      if v_original.status <> 'issued'
        or app.invoicing_invoice_total(new.id) >= 0
        or app.invoicing_balance(v_original.id) + app.invoicing_invoice_total(new.id) < 0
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
    new.issued_at := now();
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

revoke execute on function app.invoicing_invoices_guard() from public;

-- Once a rectifying invoice is issued and its original adds up to zero, the original is cancelled
-- (in the same operation: the issue of the rectifying invoice, which is never undone).
create function app.invoicing_invoices_rectified()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.kind = 'rectifying' and old.status = 'draft' and new.status = 'issued'
    and app.invoicing_balance(new.rectifies_id) = 0
  then
    update app.invoicing_invoices set status = 'cancelled'
    where id = new.rectifies_id and status = 'issued';
  end if;
  return null;
end
$$;

revoke execute on function app.invoicing_invoices_rectified() from public;

create trigger invoicing_invoices_rectified
  after update on app.invoicing_invoices
  for each row execute function app.invoicing_invoices_rectified();

-- The sign of a line follows its invoice: positive on an ordinary invoice, negative on a
-- rectifying one (quantity and amounts). Checked AFTER the row is written, so a person without
-- write gets the row policy's refusal first.
create function app.invoicing_invoice_lines_sign()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_kind text;
begin
  if new.deleted_at is not null then
    return null;
  end if;
  select i.kind into v_kind from app.invoicing_invoices i where i.id = new.invoice_id;
  if (v_kind = 'rectifying') <> (new.quantity < 0)
    or (v_kind = 'rectifying' and (new.amount_net > 0 or new.amount_tax > 0))
    or (v_kind = 'normal' and (new.amount_net < 0 or new.amount_tax < 0))
  then
    raise exception using errcode = '23514', constraint = 'invoicing_invoice_lines_sign',
      message = 'lines of a rectifying invoice are negative, the others positive';
  end if;
  return null;
end
$$;

revoke execute on function app.invoicing_invoice_lines_sign() from public;

create trigger invoicing_invoice_lines_sign
  after insert or update on app.invoicing_invoice_lines
  for each row execute function app.invoicing_invoice_lines_sign();

-- Payments: on an issued ordinary invoice, never beyond what is due. Checked AFTER the row is
-- written (after its row policy, so a person without write gets the policy's refusal first),
-- under the invoice's row lock: two payments of one invoice never both pass. A payment being
-- removed (an undo) is never refused. System jobs (the seed) are exempt.
create function app.invoicing_payments_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_invoice app.invoicing_invoices;
begin
  if app.actor_type() = 'system' then
    return null;
  end if;
  if tg_op = 'UPDATE' and new.invoice_id is distinct from old.invoice_id then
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
  if v_invoice.status <> 'issued' or v_invoice.kind <> 'normal'
    or v_invoice.deleted_at is not null
  then
    raise exception using errcode = '23514', constraint = 'invoicing_payments_closed',
      message = 'a cancelled or rectifying invoice takes no payments';
  end if;
  if app.invoicing_amount_due(v_invoice.id) < 0 then
    raise exception using errcode = '23514', constraint = 'invoicing_payments_over_due',
      message = 'a payment cannot exceed what is still due';
  end if;
  return null;
end
$$;

revoke execute on function app.invoicing_payments_guard() from public;

create trigger invoicing_payments_guard
  after insert or update on app.invoicing_payments
  for each row execute function app.invoicing_payments_guard();
