-- Module inventory (stage 4a): categories, products and services, warehouses, stock moves and the
-- stock levels computed from them. Every table follows the module table recipe (modules/README.md):
-- RLS through app.can, no hard delete, housekeeping columns and audit through app.enable_audit, a
-- `custom` JSONB with one GIN index (DIRECTRICES 2.3, 3.3, 3.4, 11.1).
--
-- Stock is never edited (DIRECTRICES 3.5): there is no stock column anywhere. Every change is a
-- row of app.inventory_stock_moves, which is append-only — no UPDATE or DELETE grant, and the
-- core's append-only guard on top — and the levels (on hand, reserved, available) are sums of the
-- moves (view app.inventory_stock_levels). A correction is a new move; an undo writes opposite
-- moves that name the move they reverse (`reverses_move_id`, one reversal per move).
--
-- Rules the definitions cannot express are guards here, so the web UI, MCP and REST meet the same
-- ones; each refusal names its constraint, which the model definitions map to a message:
-- - a product's tax rate is one of the company's (Settings, DIRECTRICES 9.1);
-- - a product's category, and a category's parent, are active categories, without cycles;
-- - a category that still holds products or subcategories is not deleted;
-- - services have no stock: no minimum, no moves, and a product with moves keeps its kind;
-- - a move's quantity has the sign of its kind, its product and warehouse are active, and a
--   reversal is the exact opposite of the move it reverses.

insert into app.core_operation_kinds (kind, module_id) values ('inventory_adjust', 'inventory');

-- Warehouses --------------------------------------------------------------------------------------

create table app.inventory_warehouses (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 100),
  code text not null check (char_length(btrim(code)) between 1 and 20 and code = btrim(code)),
  custom jsonb not null default '{}'::jsonb,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid
);

create index inventory_warehouses_custom_gin on app.inventory_warehouses
  using gin (custom jsonb_path_ops);
create unique index inventory_warehouses_code_unique on app.inventory_warehouses (code)
  where deleted_at is null;

alter table app.inventory_warehouses enable row level security;
grant select, insert, update on app.inventory_warehouses to authenticated;

create policy inventory_warehouses_select on app.inventory_warehouses
  for select to authenticated
  using ((select app.can('inventory.warehouse', 'read')));
create policy inventory_warehouses_insert on app.inventory_warehouses
  for insert to authenticated
  with check ((select app.can('inventory.warehouse', 'write')));
create policy inventory_warehouses_update on app.inventory_warehouses
  for update to authenticated
  using ((select app.can('inventory.warehouse', 'write')))
  with check ((select app.can('inventory.warehouse', 'write')));

select app.enable_audit('app.inventory_warehouses', 'inventory.warehouse');
select app.enable_soft_delete_guard('app.inventory_warehouses', 'inventory.warehouse');

-- The one warehouse of the launch (SPEC: one warehouse; the data model is ready for more). A fixed
-- id, so the module's services, seeds and tests can name it. A system write (DIRECTRICES 3.4).
with actor as (
  select set_config('app.actor_type', 'system', true) as actor_type
)
insert into app.inventory_warehouses (id, name, code)
select '7b1f0000-0000-4000-8000-000000000001'::uuid, 'Almacén principal', 'PRINCIPAL'
where exists (select 1 from actor where actor_type = 'system');

-- Categories --------------------------------------------------------------------------------------

create table app.inventory_categories (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 100),
  parent_id uuid references app.inventory_categories (id),
  custom jsonb not null default '{}'::jsonb,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  constraint inventory_categories_parent_self check (parent_id is distinct from id)
);

create index inventory_categories_custom_gin on app.inventory_categories
  using gin (custom jsonb_path_ops);
create index inventory_categories_parent_idx on app.inventory_categories (parent_id)
  where parent_id is not null;
create index inventory_categories_name_idx on app.inventory_categories (name, id);

alter table app.inventory_categories enable row level security;
grant select, insert, update on app.inventory_categories to authenticated;

create policy inventory_categories_select on app.inventory_categories
  for select to authenticated
  using ((select app.can('inventory.category', 'read')));
create policy inventory_categories_insert on app.inventory_categories
  for insert to authenticated
  with check ((select app.can('inventory.category', 'write')));
create policy inventory_categories_update on app.inventory_categories
  for update to authenticated
  using ((select app.can('inventory.category', 'write')))
  with check ((select app.can('inventory.category', 'write')));

select app.enable_audit('app.inventory_categories', 'inventory.category');
select app.enable_soft_delete_guard('app.inventory_categories', 'inventory.category');

-- Products ----------------------------------------------------------------------------------------

