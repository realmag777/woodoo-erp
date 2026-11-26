-- Module sales (stage 5a): quotations and orders — one document in different statuses — and their
-- lines. Both tables follow the module table recipe (modules/README.md): RLS through app.can, no
-- hard delete, housekeeping columns and audit through app.enable_audit, a `custom` JSONB with one
-- GIN index (DIRECTRICES 2.3, 3.3, 3.4, 11.1). Orders are never deleted: they are cancelled (a
-- status); lines are soft-deleted.
--
-- Money is integer cents in the company's currency (EUR), quantities numeric(12,3) (3.2). A line
-- stores its net and tax amounts, computed by the module's totals (modules/sales/lib/totals.ts:
-- integer arithmetic, rounding half up per line, discount before tax); the order's totals are
-- the sums of its active lines (app.sales_order_net / _tax / _total), so they cannot drift.
--
-- Rules the definitions cannot express are guards here, so the web UI, MCP and REST meet the
-- same ones; each refusal names its constraint, which the model definitions map to a message:
-- - the number `P2026-0001` is assigned at creation, per year, consecutive, without gaps (a
--   transaction lock per year; a rolled-back insert leaves no hole), and never changes;
-- - a new order is a draft; the status moves draft -> sent -> confirmed, any of them -> cancelled
--   (an undo writes back what the audit log recorded, with the module's undo rules);
-- - an order is confirmed only with at least one line;
-- - lines change only while the order is a draft or sent;
-- - a line's tax rate is one of the company's, with its rate (Settings, 9.1); its product an
--   active one; the customer an active contact; the salesperson a person who reads orders.

insert into app.core_operation_kinds (kind, module_id) values ('sales_confirm', 'sales');

-- People who may be an order's salesperson: active, with read on orders.
create function app.sales_person_allowed(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from app.core_profiles p
    join app.core_role_permissions rp on rp.role = p.role and rp.subject = 'sales.order'
    where p.user_id = p_user and p.is_active and app.level_rank(rp.level) >= 1
  )
$$;

-- Called only by the guard below (SECURITY DEFINER, owned by the migration owner): nobody else.
revoke execute on function app.sales_person_allowed(uuid) from public;

-- The status machine of the web UI, MCP and REST (mirrored by modules/sales/lib/status.ts).
create function app.sales_order_transition_allowed(p_from text, p_to text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select (p_from, p_to) in (
    ('draft', 'sent'), ('draft', 'confirmed'), ('draft', 'cancelled'),
    ('sent', 'confirmed'), ('sent', 'cancelled'),
    ('confirmed', 'cancelled')
  )
$$;

-- Called only by the guard below.
revoke execute on function app.sales_order_transition_allowed(text, text) from public;

-- Orders ------------------------------------------------------------------------------------------

create table app.sales_orders (
  id uuid primary key default gen_random_uuid(),
  -- Assigned by the guard at creation: P<year>-<4 digits or more>.
  number text not null check (number ~ '^P[0-9]{4}-[0-9]{4,}$'),
  number_year integer not null,
  number_seq integer not null check (number_seq > 0),
  customer_id uuid not null references app.crm_contacts (id),
  status text not null default 'draft' check (
    status in ('draft', 'sent', 'confirmed', 'partially_delivered', 'delivered', 'cancelled')
  ),
  quotation_date date not null default (now() at time zone 'Europe/Madrid')::date,
  valid_until date,
  confirmed_at timestamptz,
  salesperson_id uuid,
  currency text not null default 'EUR' check (currency ~ '^[A-Z]{3}$'),
  notes text check (char_length(notes) <= 5000),
  custom jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  constraint sales_orders_number_unique unique (number_year, number_seq),
  constraint sales_orders_valid_until check (valid_until is null or valid_until >= quotation_date)
);

create index sales_orders_custom_gin on app.sales_orders using gin (custom jsonb_path_ops);
create index sales_orders_customer_idx on app.sales_orders (customer_id);
create index sales_orders_status_idx on app.sales_orders (status);
create index sales_orders_date_idx on app.sales_orders (quotation_date, id);

alter table app.sales_orders enable row level security;
grant select, insert, update on app.sales_orders to authenticated;

create policy sales_orders_select on app.sales_orders
  for select to authenticated
  using ((select app.can('sales.order', 'read')));
create policy sales_orders_insert on app.sales_orders
  for insert to authenticated
  with check ((select app.can('sales.order', 'write')));
create policy sales_orders_update on app.sales_orders
  for update to authenticated
  using ((select app.can('sales.order', 'write')))
  with check ((select app.can('sales.order', 'write')));

select app.enable_audit('app.sales_orders', 'sales.order');

-- Lines -------------------------------------------------------------------------------------------

create table app.sales_order_lines (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references app.sales_orders (id),
  -- Order of the lines on the document; the guard gives a new line the next one.
  position integer not null default 0,
  -- A product of the catalogue, or none (a free-text line).
  product_id uuid references app.inventory_products (id),
  description text not null check (char_length(btrim(description)) between 1 and 1000),
  quantity numeric(12, 3) not null constraint sales_order_lines_quantity check (quantity > 0),
  unit_price bigint not null constraint sales_order_lines_price
    check (unit_price between 0 and 99999999999),
  -- Percent with two decimals, applied before tax.
  discount numeric(5, 2) not null default 0 constraint sales_order_lines_discount
    check (discount between 0 and 100),
  -- One of the company's tax rates, with its rate when the line was written (basis points).
  tax_rate_id text not null check (char_length(tax_rate_id) between 1 and 40),
  tax_rate_bp integer not null check (tax_rate_bp between 0 and 10000),
  -- Computed by the module's totals when the line is written (integer cents).
  amount_net bigint not null check (amount_net between 0 and 99999999999),
  amount_tax bigint not null check (amount_tax between 0 and 99999999999),
  custom jsonb not null default '{}'::jsonb,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid
);

create index sales_order_lines_custom_gin on app.sales_order_lines
  using gin (custom jsonb_path_ops);
create index sales_order_lines_order_idx on app.sales_order_lines (order_id, position);
create index sales_order_lines_product_idx on app.sales_order_lines (product_id)
  where product_id is not null;

alter table app.sales_order_lines enable row level security;
grant select, insert, update on app.sales_order_lines to authenticated;

create policy sales_order_lines_select on app.sales_order_lines
  for select to authenticated
  using ((select app.can('sales.order_line', 'read')));
create policy sales_order_lines_insert on app.sales_order_lines
  for insert to authenticated
  with check ((select app.can('sales.order_line', 'write')));
create policy sales_order_lines_update on app.sales_order_lines
  for update to authenticated
  using ((select app.can('sales.order_line', 'write')))
  with check ((select app.can('sales.order_line', 'write')));

select app.enable_audit('app.sales_order_lines', 'sales.order_line');
select app.enable_soft_delete_guard('app.sales_order_lines', 'sales.order_line');

-- Guards ------------------------------------------------------------------------------------------

-- Reads the settings, the contacts, the lines and the operations as the owner: the rules hold
-- whatever the writer may read. System jobs (seed) are exempt from the workflow rules.
create function app.sales_orders_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_system boolean := app.actor_type() = 'system';
  v_undo boolean;
  v_year integer;
  v_seq integer;
begin
  if tg_op = 'INSERT' then
    if new.number is not null and not v_system then
      raise exception using errcode = '23514', constraint = 'sales_orders_number_fixed',
        message = 'the number of an order is assigned at creation';
    end if;
    if new.number is null then
      v_year := extract(year from (now() at time zone 'Europe/Madrid'))::integer;
      -- One numbering at a time per year (until the transaction ends): consecutive, no gaps.
      perform pg_advisory_xact_lock(hashtextextended('sales.order.number:' || v_year, 0));
      select coalesce(max(o.number_seq), 0) + 1 into v_seq
      from app.sales_orders o
      where o.number_year = v_year;
      new.number_year := v_year;
      new.number_seq := v_seq;
      new.number := 'P' || v_year || '-'
        || case when v_seq < 10000 then lpad(v_seq::text, 4, '0') else v_seq::text end;
    end if;
    if not v_system then
      if new.status <> 'draft' then
        raise exception using errcode = '23514', constraint = 'sales_orders_status_transition',
          message = 'a new order is a draft';
      end if;
      new.confirmed_at := null;
      new.currency := coalesce(
        (select s.currency from app.core_settings s where s.singleton), new.currency
      );
      new.salesperson_id := coalesce(new.salesperson_id, auth.uid());
    end if;
    new.quotation_date := coalesce(new.quotation_date, (now() at time zone 'Europe/Madrid')::date);
  else
    if new.number is distinct from old.number or new.number_year is distinct from old.number_year
      or new.number_seq is distinct from old.number_seq
    then
      raise exception using errcode = '23514', constraint = 'sales_orders_number_fixed',
        message = 'the number of an order never changes';
    end if;
    -- Cleared in a form: the date stays.
    new.quotation_date := coalesce(new.quotation_date, old.quotation_date);
    if new.status is distinct from old.status and not v_system then
      v_undo := exists (
        select 1 from app.core_operations o
        where o.id = app.current_operation_id() and o.kind = 'undo'
      );
      if not v_undo then
        if not app.sales_order_transition_allowed(old.status, new.status) then
          raise exception using errcode = '23514', constraint = 'sales_orders_status_transition',
            message = 'this status change is not allowed';
        end if;
        if new.status = 'confirmed' then
          if not exists (
            select 1 from app.sales_order_lines l
            where l.order_id = new.id and l.deleted_at is null
          ) then
            raise exception using errcode = '23514', constraint = 'sales_orders_no_lines',
              message = 'an order needs at least one line to be confirmed';
          end if;
          new.confirmed_at := now();
        end if;
      end if;
    end if;
  end if;
  if (tg_op = 'INSERT' or new.customer_id is distinct from old.customer_id)
    and not exists (
      select 1 from app.crm_contacts c where c.id = new.customer_id and c.deleted_at is null
    )
  then
    raise exception using errcode = '23514', constraint = 'sales_orders_customer_inactive',
      message = 'the customer of an order must be an active contact';
  end if;
  if new.salesperson_id is not null
    and (tg_op = 'INSERT' or new.salesperson_id is distinct from old.salesperson_id)
    and not v_system
    and not app.sales_person_allowed(new.salesperson_id)
  then
    raise exception using errcode = '23514', constraint = 'sales_orders_salesperson_invalid',
      message = 'the salesperson must be an active person who reads orders';
  end if;
  return new;
end
$$;

revoke execute on function app.sales_orders_guard() from public;

create trigger sales_orders_guard
  before insert or update on app.sales_orders
  for each row execute function app.sales_orders_guard();

create function app.sales_order_lines_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status text;
begin
  if app.actor_type() <> 'system' then
    if tg_op = 'UPDATE' and new.order_id is distinct from old.order_id then
      raise exception using errcode = '23514', constraint = 'sales_order_lines_order_fixed',
        message = 'a line stays on its order';
    end if;
    select o.status into v_status from app.sales_orders o where o.id = new.order_id;
    if v_status is null or v_status not in ('draft', 'sent') then
      raise exception using errcode = '23514', constraint = 'sales_order_lines_locked',
        message = 'lines change only while the order is a draft or sent';
    end if;
    if new.tax_rate_id is not null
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
      raise exception using errcode = '23514', constraint = 'sales_order_lines_tax_rate',
        message = 'the tax rate must be one of the company''s, with its rate';
    end if;
    if new.product_id is not null
      and (tg_op = 'INSERT' or new.product_id is distinct from old.product_id)
      and not exists (
        select 1 from app.inventory_products p
        where p.id = new.product_id and p.deleted_at is null and p.active
      )
    then
      raise exception using errcode = '23514', constraint = 'sales_order_lines_product',
        message = 'the product of a line must be an active product';
    end if;
  end if;
  if tg_op = 'INSERT' and new.position = 0 then
    select coalesce(max(l.position), 0) + 1 into new.position
    from app.sales_order_lines l
    where l.order_id = new.order_id;
  end if;
  return new;
end
$$;

revoke execute on function app.sales_order_lines_guard() from public;

create trigger sales_order_lines_guard
  before insert or update on app.sales_order_lines
  for each row execute function app.sales_order_lines_guard();

-- Totals and names for the order model's read-only fields -----------------------------------------

-- Sums of the order's active lines as the caller may read them (integer cents).
create function app.sales_order_net(p_order uuid)
returns bigint
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(sum(l.amount_net), 0)::bigint
  from app.sales_order_lines l
  where l.order_id = p_order and l.deleted_at is null
$$;

create function app.sales_order_tax(p_order uuid)
returns bigint
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(sum(l.amount_tax), 0)::bigint
  from app.sales_order_lines l
  where l.order_id = p_order and l.deleted_at is null
$$;

create function app.sales_order_total(p_order uuid)
returns bigint
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(sum(l.amount_net + l.amount_tax), 0)::bigint
  from app.sales_order_lines l
  where l.order_id = p_order and l.deleted_at is null
$$;

-- The customer's name, for the search box and the command palette (read as the caller).
create function app.sales_customer_name(p_contact uuid)
returns text
language sql
stable
security invoker
set search_path = ''
as $$
  select c.name from app.crm_contacts c where c.id = p_contact
$$;

revoke execute on function app.sales_order_net(uuid) from public;
revoke execute on function app.sales_order_tax(uuid) from public;
revoke execute on function app.sales_order_total(uuid) from public;
revoke execute on function app.sales_customer_name(uuid) from public;
grant execute on function app.sales_order_net(uuid) to authenticated;
grant execute on function app.sales_order_tax(uuid) to authenticated;
grant execute on function app.sales_order_total(uuid) to authenticated;
grant execute on function app.sales_customer_name(uuid) to authenticated;
