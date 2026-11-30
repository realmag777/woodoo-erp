-- Module sales, user-testing round 1 (docs/qa/round-1/triage.md, task A):
-- - C02: a confirmed, delivered or cancelled order's header is final like its lines: only the
--   status moves (and what the move itself sets). The web form shows it read-only; every write
--   path (form, MCP, REST, bulk) meets this guard.
-- - VAT per rate: an order's tax is, per tax rate, the sum of its lines' nets at that rate x the
--   rate, rounded once (half away from zero, as modules/sales/lib/totals.ts rateTax). Lines keep
--   their own amounts; only the document's tax and total are computed this way. Orders are not
--   fiscal documents: every order follows the rule.
-- - J01: the delivered quantity of an order line (validated delivery notes), for the order's
--   lines tab and the invoice made from it.

-- The orders' guard (of 20261205120000_sales_deliveries.sql) with the header lock.
create or replace function app.sales_orders_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_system boolean := app.actor_type() = 'system';
  -- What still changes on a confirmed or cancelled order: its status and what that sets.
  v_moving text[] := array['status', 'confirmed_at', 'updated_at', 'updated_by'];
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
    -- Once confirmed (or delivered, or cancelled) the header is final, like the lines: customer,
    -- dates, salesperson, notes and custom fields no longer change; only the status moves.
    if not v_system and old.status not in ('draft', 'sent')
      and (to_jsonb(new) - v_moving) is distinct from (to_jsonb(old) - v_moving)
    then
      raise exception using errcode = '23514', constraint = 'sales_orders_header_locked',
        message = 'a confirmed or cancelled order no longer changes';
    end if;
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

-- Tax and total of an order, per rate (read as the caller).
create or replace function app.sales_order_tax(p_order uuid)
returns bigint
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(sum(r.tax), 0)::bigint
  from (
    select round(sum(l.amount_net)::numeric * l.tax_rate_bp / 10000) as tax
    from app.sales_order_lines l
    where l.order_id = p_order and l.deleted_at is null
    group by l.tax_rate_id, l.tax_rate_bp
  ) r
$$;

create or replace function app.sales_order_total(p_order uuid)
returns bigint
language sql
stable
security invoker
set search_path = ''
as $$
  select (app.sales_order_net(p_order) + app.sales_order_tax(p_order))::bigint
$$;

-- Delivered quantity of an order line, by its validated delivery notes. Read as the owner (like
-- app.sales_order_delivery_state): whoever reads the order sees how much of it left the warehouse.
create function app.sales_order_line_delivered(p_line uuid)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(dl.quantity), 0)
  from app.sales_delivery_lines dl
  join app.sales_deliveries d on d.id = dl.delivery_id
  where dl.order_line_id = p_line and dl.deleted_at is null and d.status = 'validated'
    and (select app.can('sales.order', 'read'))
$$;

revoke execute on function app.sales_order_line_delivered(uuid) from public;
grant execute on function app.sales_order_line_delivered(uuid) to authenticated;
