-- Module sales (stage 5b): delivery notes (albaranes) and the order's delivered statuses. Both new
-- tables follow the module table recipe (modules/README.md): RLS through app.can, no hard delete,
-- housekeeping columns and audit through app.enable_audit, a `custom` JSONB with one GIN index
-- (DIRECTRICES 2.3, 3.3, 3.4, 11.1). A delivery note is never deleted (it is cancelled while it is
-- a draft); its lines are soft-deleted only by the undo of their creation.
--
-- Rules the definitions cannot express (each refusal names its constraint):
-- - the number `A2026-0001` is assigned at creation, per year, consecutive, without gaps, and never
--   changes (as the orders' numbers);
-- - a delivery note comes from a confirmed or partially delivered order and stays on it; it is a
--   draft, then validated (stock leaves the warehouse: inventory's answer to
--   `sales.delivery.validated`) or cancelled while still a draft; a validated one is final;
-- - its lines are lines of that order, changed only while the note is a draft; once validated,
--   no order line is delivered beyond its quantity;
-- - validating moves the order to `partially_delivered` or `delivered` (a status the order may
--   reach only when its deliveries say so); a delivered order is not cancelled.
-- The checks that may refuse run AFTER the row is written (after its row policy), so a person
-- without write gets the policy's refusal first.
--
-- Carried over from 5a: the order lines' guard locks the order row (FOR SHARE), so a line saved
-- while the order is being confirmed waits for the confirmation and is then refused; a confirmation
-- waits for a line being saved and reserves it too.

-- The status machine: delivered statuses are reached only through deliveries (the guard checks
-- the order's delivery state); a partially delivered order may still be cancelled (what is still
-- reserved is released), a delivered one not (mirrored by modules/sales/lib/status.ts).
create or replace function app.sales_order_transition_allowed(p_from text, p_to text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select (p_from, p_to) in (
    ('draft', 'sent'), ('draft', 'confirmed'), ('draft', 'cancelled'),
    ('sent', 'confirmed'), ('sent', 'cancelled'),
    ('confirmed', 'cancelled'),
    ('confirmed', 'partially_delivered'), ('confirmed', 'delivered'),
    ('partially_delivered', 'delivered'), ('partially_delivered', 'cancelled')
  )
$$;

revoke execute on function app.sales_order_transition_allowed(text, text) from public;

-- Delivery notes ----------------------------------------------------------------------------------

create table app.sales_deliveries (
  id uuid primary key default gen_random_uuid(),
  -- Assigned by the guard at creation: A<year>-<4 digits or more>.
  number text not null check (number ~ '^A[0-9]{4}-[0-9]{4,}$'),
  number_year integer not null,
  number_seq integer not null check (number_seq > 0),
  order_id uuid not null references app.sales_orders (id),
  status text not null default 'draft' check (status in ('draft', 'validated', 'cancelled')),
  validated_at timestamptz,
  notes text check (char_length(notes) <= 5000),
  custom jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  constraint sales_deliveries_number_unique unique (number_year, number_seq)
);

create index sales_deliveries_custom_gin on app.sales_deliveries using gin (custom jsonb_path_ops);
create index sales_deliveries_order_idx on app.sales_deliveries (order_id);

alter table app.sales_deliveries enable row level security;
grant select, insert, update on app.sales_deliveries to authenticated;

create policy sales_deliveries_select on app.sales_deliveries
  for select to authenticated
  using ((select app.can('sales.delivery', 'read')));
create policy sales_deliveries_insert on app.sales_deliveries
  for insert to authenticated
  with check ((select app.can('sales.delivery', 'write')));
create policy sales_deliveries_update on app.sales_deliveries
  for update to authenticated
  using ((select app.can('sales.delivery', 'write')))
  with check ((select app.can('sales.delivery', 'write')));

select app.enable_audit('app.sales_deliveries', 'sales.delivery');

create table app.sales_delivery_lines (
  id uuid primary key default gen_random_uuid(),
  delivery_id uuid not null references app.sales_deliveries (id),
  order_line_id uuid not null references app.sales_order_lines (id),
  -- The order line's description when the note was made (what the document shows).
  description text not null check (char_length(btrim(description)) between 1 and 1000),
  quantity numeric(12, 3) not null constraint sales_delivery_lines_quantity check (quantity > 0),
  custom jsonb not null default '{}'::jsonb,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid
);

create index sales_delivery_lines_custom_gin on app.sales_delivery_lines
  using gin (custom jsonb_path_ops);
create index sales_delivery_lines_delivery_idx on app.sales_delivery_lines (delivery_id);
create index sales_delivery_lines_order_line_idx on app.sales_delivery_lines (order_line_id);

alter table app.sales_delivery_lines enable row level security;
grant select, insert, update on app.sales_delivery_lines to authenticated;

create policy sales_delivery_lines_select on app.sales_delivery_lines
  for select to authenticated
  using ((select app.can('sales.delivery_line', 'read')));
create policy sales_delivery_lines_insert on app.sales_delivery_lines
  for insert to authenticated
  with check ((select app.can('sales.delivery_line', 'write')));
create policy sales_delivery_lines_update on app.sales_delivery_lines
  for update to authenticated
  using ((select app.can('sales.delivery_line', 'write')))
  with check ((select app.can('sales.delivery_line', 'write')));

select app.enable_audit('app.sales_delivery_lines', 'sales.delivery_line');
select app.enable_soft_delete_guard('app.sales_delivery_lines', 'sales.delivery_line');

-- Delivery state of an order --------------------------------------------------------------------

-- What the order's validated delivery notes say: `delivered` when every active line is delivered
-- in full, `partially_delivered` when something is delivered, else null. Read as the owner.
create function app.sales_order_delivery_state(p_order uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  with lines as (
    select l.quantity,
      coalesce((
        select sum(dl.quantity) from app.sales_delivery_lines dl
        join app.sales_deliveries d on d.id = dl.delivery_id
        where dl.order_line_id = l.id and dl.deleted_at is null and d.status = 'validated'
      ), 0) as delivered
    from app.sales_order_lines l
    where l.order_id = p_order and l.deleted_at is null
  )
  select case
    when not exists (select 1 from lines where delivered > 0) then null
    when not exists (select 1 from lines where delivered < quantity) then 'delivered'
    else 'partially_delivered'
  end
$$;

revoke execute on function app.sales_order_delivery_state(uuid) from public;

-- Guards ------------------------------------------------------------------------------------------

-- Number and timestamps (never refuses: the checks are in the AFTER trigger below).
create function app.sales_deliveries_number()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_year integer;
  v_seq integer;
begin
  if tg_op = 'INSERT' then
    if new.number is not null and app.actor_type() <> 'system' then
      raise exception using errcode = '23514', constraint = 'sales_deliveries_fixed',
        message = 'the number of a delivery note is assigned at creation';
    end if;
    if new.number is null then
      v_year := extract(year from (now() at time zone 'Europe/Madrid'))::integer;
      perform pg_advisory_xact_lock(hashtextextended('sales.delivery.number:' || v_year, 0));
      select coalesce(max(d.number_seq), 0) + 1 into v_seq
      from app.sales_deliveries d
      where d.number_year = v_year;
      new.number_year := v_year;
      new.number_seq := v_seq;
      new.number := 'A' || v_year || '-'
        || case when v_seq < 10000 then lpad(v_seq::text, 4, '0') else v_seq::text end;
    end if;
  elsif new.status = 'validated' and old.status <> 'validated' and new.validated_at is null then
    new.validated_at := now();
  end if;
  return new;
end
$$;

revoke execute on function app.sales_deliveries_number() from public;

create trigger sales_deliveries_number
  before insert or update on app.sales_deliveries
  for each row execute function app.sales_deliveries_number();

create function app.sales_deliveries_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order_status text;
  v_state text;
  v_undo boolean;
begin
  if app.actor_type() = 'system' then
    return null;
  end if;
  v_undo := exists (
    select 1 from app.core_operations o
    where o.id = app.current_operation_id() and o.kind = 'undo'
  );
  -- The order row is locked for the rest of the transaction: one delivery state at a time.
  select o.status into v_order_status
  from app.sales_orders o where o.id = new.order_id for update;
  if tg_op = 'INSERT' then
    if new.status <> 'draft' then
      raise exception using errcode = '23514', constraint = 'sales_deliveries_status_transition',
        message = 'a new delivery note is a draft';
    end if;
    if v_order_status is null or v_order_status not in ('confirmed', 'partially_delivered') then
      raise exception using errcode = '23514', constraint = 'sales_deliveries_order_status',
        message = 'a delivery note comes from a confirmed order';
    end if;
    return null;
  end if;
  if new.number is distinct from old.number or new.number_year is distinct from old.number_year
    or new.number_seq is distinct from old.number_seq or new.order_id is distinct from old.order_id
  then
    raise exception using errcode = '23514', constraint = 'sales_deliveries_fixed',
      message = 'a delivery note keeps its number and its order';
  end if;
  if new.status is distinct from old.status and not v_undo then
    if (old.status, new.status) not in (('draft', 'validated'), ('draft', 'cancelled')) then
      raise exception using errcode = '23514', constraint = 'sales_deliveries_status_transition',
        message = 'this status change is not allowed';
    end if;
    if new.status = 'validated' then
      if v_order_status not in ('confirmed', 'partially_delivered') then
        raise exception using errcode = '23514', constraint = 'sales_deliveries_order_status',
          message = 'only a delivery note of a confirmed order is validated';
      end if;
      if not exists (
        select 1 from app.sales_delivery_lines dl
        where dl.delivery_id = new.id and dl.deleted_at is null
      ) then
        raise exception using errcode = '23514', constraint = 'sales_deliveries_no_lines',
          message = 'a delivery note needs at least one line';
      end if;
      if exists (
        select 1
        from app.sales_order_lines l
        where l.order_id = new.order_id and l.quantity < (
          select coalesce(sum(dl.quantity), 0) from app.sales_delivery_lines dl
          join app.sales_deliveries d on d.id = dl.delivery_id
          where dl.order_line_id = l.id and dl.deleted_at is null and d.status = 'validated'
        )
      ) then
        raise exception using errcode = '23514', constraint = 'sales_deliveries_over_remaining',
          message = 'a line would be delivered beyond its quantity';
      end if;
      -- The order follows what its deliveries say.
      v_state := app.sales_order_delivery_state(new.order_id);
      if v_state is not null and v_state is distinct from v_order_status then
        update app.sales_orders set status = v_state where id = new.order_id;
      end if;
    end if;
  end if;
  return null;
end
$$;

revoke execute on function app.sales_deliveries_guard() from public;

create trigger sales_deliveries_guard
  after insert or update on app.sales_deliveries
  for each row execute function app.sales_deliveries_guard();

create function app.sales_delivery_lines_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_delivery app.sales_deliveries;
begin
  if app.actor_type() = 'system' then
    return null;
  end if;
  select * into v_delivery from app.sales_deliveries d where d.id = new.delivery_id for share;
  if v_delivery.id is null or v_delivery.status <> 'draft' then
    raise exception using errcode = '23514', constraint = 'sales_delivery_lines_locked',
      message = 'lines change only while the delivery note is a draft';
  end if;
  if tg_op = 'UPDATE' and (
    new.delivery_id is distinct from old.delivery_id
    or new.order_line_id is distinct from old.order_line_id
  ) then
    raise exception using errcode = '23514', constraint = 'sales_delivery_lines_fixed',
      message = 'a delivery line keeps its note and its order line';
  end if;
  if not exists (
    select 1 from app.sales_order_lines l
    where l.id = new.order_line_id and l.order_id = v_delivery.order_id and l.deleted_at is null
  ) then
    raise exception using errcode = '23514', constraint = 'sales_delivery_lines_order_line',
      message = 'a delivery line is a line of the note''s order';
  end if;
  return null;
end
$$;

revoke execute on function app.sales_delivery_lines_guard() from public;

create trigger sales_delivery_lines_guard
  after insert or update on app.sales_delivery_lines
  for each row execute function app.sales_delivery_lines_guard();

-- The orders' guard (of 20261204130000_sales_schema.sql) with the delivered statuses: an order
-- reaches `partially_delivered` or `delivered` only when its delivery notes say so.
create or replace function app.sales_orders_guard()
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
    new.quotation_date := coalesce(new.quotation_date, old.quotation_date);
    if new.status is distinct from old.status and not v_system then
      v_undo := exists (
        select 1 from app.core_operations o
        where o.id = app.current_operation_id() and o.kind = 'undo'
      );
      if not v_undo then
        if not app.sales_order_transition_allowed(old.status, new.status)
          or (
            new.status in ('partially_delivered', 'delivered')
            and new.status is distinct from app.sales_order_delivery_state(new.id)
          )
        then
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

-- The order lines' guard (of 20261204130000_sales_schema.sql), locking the order row (carried over
-- from 5a): a line and a confirmation of its order never interleave.
create or replace function app.sales_order_lines_guard()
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
    select o.status into v_status from app.sales_orders o where o.id = new.order_id for share;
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

-- The customer's name of a delivery note (its order's), for the list, the search box and the
-- command palette; read as the caller.
create function app.sales_delivery_customer(p_order uuid)
returns text
language sql
stable
security invoker
set search_path = ''
as $$
  select c.name from app.sales_orders o join app.crm_contacts c on c.id = o.customer_id
  where o.id = p_order
$$;

revoke execute on function app.sales_delivery_customer(uuid) from public;
grant execute on function app.sales_delivery_customer(uuid) to authenticated;
