-- Core: housekeeping columns, operations and the audit log (DIRECTRICES 1.9, 2.3, 3.3, 3.4, 3.6).
--
-- Every write of a person, an agent or an integration belongs to exactly one operation
-- (app.core_operations). Audited tables carry an AFTER trigger (app.audit_row) that writes one
-- append-only row per changed record into app.core_audit_log, with the actor context that
-- core/db sets per transaction (app.actor_type, app.key_id, app.key_name, app.operation_id,
-- request.jwt.claims). The audit log is the only store of before-values: undo, the record
-- timeline and bulk history read it (3.6, 12.1).

-- Housekeeping columns ---------------------------------------------------------------------------

-- created_at / created_by / updated_at / updated_by are set here, never by the client
-- (DIRECTRICES 3.3): whatever a caller sends is overwritten. auth.uid() is NULL for system jobs.
create function app.touch_row()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.created_at := now();
    new.created_by := auth.uid();
  else
    new.created_at := old.created_at;
    new.created_by := old.created_by;
  end if;
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end
$$;

revoke execute on function app.touch_row() from public;

-- One name for the housekeeping trigger everywhere: the 2.2 tables move to app.touch_row.
drop trigger core_profiles_audit_columns on app.core_profiles;
drop trigger core_role_permissions_audit_columns on app.core_role_permissions;
drop trigger core_access_keys_audit_columns on app.core_access_keys;
drop trigger core_module_state_audit_columns on app.core_module_state;
drop function app.set_audit_columns();

create trigger core_profiles_touch_row
  before insert or update on app.core_profiles
  for each row execute function app.touch_row();
create trigger core_role_permissions_touch_row
  before insert or update on app.core_role_permissions
  for each row execute function app.touch_row();
create trigger core_access_keys_touch_row
  before insert or update on app.core_access_keys
  for each row execute function app.touch_row();
create trigger core_module_state_touch_row
  before insert or update on app.core_module_state
  for each row execute function app.touch_row();

-- Operation kinds ------------------------------------------------------------------------------

-- The kinds an operation may have, so history labels cannot be invented by a caller. The core's
-- own are below; a module registers its kinds in its own migration:
--   insert into app.core_operation_kinds (kind, module_id) values ('sales_confirm', 'sales');
create table app.core_operation_kinds (
  kind text primary key check (kind ~ '^[a-z][a-z0-9_]*$' and char_length(kind) <= 64),
  module_id text not null default 'core' check (module_id ~ '^[a-z][a-z0-9_]*$')
);

insert into app.core_operation_kinds (kind) values ('save'), ('bulk'), ('undo'), ('custom_field');

alter table app.core_operation_kinds enable row level security;
grant select on app.core_operation_kinds to authenticated;
create policy core_operation_kinds_select on app.core_operation_kinds
  for select to authenticated
  using (true);

-- Operations ----------------------------------------------------------------------------------

-- Status: applying (opened, writes in progress) → applied | partial (some batches failed) |
-- failed (nothing applied); applied | partial → undone (by a later undo operation). The actor
-- columns are stamped from the transaction settings by app.operation_begin, never by the client.
-- No foreign key to auth.users: history outlives the account.
create table app.core_operations (
  id uuid primary key default gen_random_uuid(),
  kind text not null references app.core_operation_kinds (kind),
  status text not null default 'applying'
    check (status in ('applying', 'applied', 'partial', 'failed', 'undone')),
  subject text not null check (subject ~ '^[a-z][a-z0-9_]*$'),
  summary jsonb not null default '{}'::jsonb check (jsonb_typeof(summary) = 'object'),
  record_count integer not null default 0 check (record_count >= 0),
  -- Report of a partial or failed run: { failed: [{ index, id, reason }], notAttempted }.
  result jsonb check (result is null or jsonb_typeof(result) = 'object'),
  actor_type text not null check (actor_type in ('human', 'agent', 'integration', 'system')),
  user_id uuid,
  key_id uuid,
  key_name text,
  created_at timestamptz not null default now(),
  applied_at timestamptz,
  undo_of uuid references app.core_operations (id),
  undone_by uuid references app.core_operations (id),
  -- Undo only: subjects where the undo may create compensating records (see operation_begin).
  compensation_subjects text[] not null default '{}',
  -- Renewed by every batch while applying; a stuck run is recognised by its silence.
  heartbeat_at timestamptz not null default now(),
  constraint core_operations_actor check (
    (actor_type = 'system' or user_id is not null)
    and ((actor_type in ('agent', 'integration')) = (key_id is not null))
  ),
  constraint core_operations_undo_kind check ((undo_of is not null) = (kind = 'undo'))
);

