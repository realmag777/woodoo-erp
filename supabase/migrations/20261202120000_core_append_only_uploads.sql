-- Core (stage 4a): what the first append-only model needs, and the cleanup of uploads.
--
-- 1. Append-only tables (DIRECTRICES 3.5): a model with `operations.update: false` (stock moves)
--    is never changed after a row is written — corrections are new rows. Its migration grants no
--    UPDATE or DELETE and installs this guard, which refuses both to everyone, whatever the grants
--    say; only a system job may DELETE (test clean-up, a retention job). The module table recipe
--    test (tests/security/module-tables.test.ts) checks both for every append-only model.
-- 2. Cleanup of uploads no row references any more (carried over from 2.6a).
--
-- Uploads (the company logo, record images) are stored under random names and linked to a row
-- through the record service; an upload never deletes the previous object, so an undo can put
-- it back (DIRECTRICES 3.6). Without a cleanup, every replaced image would stay in its bucket
-- forever. The columns that hold object names are registered here, per bucket, by the migration
-- that creates them; the system job `uploads-cleanup` (core/storage/cleanup.ts, listed in
-- docs/service-role-usage.md) removes the objects of those buckets that
--   - are older than the undo window (a new upload whose row write is still running is kept),
--   - no current row references (any registered column, soft-deleted rows included: their undo
--     brings the reference back), and
--   - no audit entry of the window references (before or after): an operation of the last N days
--     that replaced or set the image can still be undone and put the object back.

-- 1. Append-only guard ---------------------------------------------------------------------------

create function app.append_only_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' and app.actor_type() = 'system' then
    return old;
  end if;
  raise exception using
    errcode = '42501',
    constraint = 'core_append_only',
    message = format('%s is append-only: write a new row instead', tg_table_name);
end
$$;

revoke execute on function app.append_only_guard() from public;

-- Installs the guard on a table (call it in the migration that creates the table):
--   select app.enable_append_only('app.<table>');
create function app.enable_append_only(target regclass)
returns void
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_table text;
begin
  select c.relname into v_table from pg_catalog.pg_class c where c.oid = target;
  execute format('drop trigger if exists %I on %s', v_table || '_append_only', target);
  execute format(
    'create trigger %I before update or delete on %s for each row execute function app.append_only_guard()',
    v_table || '_append_only', target
  );
end
$$;

revoke execute on function app.enable_append_only(regclass) from public;

-- 2. Upload cleanup ------------------------------------------------------------------------------

create table app.core_upload_columns (
  bucket text not null check (bucket ~ '^[a-z][a-z0-9_-]{0,62}$'),
  table_name text not null check (table_name ~ '^[a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*$'),
  column_name text not null check (column_name ~ '^[a-z_][a-z0-9_]*$'),
  primary key (bucket, table_name, column_name)
);

-- Metadata of system jobs: readable and writable by nobody but the migration owner and system
-- jobs (no grant, no policy for anon or authenticated).
alter table app.core_upload_columns enable row level security;
revoke all on app.core_upload_columns from anon, authenticated;

-- Registers a column holding object names of `bucket` (called by migrations).
create function app.register_upload_column(p_bucket text, p_table regclass, p_column text)
returns void
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_table text := p_table::text;
begin
  if not exists (
    select 1 from pg_catalog.pg_attribute a
    where a.attrelid = p_table and a.attname = p_column and not a.attisdropped
  ) then
    raise exception using errcode = '42703', message = format('column %s.%s does not exist', v_table, p_column);
  end if;
  insert into app.core_upload_columns (bucket, table_name, column_name)
  values (p_bucket, v_table, p_column)
  on conflict do nothing;
end
$$;

revoke execute on function app.register_upload_column(text, regclass, text) from public;

-- The objects of the registered buckets that the cleanup may remove (see above), oldest first,
-- at most `p_limit`. Reads storage.objects, the registered tables and the audit log past RLS:
-- executable only by its owner, i.e. the system job's connection; returns names, writes nothing.
create function app.unreferenced_uploads(p_window_days integer, p_limit integer)
returns table (bucket text, name text)
language plpgsql
stable
set search_path = ''
as $$
declare
  v_bucket text;
  v_refs text := '';
  v_column record;
begin
  if p_window_days < 1 or p_limit < 1 then
    raise exception using errcode = '22023', message = 'window and limit must be positive';
  end if;
  for v_bucket in select distinct c.bucket from app.core_upload_columns c loop
    v_refs := '';
    for v_column in
      select c.table_name, c.column_name from app.core_upload_columns c where c.bucket = v_bucket
    loop
      v_refs := v_refs || format(
        ' and not exists (select 1 from %s r where r.%I = o.name)'
        ' and not exists (select 1 from app.core_audit_log a where a.table_name = %L'
        ' and a.created_at > now() - make_interval(days => %s)'
        ' and (a.before ->> %L = o.name or a.after ->> %L = o.name))',
        v_column.table_name, v_column.column_name, v_column.table_name, p_window_days,
        v_column.column_name, v_column.column_name
      );
    end loop;
    return query execute format(
      'select o.bucket_id::text, o.name::text from storage.objects o'
      ' where o.bucket_id = %L and o.created_at < now() - make_interval(days => %s)%s'
      ' order by o.created_at, o.name limit %s',
      v_bucket, p_window_days, v_refs, p_limit
    );
  end loop;
end
$$;

revoke execute on function app.unreferenced_uploads(integer, integer) from public;

-- The company logo (stage 2.6a).
select app.register_upload_column('company', 'app.core_settings', 'logo_path');
