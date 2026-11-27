-- Module invoicing (stage 6a): invoices and their lines, and the counters that number them. Both
-- model tables follow the module table recipe (modules/README.md): RLS through app.can, no hard
-- delete, housekeeping columns and audit through app.enable_audit, a `custom` JSONB with one GIN
-- index (DIRECTRICES 2.3, 3.3, 3.4, 11.1). Drafts are soft-deleted; issued invoices never.
--
-- Money is integer cents (EUR), quantities numeric(12,3) (3.2). A line stores its net and tax
-- amounts, computed by the sales module's totals (shared through modules/sales/api.ts); the
-- invoice's totals are the sums of its active lines, so they cannot drift.
--
-- Rules the definitions cannot express are guards here, so the web UI, MCP and REST meet the same
-- ones (each refusal names its constraint, mapped to a message by the model definitions):
-- - numbering (DIRECTRICES 9.2): a draft has no number; issuing takes the series' counter row FOR
--   UPDATE in the issuing transaction and gives the next number (`F2026-0001`), so numbers are
--   consecutive per series and year with no gaps — a failed issue rolls the increment back — and
--   never repeat. The series comes from Settings (the first active ordinary one);
-- - issuing needs the `invoicing_issue` capability and at least one line; it sets the issue date
--   (today, Europe/Madrid), the due date (+ payment terms days) and snapshots the customer's tax
--   data (name, NIF/CIF, address — 9.3);
-- - an issued invoice is locked (9.2, 3.6): no column changes — custom fields, soft delete and
--   undo included — and its lines no longer change. Stage 6b opens issued -> paid (payments) and
--   the rectifying invoice;
-- - an invoice made from an order: one per order, from a confirmed or (partially) delivered order,
--   for that order's customer.

-- Counters ----------------------------------------------------------------------------------------

-- One row per series code and year: the last number given. Written only by the invoices' guard
-- (SECURITY DEFINER); readers of invoices may see them.
create table app.invoicing_series_counters (
  series text not null check (series ~ '^[A-Z][A-Z0-9]{0,3}$'),
  year integer not null check (year between 2000 and 9999),
  last_number integer not null default 0 check (last_number >= 0),
  primary key (series, year)
);

alter table app.invoicing_series_counters enable row level security;
grant select on app.invoicing_series_counters to authenticated;

create policy invoicing_series_counters_select on app.invoicing_series_counters
  for select to authenticated
  using ((select app.can('invoicing.invoice', 'read')));

-- Invoices ----------------------------------------------------------------------------------------

create table app.invoicing_invoices (
  id uuid primary key default gen_random_uuid(),
  -- How people name it: its number once issued; a draft has a short neutral one ("#3F2A9C1B").
  reference text not null check (char_length(reference) between 1 and 40),
  -- The series code (Settings), set when the invoice is issued.
  series text check (series ~ '^[A-Z][A-Z0-9]{0,3}$'),
  -- Assigned on issue only: the series' prefix with the year, then the number.
  number text check (char_length(number) between 1 and 40),
  number_year integer,
  number_seq integer check (number_seq > 0),
  customer_id uuid not null references app.crm_contacts (id),
  -- The order it was made from (none for a manual invoice).
  order_id uuid references app.sales_orders (id),
  status text not null default 'draft' check (status in ('draft', 'issued', 'paid', 'cancelled')),
  payment_terms_days integer not null default 30 constraint invoicing_invoices_payment_terms
    check (payment_terms_days between 0 and 365),
  issue_date date,
  due_date date,
  issued_at timestamptz,
  -- The customer's tax data when the invoice was issued (DIRECTRICES 9.3).
  bill_name text check (char_length(bill_name) <= 200),
  bill_tax_id text check (char_length(bill_tax_id) <= 20),
  bill_address text check (char_length(bill_address) <= 600),
  currency text not null default 'EUR' check (currency ~ '^[A-Z]{3}$'),
  notes text check (char_length(notes) <= 5000),
  custom jsonb not null default '{}'::jsonb,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  constraint invoicing_invoices_number_unique unique (series, number_year, number_seq),
  -- Drafts have no number; every other status has one.
  constraint invoicing_invoices_numbered check ((status = 'draft') = (number is null)),
  constraint invoicing_invoices_dates
    check (status = 'draft' or (issue_date is not null and due_date >= issue_date))
);

create index invoicing_invoices_custom_gin on app.invoicing_invoices
  using gin (custom jsonb_path_ops);
create unique index invoicing_invoices_number_text on app.invoicing_invoices (number)
  where number is not null;
-- One invoice per order (a deleted draft frees it).
create unique index invoicing_invoices_one_per_order on app.invoicing_invoices (order_id)
  where order_id is not null and deleted_at is null;