create table app.inventory_products (
  id uuid primary key default gen_random_uuid(),
  sku text not null check (char_length(btrim(sku)) between 1 and 40 and sku = btrim(sku)),
  name text not null check (char_length(btrim(name)) between 1 and 200),
  category_id uuid references app.inventory_categories (id),
  kind text not null default 'product' check (kind in ('product', 'service')),
  unit text not null default 'ud' check (unit in ('ud', 'kg', 'l', 'm', 'h')),
  -- Integer cents (DIRECTRICES 3.2); the currency is the company's (EUR).
  sale_price bigint not null default 0 check (sale_price between 0 and 99999999999),
  cost bigint check (cost between 0 and 99999999999),
  -- The id of one of the company's tax rates (app.core_settings.tax_rates); null: the default.
  tax_rate_id text check (char_length(tax_rate_id) between 1 and 40),
  active boolean not null default true,
  -- Object name of the product's image in the private bucket `inventory` (14.5).
  image_path text check (char_length(image_path) <= 200),
  min_stock numeric(12, 3) check (min_stock >= 0),
  description text check (char_length(description) <= 5000),
  custom jsonb not null default '{}'::jsonb,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  constraint inventory_products_service_stock check (kind = 'product' or min_stock is null)
);

create index inventory_products_custom_gin on app.inventory_products
  using gin (custom jsonb_path_ops);
create unique index inventory_products_sku_unique on app.inventory_products (lower(sku))
  where deleted_at is null;
create index inventory_products_category_idx on app.inventory_products (category_id)
  where category_id is not null;
create index inventory_products_name_idx on app.inventory_products (name, id);

-- Reads the settings, the categories and the moves as the owner: the rules hold whatever the
-- writer may read.
create function app.inventory_products_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.tax_rate_id is not null
    and (tg_op = 'INSERT' or new.tax_rate_id is distinct from old.tax_rate_id)
    and not exists (
      select 1 from app.core_settings s, jsonb_array_elements(s.tax_rates) as r
      where s.singleton and r ->> 'id' = new.tax_rate_id
    )
  then
    raise exception using errcode = '23514', constraint = 'inventory_products_tax_rate',
      message = 'the tax rate must be one of the company''s';
  end if;
  if new.category_id is not null
    and (tg_op = 'INSERT' or new.category_id is distinct from old.category_id)
    and not exists (
      select 1 from app.inventory_categories c
      where c.id = new.category_id and c.deleted_at is null
    )
  then
    raise exception using errcode = '23514', constraint = 'inventory_products_category_inactive',
      message = 'the category of a product must be an active category';
  end if;
  if tg_op = 'UPDATE' and new.kind is distinct from old.kind
    and exists (select 1 from app.inventory_stock_moves m where m.product_id = new.id)
  then
    raise exception using errcode = '23514', constraint = 'inventory_products_kind_locked',
      message = 'a product with stock moves keeps its kind';
  end if;
  return new;
end
$$;

revoke execute on function app.inventory_products_guard() from public;

alter table app.inventory_products enable row level security;
grant select, insert, update on app.inventory_products to authenticated;

create policy inventory_products_select on app.inventory_products
  for select to authenticated
  using ((select app.can('inventory.product', 'read')));
create policy inventory_products_insert on app.inventory_products
  for insert to authenticated
  with check ((select app.can('inventory.product', 'write')));
create policy inventory_products_update on app.inventory_products
  for update to authenticated
  using ((select app.can('inventory.product', 'write')))
  with check ((select app.can('inventory.product', 'write')));

select app.enable_audit('app.inventory_products', 'inventory.product');
select app.enable_soft_delete_guard('app.inventory_products', 'inventory.product');

-- A category that holds products or subcategories stays (moving them first is the person's
-- decision); a parent is an active category and never one of the category's own descendants.
create function app.inventory_categories_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and old.deleted_at is null and new.deleted_at is not null
    and (
      exists (
        select 1 from app.inventory_products p where p.category_id = new.id and p.deleted_at is null
      )
      or exists (
        select 1 from app.inventory_categories c where c.parent_id = new.id and c.deleted_at is null
      )
    )
  then
    raise exception using errcode = '23514', constraint = 'inventory_categories_in_use',
      message = 'a category that holds products or subcategories cannot be deleted';
  end if;
  if new.parent_id is not null
    and (tg_op = 'INSERT' or new.parent_id is distinct from old.parent_id)
  then
    if not exists (
      select 1 from app.inventory_categories c
      where c.id = new.parent_id and c.deleted_at is null
    ) then
      raise exception using errcode = '23514', constraint = 'inventory_categories_parent_inactive',
        message = 'the parent must be an active category';
    end if;
    if exists (
      with recursive ancestors (id, parent_id, depth) as (
        select c.id, c.parent_id, 1 from app.inventory_categories c where c.id = new.parent_id
        union all
        select c.id, c.parent_id, a.depth + 1
        from app.inventory_categories c join ancestors a on c.id = a.parent_id
        where a.depth < 100
      )
      select 1 from ancestors where id = new.id
    ) then
      raise exception using errcode = '23514', constraint = 'inventory_categories_parent_cycle',
        message = 'a category cannot be inside itself';
    end if;
  end if;
  return new;