create index core_operations_user_id_idx on app.core_operations (user_id, created_at desc);
create index core_operations_subject_idx on app.core_operations (subject, created_at desc);
-- An operation is undone at most once; a failed or partial undo may be retried.
create unique index core_operations_undo_of_key on app.core_operations (undo_of)
  where status in ('applying', 'applied');

-- Identity and actor never change; status moves only forward (see above). Applies to every
-- role: even the owner cannot rewrite history.
create function app.core_operations_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.id, new.kind, new.subject, new.actor_type, new.user_id, new.key_id, new.key_name,
      new.created_at, new.undo_of, new.compensation_subjects)
     is distinct from
     (old.id, old.kind, old.subject, old.actor_type, old.user_id, old.key_id, old.key_name,
      old.created_at, old.undo_of, old.compensation_subjects)
  then
    raise exception using errcode = '42501', message = 'operation identity cannot change';
  end if;
  if old.status = 'applying' then
    if new.status not in ('applying', 'applied', 'partial', 'failed') or new.undone_by is not null then
      raise exception using errcode = '42501', message = 'invalid operation status change';
    end if;
  elsif old.status in ('applied', 'partial') then
    if new.status not in (old.status, 'undone')
      or (new.summary, new.record_count, new.result, new.applied_at)
        is distinct from (old.summary, old.record_count, old.result, old.applied_at)
      or (new.status = 'undone') <> (new.undone_by is not null)
    then
      raise exception using errcode = '42501', message = 'invalid operation status change';
    end if;
  elsif new is distinct from old then
    raise exception using errcode = '42501', message = 'a finished operation cannot change';
  end if;
  return new;
end
$$;

revoke execute on function app.core_operations_guard() from public;

create trigger core_operations_guard
  before update on app.core_operations
  for each row execute function app.core_operations_guard();

create function app.core_operations_no_delete()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception using errcode = '42501', message = 'operations are never deleted';
end
$$;

revoke execute on function app.core_operations_no_delete() from public;

create trigger core_operations_no_delete
  before delete on app.core_operations
  for each row execute function app.core_operations_no_delete();
create trigger core_operations_no_truncate
  before truncate on app.core_operations
  for each statement execute function app.core_operations_no_delete();

-- The operation open in this transaction (app.operation_id), or NULL.
create function app.current_operation_id()
returns uuid
language sql
stable
set search_path = ''
as $$
  select nullif(current_setting('app.operation_id', true), '')::uuid
$$;

-- May the acting user and key see an operation? Their own — same user and same key: a person
-- and each of their keys are different actors (DIRECTRICES 2.6) — or one on a subject they may
-- read (app.can: key ∩ role).
create function app.operation_visible(op_user uuid, op_key uuid, op_subject text)
returns boolean
language sql
stable
set search_path = ''
as $$
  select (op_user = auth.uid() and op_key is not distinct from app.current_key_id())
    or app.can(op_subject, 'read')
$$;

-- True when operation `op` belongs to the acting user and key (or, for a system job, was opened
-- by a system job) and is still applying: only then may writes be attached to it.
create function app.operation_is_open_for_actor(op uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from app.core_operations o
    where o.id = op
      and o.status = 'applying'
      and o.actor_type = app.actor_type()
      and o.user_id is not distinct from auth.uid()
      and o.key_id is not distinct from app.current_key_id()
  )
$$;

-- Distinct records an operation wrote (its audit entries): the only count history trusts.
-- plpgsql, so it may be created before the audit log table below.
create function app.operation_written_records(op uuid)
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return (
    select count(distinct (a.subject, a.record_id))::integer
    from app.core_audit_log a
    where a.operation_id = op
  );
end
$$;