create index invoicing_invoices_reference_idx on app.invoicing_invoices (reference);
create index invoicing_invoices_customer_idx on app.invoicing_invoices (customer_id);
create index invoicing_invoices_status_idx on app.invoicing_invoices (status);

alter table app.invoicing_invoices enable row level security;
grant select, insert, update on app.invoicing_invoices to authenticated;

create policy invoicing_invoices_select on app.invoicing_invoices
  for select to authenticated
  using ((select app.can('invoicing.invoice', 'read')));
create policy invoicing_invoices_insert on app.invoicing_invoices
  for insert to authenticated
  with check ((select app.can('invoicing.invoice', 'write')));
create policy invoicing_invoices_update on app.invoicing_invoices
  for update to authenticated
  using ((select app.can('invoicing.invoice', 'write')))
  with check ((select app.can('invoicing.invoice', 'write')));

select app.enable_audit('app.invoicing_invoices', 'invoicing.invoice');
select app.enable_soft_delete_guard('app.invoicing_invoices', 'invoicing.invoice');

-- Lines -------------------------------------------------------------------------------------------

create table app.invoicing_invoice_lines (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references app.invoicing_invoices (id),
  -- Order of the lines on the document; the guard gives a new line the next one.
  position integer not null default 0,
  -- The order line it was invoiced from, if any.
  order_line_id uuid references app.sales_order_lines (id),
  product_id uuid references app.inventory_products (id),
  description text not null check (char_length(btrim(description)) between 1 and 1000),
  quantity numeric(12, 3) not null constraint invoicing_invoice_lines_quantity
    check (quantity > 0),
  unit_price bigint not null constraint invoicing_invoice_lines_price
    check (unit_price between 0 and 99999999999),
  discount numeric(5, 2) not null default 0 constraint invoicing_invoice_lines_discount
    check (discount between 0 and 100),
  tax_rate_id text not null check (char_length(tax_rate_id) between 1 and 40),
  tax_rate_bp integer not null check (tax_rate_bp between 0 and 10000),
  amount_net bigint not null check (amount_net between 0 and 99999999999),
  amount_tax bigint not null check (amount_tax between 0 and 99999999999),
  custom jsonb not null default '{}'::jsonb,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid
);

create index invoicing_invoice_lines_custom_gin on app.invoicing_invoice_lines
  using gin (custom jsonb_path_ops);
create index invoicing_invoice_lines_invoice_idx on app.invoicing_invoice_lines
  (invoice_id, position);

alter table app.invoicing_invoice_lines enable row level security;
grant select, insert, update on app.invoicing_invoice_lines to authenticated;

create policy invoicing_invoice_lines_select on app.invoicing_invoice_lines
  for select to authenticated
  using ((select app.can('invoicing.invoice_line', 'read')));
create policy invoicing_invoice_lines_insert on app.invoicing_invoice_lines
  for insert to authenticated
  with check ((select app.can('invoicing.invoice_line', 'write')));
create policy invoicing_invoice_lines_update on app.invoicing_invoice_lines
  for update to authenticated
  using ((select app.can('invoicing.invoice_line', 'write')))
  with check ((select app.can('invoicing.invoice_line', 'write')));

select app.enable_audit('app.invoicing_invoice_lines', 'invoicing.invoice_line');
select app.enable_soft_delete_guard('app.invoicing_invoice_lines', 'invoicing.invoice_line');

-- Guards ------------------------------------------------------------------------------------------

-- The number a series gives `p_seq` in `p_year`: "F{YYYY}-" with padding 4 -> F2026-0001 (as
-- core/settings/rules.ts formatInvoiceNumber; never truncated past the padding).
create function app.invoicing_format_number(p_prefix text, p_padding integer, p_year integer,
  p_seq integer)
returns text
language sql
immutable
set search_path = ''
as $$
  select replace(replace(p_prefix, '{YYYY}', lpad(p_year::text, 4, '0')), '{YY}',
      lpad((p_year % 100)::text, 2, '0'))
    || case when char_length(p_seq::text) >= p_padding then p_seq::text
      else lpad(p_seq::text, p_padding, '0') end
$$;

revoke execute on function app.invoicing_format_number(text, integer, integer, integer) from public;

-- Reads the settings, the contacts, the orders, the lines and the counters as the owner: the rules
-- hold whatever the writer may read. System jobs (seed) are exempt from the workflow checks, never
-- from the lock of an issued invoice.
create function app.invoicing_invoices_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_system boolean := app.actor_type() = 'system';
  -- What may still change on an issued invoice (stage 6b adds the payment fields).
  v_open text[] := array['updated_at', 'updated_by'];
  v_series jsonb;
  v_date date;
  v_year integer;
  v_seq integer;
  v_number text;
  v_contact app.crm_contacts;
  v_order app.sales_orders;