end
$$;

revoke execute on function app.inventory_categories_guard() from public;

create trigger inventory_categories_guard
  before insert or update on app.inventory_categories
  for each row execute function app.inventory_categories_guard();

-- Stock moves (append-only) -----------------------------------------------------------------------

create table app.inventory_stock_moves (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references app.inventory_products (id),
  warehouse_id uuid not null references app.inventory_warehouses (id),
  kind text not null check (kind in ('in', 'out', 'adjustment', 'reservation', 'release')),
  -- Signed by kind: in and reservation add, out and release take away, an adjustment either.
  quantity numeric(12, 3) not null check (quantity <> 0),
  reason text not null check (char_length(btrim(reason)) between 1 and 500),
  -- The document that caused it (e.g. `sales.order` and its id); none for an adjustment.
  source_subject text check (source_subject ~ '^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$'),
  source_id uuid,
  -- An undo's opposite move names the move it reverses; a move is reversed at most once.
  reverses_move_id uuid unique references app.inventory_stock_moves (id),
  custom jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  constraint inventory_stock_moves_sign check (
    (kind in ('in', 'reservation') and quantity > 0)
    or (kind in ('out', 'release') and quantity < 0)
    or kind = 'adjustment'
  ),
  constraint inventory_stock_moves_source check ((source_subject is null) = (source_id is null))
);

create index inventory_stock_moves_custom_gin on app.inventory_stock_moves
  using gin (custom jsonb_path_ops);
create index inventory_stock_moves_product_idx on app.inventory_stock_moves
  (product_id, warehouse_id, created_at);
create index inventory_stock_moves_source_idx on app.inventory_stock_moves
  (source_subject, source_id) where source_subject is not null;

create function app.inventory_stock_moves_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_original app.inventory_stock_moves;
  v_opposite text;
begin
  -- Every move of a product waits for the product's other stock writes (until their transaction
  -- ends): the same transaction lock the stock services take before reading a level
  -- (modules/inventory/stock.ts lockProduct), so a move from any path — an undo's opposite move,
  -- a sales document — never lands between a level read and the move written from it.
  perform pg_advisory_xact_lock(hashtextextended('inventory.stock:' || new.product_id::text, 0));
  if not exists (
    select 1 from app.inventory_products p
    where p.id = new.product_id and p.deleted_at is null and p.kind = 'product'
  ) then
    raise exception using errcode = '23514', constraint = 'inventory_stock_moves_product',
      message = 'stock moves need an active product (services have no stock)';
  end if;
  if not exists (
    select 1 from app.inventory_warehouses w where w.id = new.warehouse_id and w.deleted_at is null
  ) then
    raise exception using errcode = '23514', constraint = 'inventory_stock_moves_warehouse',
      message = 'stock moves need an active warehouse';
  end if;
  if new.reverses_move_id is not null then
    select * into v_original from app.inventory_stock_moves m where m.id = new.reverses_move_id;
    v_opposite := 'adjustment';
    if v_original.kind = 'in' then
      v_opposite := 'out';
    elsif v_original.kind = 'out' then
      v_opposite := 'in';
    elsif v_original.kind = 'reservation' then
      v_opposite := 'release';
    elsif v_original.kind = 'release' then
      v_opposite := 'reservation';
    end if;
    if v_original.id is null
      or v_original.product_id <> new.product_id
      or v_original.warehouse_id <> new.warehouse_id
      or v_original.quantity <> -new.quantity
      or new.kind <> v_opposite
      or v_original.source_subject is distinct from new.source_subject
      or v_original.source_id is distinct from new.source_id
    then
      raise exception using errcode = '23514', constraint = 'inventory_stock_moves_reversal',
        message = 'a reversal is the exact opposite of the move it reverses';
    end if;
  end if;
  return new;
end
$$;

revoke execute on function app.inventory_stock_moves_guard() from public;

create trigger inventory_stock_moves_guard
  before insert on app.inventory_stock_moves
  for each row execute function app.inventory_stock_moves_guard();