-- Opens an operation for the acting user and key and makes it the transaction's operation
-- (app.operation_id). One operation per transaction. The kind must be registered
-- (app.core_operation_kinds) and the actor must have write on the subject. For an undo,
-- `undo_of` names the operation being undone: it must be visible to the actor, finished
-- (applied or partial), not an undo itself and not undone yet; the actor needs the `undo`
-- capability and write on every subject that operation touched (DIRECTRICES 2.6, 3.6).
-- `compensation_subjects` (undo only) are the subjects where the undo may create records
-- (compensating changes of the models' undo strategies, e.g. stock moves, 3.5); the actor needs
-- write on each.
create function app.operation_begin(
  kind text,
  subject text,
  summary jsonb default '{}'::jsonb,
  undo_of uuid default null,
  compensation_subjects text[] default '{}'
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_variable
declare
  v_actor text := app.actor_type();
  v_user uuid := auth.uid();
  v_system boolean := app.actor_type() = 'system';
  v_id uuid;
  v_target record;
  v_subject text;
begin
  if v_actor not in ('human', 'agent', 'integration', 'system') then
    raise exception using errcode = '42501', message = 'an operation needs an actor';
  end if;
  if not v_system and (v_user is null or not app.is_active_user()) then
    raise exception using errcode = '42501', message = 'an operation needs an active user';
  end if;
  if app.current_operation_id() is not null then
    raise exception using errcode = '55000', message = 'an operation is already open in this transaction';
  end if;
  if not exists (select 1 from app.core_operation_kinds k where k.kind = kind) then
    raise exception using errcode = '22023', message = 'unknown operation kind';
  end if;
  if (undo_of is not null) <> (kind = 'undo') then
    raise exception using errcode = '22023', message = 'kind undo goes with undo_of, and only it';
  end if;
  if undo_of is null and cardinality(coalesce(compensation_subjects, '{}')) > 0 then
    raise exception using errcode = '22023', message = 'compensation subjects belong to an undo';
  end if;
  if not v_system and not app.can(subject, 'write') then
    raise exception using errcode = '42501', message = 'an operation needs write on its subject';
  end if;

  if undo_of is not null then
    -- Lazy cleanup: an undo of this operation that has given no sign of life (heartbeat, renewed
    -- by every batch) for 15 minutes is a run that died; close it (partial if it wrote
    -- something) so the undo can be retried. A live long undo keeps its heartbeat fresh.
    update app.core_operations o
    set status = case when app.operation_written_records(o.id) > 0 then 'partial' else 'failed' end,
        record_count = app.operation_written_records(o.id),
        applied_at = case when app.operation_written_records(o.id) > 0 then now() end
    where o.undo_of = undo_of
      and o.status = 'applying'
      and o.heartbeat_at < now() - interval '15 minutes';

    select o.kind, o.status, o.subject, o.user_id, o.key_id, o.undone_by into v_target
    from app.core_operations o
    where o.id = undo_of;
    if not found
      or (not v_system and not app.operation_visible(v_target.user_id, v_target.key_id, v_target.subject))
    then
      raise exception using errcode = '42501', message = 'operation to undo not found';
    end if;
    if v_target.kind = 'undo' or v_target.status not in ('applied', 'partial')
      or v_target.undone_by is not null
    then
      raise exception using errcode = '55000', message = 'operation cannot be undone';
    end if;
    if v_target.subject <> subject then
      raise exception using errcode = '22023', message = 'an undo has the subject of the operation it undoes';
    end if;
    if not v_system then
      if not app.can('undo', 'write') then
        raise exception using errcode = '42501', message = 'undo needs the undo capability';
      end if;
      for v_subject in
        select distinct a.subject from app.core_audit_log a where a.operation_id = undo_of
        union
        select unnest(coalesce(compensation_subjects, '{}'))
      loop
        if not app.can(v_subject, 'write') then
          raise exception using errcode = '42501', message = 'undo needs write on every subject it changes';
        end if;
      end loop;
    end if;
  end if;

  insert into app.core_operations
    (kind, subject, summary, status, actor_type, user_id, key_id, key_name, undo_of,
     compensation_subjects, heartbeat_at)
  values (
    kind, subject, coalesce(summary, '{}'::jsonb), 'applying', v_actor, v_user,
    app.current_key_id(), nullif(current_setting('app.key_name', true), ''), undo_of,
    coalesce(compensation_subjects, '{}'), now()
  )
  returning id into v_id;

  perform set_config('app.operation_id', v_id::text, true);
  return v_id;
end
$$;

-- Attaches the transaction to an operation that is still applying (the next batch of a
-- change-set apply runs in its own transaction under the same operation, DIRECTRICES 13.3),
-- and renews its heartbeat.
create function app.operation_resume(op uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if app.current_operation_id() is not null then
    raise exception using errcode = '55000', message = 'an operation is already open in this transaction';
  end if;
  if not app.operation_is_open_for_actor(op) then
    raise exception using errcode = '42501', message = 'operation is not open for this actor';
  end if;
  update app.core_operations o set heartbeat_at = now() where o.id = op;
  perform set_config('app.operation_id', op::text, true);
end
$$;

-- Closes an operation of the acting user and key and returns its final status. The record count
-- is what the audit log says the operation wrote, never a number from the caller. A failed
-- operation wrote nothing (asking `failed` after writes is refused). An undo that restored
-- nothing (while the undone operation wrote something) is closed as `failed`, whatever was
-- asked: the values were already as before, nothing was undone.
create function app.operation_finish(op uuid, status text, result jsonb default null)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_variable
declare
  v_count integer;
  v_undo_of uuid;
  v_status text := status;
begin
  if status not in ('applied', 'partial', 'failed') then
    raise exception using errcode = '22023', message = 'invalid final status';
  end if;
  if not app.operation_is_open_for_actor(op) then
    raise exception using errcode = '42501', message = 'operation is not open for this actor';
  end if;
  v_count := app.operation_written_records(op);
  if status = 'failed' and v_count > 0 then
    raise exception using errcode = '22023', message = 'a failed operation writes nothing';
  end if;
  select o.undo_of into v_undo_of from app.core_operations o where o.id = op;
  if v_undo_of is not null and v_count = 0 and app.operation_written_records(v_undo_of) > 0 then
    v_status := 'failed';
  end if;
  update app.core_operations o
  set status = v_status,
      record_count = v_count,
      result = result,
      heartbeat_at = now(),
      applied_at = case when v_status = 'failed' then null else now() end
  where o.id = op;
  return v_status;
end
$$;

-- Marks `op` undone by the transaction's own undo operation: it must name `op` in undo_of, be
-- applied, belong to the acting user and key, and have written at least one record; the actor
-- must still hold the `undo` capability. Every record the undo wrote must be a record of `op`,
-- or a record the undo created under one of its declared compensation subjects: an undo that
-- changed something else does not undo `op`. The undone operation may belong to another user (a
-- manager undoing a colleague's change).
create function app.operation_mark_undone(op uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_undo uuid := app.current_operation_id();
  v_compensation text[];
begin
  select u.compensation_subjects into v_compensation
  from app.core_operations u
  where u.id = v_undo
    and u.undo_of = op
    and u.status = 'applied'
    and u.actor_type = app.actor_type()
    and u.user_id is not distinct from auth.uid()
    and u.key_id is not distinct from app.current_key_id();
  if v_undo is null or not found then
    raise exception using errcode = '42501', message = 'no applied undo operation for this operation';
  end if;
  if app.actor_type() <> 'system' and not app.can('undo', 'write') then
    raise exception using errcode = '42501', message = 'undo needs the undo capability';
  end if;
  if app.operation_written_records(v_undo) = 0 then
    raise exception using errcode = '55000', message = 'an undo that restored nothing does not undo';
  end if;
  if exists (
    select 1
    from app.core_audit_log w
    where w.operation_id = v_undo
      and not exists (
        select 1 from app.core_audit_log t
        where t.operation_id = op and t.subject = w.subject and t.record_id = w.record_id
      )
      and not (
        w.subject = any (v_compensation)
        and exists (
          select 1 from app.core_audit_log c
          where c.operation_id = v_undo and c.subject = w.subject and c.record_id = w.record_id
            and c.action = 'insert'
        )
      )
  ) then
    raise exception using errcode = '42501', message = 'the undo changed records outside the operation';
  end if;
  update app.core_operations o
  set status = 'undone', undone_by = v_undo
  where o.id = op and o.status in ('applied', 'partial') and o.undone_by is null;
  if not found then
    raise exception using errcode = '55000', message = 'operation cannot be undone';
  end if;
end
$$;

revoke execute on function app.current_operation_id() from public;
revoke execute on function app.operation_visible(uuid, uuid, text) from public;
revoke execute on function app.operation_is_open_for_actor(uuid) from public;
revoke execute on function app.operation_written_records(uuid) from public;
revoke execute on function app.operation_begin(text, text, jsonb, uuid, text[]) from public;
revoke execute on function app.operation_resume(uuid) from public;
revoke execute on function app.operation_finish(uuid, text, jsonb) from public;
revoke execute on function app.operation_mark_undone(uuid) from public;
grant execute on function app.current_operation_id() to authenticated;
grant execute on function app.operation_visible(uuid, uuid, text) to authenticated;
grant execute on function app.operation_is_open_for_actor(uuid) to authenticated;
grant execute on function app.operation_begin(text, text, jsonb, uuid, text[]) to authenticated;
grant execute on function app.operation_resume(uuid) to authenticated;
grant execute on function app.operation_finish(uuid, text, jsonb) to authenticated;
grant execute on function app.operation_mark_undone(uuid) to authenticated;

alter table app.core_operations enable row level security;

-- Read only: rows are written by the functions above, never directly.
grant select on app.core_operations to authenticated;

-- Own operations (same user and key), and operations on subjects the actor may read (history,
-- undo of a colleague's change).
create policy core_operations_select on app.core_operations
  for select to authenticated
  using (app.operation_visible(user_id, key_id, subject));

-- Audited tables ----------------------------------------------------------------------------

-- Filled only by app.enable_audit (migrations). Not sensitive: readable by every signed-in user.
create table app.core_audited_tables (
  table_name text primary key,
  subject text not null check (subject ~ '^[a-z][a-z0-9_]*$'),
  id_column text not null default 'id',
  -- Never copied into the audit log nor counted as a change (e.g. a key's last use).
  excluded_columns text[] not null default '{}'
);

alter table app.core_audited_tables enable row level security;
grant select on app.core_audited_tables to authenticated;
create policy core_audited_tables_select on app.core_audited_tables
  for select to authenticated
  using (true);

-- The audit log --------------------------------------------------------------------------------

-- Append-only: written by app.audit_row only, never updated or deleted (guard below), no FK to
-- users (history outlives the account). operation_id is NULL only for actor type `system`.
create table app.core_audit_log (
  id bigint generated always as identity primary key,
  operation_id uuid references app.core_operations (id),
  subject text not null,
  table_name text not null,
  record_id uuid not null,
  action text not null check (action in ('insert', 'update', 'delete')),
  before jsonb,
  after jsonb,
  changed_fields text[] not null default '{}',
  actor_type text not null check (actor_type in ('human', 'agent', 'integration', 'system')),
  user_id uuid,
  key_id uuid,
  key_name text,
  created_at timestamptz not null default now(),
  constraint core_audit_log_operation check (actor_type = 'system' or operation_id is not null)
);

create index core_audit_log_record_idx on app.core_audit_log (subject, record_id, id);
create index core_audit_log_operation_idx on app.core_audit_log (operation_id, id);

create function app.core_audit_log_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception using errcode = '42501', message = 'the audit log is append-only';
end
$$;

revoke execute on function app.core_audit_log_append_only() from public;

create trigger core_audit_log_no_update
  before update or delete on app.core_audit_log
  for each row execute function app.core_audit_log_append_only();
create trigger core_audit_log_no_truncate
  before truncate on app.core_audit_log
  for each statement execute function app.core_audit_log_append_only();

alter table app.core_audit_log enable row level security;
grant select on app.core_audit_log to authenticated;

-- An entry is visible to whoever may read its subject (12.3). The full audit page (2.7) also
-- requires the `audit` capability, checked by the page.
create policy core_audit_log_select on app.core_audit_log
  for select to authenticated
  using (app.can(subject, 'read'));

-- The audit trigger ---------------------------------------------------------------------------

-- AFTER INSERT/UPDATE/DELETE on every audited table. Refuses a write without actor context, a
-- write by a person, agent or integration outside an operation, and a write attached to an
-- operation that is not open for the acting user and key. An update that changes no column
-- (other than updated_at / updated_by and excluded columns) writes no entry: nothing changed.
create function app.audit_row()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_table text := tg_table_schema || '.' || tg_table_name;
  v_actor text := app.actor_type();
  v_op uuid := app.current_operation_id();
  v_config app.core_audited_tables;
  v_skip text[];
  v_before jsonb;
  v_after jsonb;
  v_changed text[];
  v_row jsonb;
begin
  select * into v_config from app.core_audited_tables t where t.table_name = v_table;
  if not found then
    raise exception using errcode = '55000', message = format('table %s is not registered for audit', v_table);
  end if;
  if v_actor not in ('human', 'agent', 'integration', 'system') then
    raise exception using errcode = '42501', message = 'audited write without actor context';
  end if;
  if v_op is null and v_actor <> 'system' then
    raise exception using errcode = '42501', message = 'audited write outside an operation';
  end if;
  if v_op is not null and not app.operation_is_open_for_actor(v_op) then
    raise exception using errcode = '42501', message = 'operation is not open for this actor';
  end if;

  v_skip := v_config.excluded_columns;
  if tg_op <> 'INSERT' then
    v_before := to_jsonb(old) - v_skip;
  end if;
  if tg_op <> 'DELETE' then
    v_after := to_jsonb(new) - v_skip;
  end if;

  if tg_op = 'UPDATE' then
    select coalesce(array_agg(k order by k), '{}') into v_changed
    from jsonb_object_keys(v_after) as k
    where k not in ('updated_at', 'updated_by')
      and (v_before -> k) is distinct from (v_after -> k);
    if cardinality(v_changed) = 0 then
      return null;
    end if;
  else
    v_row := coalesce(v_after, v_before);
    select coalesce(array_agg(k order by k), '{}') into v_changed
    from jsonb_object_keys(v_row) as k
    where k not in ('created_at', 'created_by', 'updated_at', 'updated_by')
      and v_row -> k <> 'null'::jsonb;
  end if;

  insert into app.core_audit_log
    (operation_id, subject, table_name, record_id, action, before, after, changed_fields,
     actor_type, user_id, key_id, key_name)
  values (
    v_op, v_config.subject, v_table,
    (coalesce(v_after, v_before) ->> v_config.id_column)::uuid,
    lower(tg_op), v_before, v_after, v_changed,
    v_actor, auth.uid(), app.current_key_id(), nullif(current_setting('app.key_name', true), '')
  );
  return null;
end
$$;

revoke execute on function app.audit_row() from public;

-- Registers a table for audit and installs its triggers: app.touch_row (housekeeping columns,
-- when the table has them) and app.audit_row. Modules call it in their migrations:
--   select app.enable_audit('app.crm_contacts', 'crm_contact');
-- Only the migration owner may call it (no grant).
create function app.enable_audit(
  target regclass,
  subject text,
  id_column text default 'id',
  excluded_columns text[] default '{}'
)
returns void
language plpgsql
volatile
set search_path = ''
as $$
#variable_conflict use_variable
declare
  v_schema text;
  v_table text;
  v_name text;
  v_columns text[];
begin
  select n.nspname, c.relname into v_schema, v_table
  from pg_catalog.pg_class c
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  where c.oid = target;
  v_name := v_schema || '.' || v_table;

  select array_agg(a.attname::text) into v_columns
  from pg_catalog.pg_attribute a
  where a.attrelid = target and a.attnum > 0 and not a.attisdropped;

  if not exists (
    select 1 from pg_catalog.pg_attribute a
    where a.attrelid = target and a.attname = id_column and not a.attisdropped
      and a.atttypid = 'uuid'::regtype
  ) then
    raise exception using errcode = '22023', message = format('%s has no uuid column %s', v_name, id_column);
  end if;

  insert into app.core_audited_tables as t (table_name, subject, id_column, excluded_columns)
  values (v_name, subject, id_column, coalesce(excluded_columns, '{}'))
  on conflict (table_name) do update
    set subject = excluded.subject,
        id_column = excluded.id_column,
        excluded_columns = excluded.excluded_columns;

  if v_columns @> array['created_at', 'created_by', 'updated_at', 'updated_by'] then
    execute format('drop trigger if exists %I on %s', v_table || '_touch_row', target);
    execute format(
      'create trigger %I before insert or update on %s for each row execute function app.touch_row()',
      v_table || '_touch_row', target
    );
  end if;
  execute format('drop trigger if exists %I on %s', v_table || '_audit', target);
  execute format(
    'create trigger %I after insert or update or delete on %s for each row execute function app.audit_row()',
    v_table || '_audit', target
  );
end
$$;

revoke execute on function app.enable_audit(regclass, text, text, text[]) from public;

-- The subjects an operation's audit entries touch, with their number of entries, for an
-- operation the actor may see. Undo checks the actor's rights on every one of them before it
-- reads the entries under RLS, so no entry can be silently left out of an undo.
create function app.operation_audit_subjects(op uuid)
returns table (subject text, entries bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select a.subject, count(*)
  from app.core_audit_log a
  where a.operation_id = op
    and exists (
      select 1 from app.core_operations o
      where o.id = op and app.operation_visible(o.user_id, o.key_id, o.subject)
    )
  group by a.subject
  order by a.subject
$$;

revoke execute on function app.operation_audit_subjects(uuid) from public;
grant execute on function app.operation_audit_subjects(uuid) to authenticated;