begin
  if tg_op = 'UPDATE' and old.status <> 'draft' then
    if (to_jsonb(new) - v_open) is distinct from (to_jsonb(old) - v_open) then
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
      new.currency := coalesce(
        (select s.currency from app.core_settings s where s.singleton), new.currency
      );
    end if;
  elsif not v_system then
    if new.order_id is distinct from old.order_id then
      raise exception using errcode = '23514', constraint = 'invoicing_invoices_order_fixed',
        message = 'an invoice stays on its order';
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

    -- The series: the one asked for, else the first active ordinary series of Settings.
    select e.item into v_series
    from app.core_settings s, jsonb_array_elements(s.invoice_series) with ordinality as e(item, pos)
    where s.singleton
      and (e.item ->> 'active')::boolean and not (e.item ->> 'rectifying')::boolean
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
  end if;
  return new;
end
$$;

revoke execute on function app.invoicing_invoices_guard() from public;

create trigger invoicing_invoices_guard
  before insert or update on app.invoicing_invoices
  for each row execute function app.invoicing_invoices_guard();

-- Lines change only while their invoice is a draft — for everyone, system jobs included — and
-- stay on it; a line's tax rate is one of the company's, with its rate (9.1).
create function app.invoicing_invoice_lines_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status text;
begin
  if tg_op = 'UPDATE' and new.invoice_id is distinct from old.invoice_id then
    raise exception using errcode = '23514', constraint = 'invoicing_invoice_lines_invoice_fixed',
      message = 'a line stays on its invoice';
  end if;
  -- The invoice row is locked: a line and the issue of its invoice never interleave.
  select i.status into v_status
  from app.invoicing_invoices i where i.id = new.invoice_id for share;
  if v_status is distinct from 'draft' then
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
  if tg_op = 'INSERT' and new.position = 0 then
    select coalesce(max(l.position), 0) + 1 into new.position
    from app.invoicing_invoice_lines l
    where l.invoice_id = new.invoice_id;
  end if;
  return new;
end
$$;

revoke execute on function app.invoicing_invoice_lines_guard() from public;

create trigger invoicing_invoice_lines_guard
  before insert or update on app.invoicing_invoice_lines
  for each row execute function app.invoicing_invoice_lines_guard();

-- Totals, names and the order lock -----------------------------------------------------------------

-- Sums of the invoice's active lines as the caller may read them (integer cents).
create function app.invoicing_invoice_net(p_invoice uuid)
returns bigint
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(sum(l.amount_net), 0)::bigint
  from app.invoicing_invoice_lines l
  where l.invoice_id = p_invoice and l.deleted_at is null
$$;

create function app.invoicing_invoice_tax(p_invoice uuid)
returns bigint
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(sum(l.amount_tax), 0)::bigint
  from app.invoicing_invoice_lines l
  where l.invoice_id = p_invoice and l.deleted_at is null
$$;

create function app.invoicing_invoice_total(p_invoice uuid)
returns bigint
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(sum(l.amount_net + l.amount_tax), 0)::bigint
  from app.invoicing_invoice_lines l
  where l.invoice_id = p_invoice and l.deleted_at is null
$$;

-- The customer's name, for the search box and the command palette (read as the caller).
create function app.invoicing_customer_name(p_contact uuid)
returns text
language sql
stable
security invoker
set search_path = ''
as $$
  select c.name from app.crm_contacts c where c.id = p_contact
$$;

-- The invoice of an order, whoever asks (the lock of the order must hold even for people who do
-- not read invoices): its number, '' for a draft, or null when there is none.
create function app.invoicing_order_invoice(p_order uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(i.number, '') from app.invoicing_invoices i
  where i.order_id = p_order and i.deleted_at is null
  limit 1
$$;

revoke execute on function app.invoicing_invoice_net(uuid) from public;
revoke execute on function app.invoicing_invoice_tax(uuid) from public;
revoke execute on function app.invoicing_invoice_total(uuid) from public;
revoke execute on function app.invoicing_customer_name(uuid) from public;
revoke execute on function app.invoicing_order_invoice(uuid) from public;
grant execute on function app.invoicing_invoice_net(uuid) to authenticated;
grant execute on function app.invoicing_invoice_tax(uuid) to authenticated;
grant execute on function app.invoicing_invoice_total(uuid) to authenticated;
grant execute on function app.invoicing_customer_name(uuid) to authenticated;
grant execute on function app.invoicing_order_invoice(uuid) to authenticated;