-- Products trigger (it reads the moves table, created just above).
create trigger inventory_products_guard
  before insert or update on app.inventory_products
  for each row execute function app.inventory_products_guard();

-- A sales document moves stock as the person who confirms or delivers it (SPEC: the order
-- reserves, the delivery note issues): reservations, releases and outs whose source is an order
-- or a delivery note are allowed with write on that document, without write on stock moves
-- (sales people read stock but do not adjust it). Every other move needs write on stock moves.
create function app.inventory_document_move_allowed(
  p_kind text,
  p_source_subject text,
  p_source_id uuid
)
returns boolean
language sql
stable
set search_path = ''
as $$
  select p_kind in ('reservation', 'release', 'out')
    and p_source_id is not null
    and p_source_subject in ('sales.order', 'sales.delivery')
    and app.can(p_source_subject, 'write')
$$;

revoke execute on function app.inventory_document_move_allowed(text, text, uuid) from public;
grant execute on function app.inventory_document_move_allowed(text, text, uuid) to authenticated;

alter table app.inventory_stock_moves enable row level security;
-- No UPDATE, no DELETE: append-only (DIRECTRICES 3.5).
grant select, insert on app.inventory_stock_moves to authenticated;

create policy inventory_stock_moves_select on app.inventory_stock_moves
  for select to authenticated
  using ((select app.can('inventory.stock_move', 'read')));
create policy inventory_stock_moves_insert on app.inventory_stock_moves
  for insert to authenticated
  with check (
    (select app.can('inventory.stock_move', 'write'))
    or app.inventory_document_move_allowed(kind, source_subject, source_id)
  );

select app.enable_audit('app.inventory_stock_moves', 'inventory.stock_move');
select app.enable_append_only('app.inventory_stock_moves');

-- Stock levels ------------------------------------------------------------------------------------

-- Levels per product and warehouse, computed from the moves only, read as the caller (RLS of the
-- moves applies): on hand (in, out, adjustments), reserved (reservations less releases),
-- available (on hand less reserved), how many moves (the version a stock adjustment carries: it
-- grows with every move) and the time of the last one. Products without moves have no row.
create view app.inventory_stock_levels with (security_invoker = true) as
select
  m.product_id,
  m.warehouse_id,
  coalesce(sum(m.quantity) filter (where m.kind in ('in', 'out', 'adjustment')), 0)::numeric(12, 3)
    as on_hand,
  coalesce(sum(m.quantity) filter (where m.kind in ('reservation', 'release')), 0)::numeric(12, 3)
    as reserved,
  (
    coalesce(sum(m.quantity) filter (where m.kind in ('in', 'out', 'adjustment')), 0)
    - coalesce(sum(m.quantity) filter (where m.kind in ('reservation', 'release')), 0)
  )::numeric(12, 3) as available,
  count(*)::bigint as move_count,
  max(m.created_at) as last_move_at
from app.inventory_stock_moves m
group by m.product_id, m.warehouse_id;

grant select on app.inventory_stock_levels to authenticated;

-- A product's stock over every warehouse, for the product model's read-only fields (list columns,
-- filters, the form): null for a service (no stock), else the sum of its moves as the caller may
-- read them.
create function app.inventory_on_hand(p_product uuid, p_kind text)
returns numeric
language sql
stable
security invoker
set search_path = ''
as $$
  select case when p_kind = 'service' then null else coalesce((
    select sum(l.on_hand) from app.inventory_stock_levels l where l.product_id = p_product
  ), 0)::numeric(12, 3) end
$$;

create function app.inventory_available(p_product uuid, p_kind text)
returns numeric
language sql
stable
security invoker
set search_path = ''
as $$
  select case when p_kind = 'service' then null else coalesce((
    select sum(l.available) from app.inventory_stock_levels l where l.product_id = p_product
  ), 0)::numeric(12, 3) end
$$;

revoke execute on function app.inventory_on_hand(uuid, text) from public;
revoke execute on function app.inventory_available(uuid, text) from public;
grant execute on function app.inventory_on_hand(uuid, text) to authenticated;
grant execute on function app.inventory_available(uuid, text) to authenticated;

-- Product images (DIRECTRICES 14.5) ----------------------------------------------------------------

-- Private bucket: no policy on storage.objects lets `anon` or `authenticated` read or write it, so
-- only server code with the secret key reaches it, after the app's own checks (upload: write on
-- products; download: read on the product, /api/images). The bucket's limits repeat the app's:
-- 1 MB, PNG / JPEG / WebP.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('inventory', 'inventory', false, 1048576, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Replaced images stay for the undo; the cleanup job removes the unreferenced ones later.
select app.register_upload_column('inventory', 'app.inventory_products', 'image_path');
