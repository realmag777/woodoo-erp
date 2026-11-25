-- Core: users admin, the last-admin guard, the module manager and audited permissions
-- (stage 2.6b; DIRECTRICES 1.7, 2.3, 2.6, 3.4, 3.6, 14.3).
--
-- 1. Profiles: a new profile gets the company's default language; a person without write on
--    core.user changes their own profile only under a `profile_self` operation (or its undo);
--    deactivating a profile ends that user's sessions and disables their access keys; the last
--    active admin can be neither deactivated, demoted nor deleted — on every path.
-- 2. Access keys: `disabled_at`, set when the owner is deactivated; only the owner clears it
--    (re-enables the key). A disabled key is not usable, like a revoked or expired one.
-- 3. app.core_module_state and app.core_role_permissions: a uuid `id` (the natural keys stay
--    unique), a `custom` column, audit (subjects core.module_state, core.role_permission). People
--    change them only inside operations (the record service: module toggles, role overrides) and
--    never delete them; the admin role always keeps `users` and write on core.user.
-- 4. Both subjects are refused to access keys by name, like the other administration subjects.

-- 1. Profiles -------------------------------------------------------------------------------------

-- New users get the language of first visits from Settings (DIRECTRICES 4.3), not a fixed `es`.
alter table app.core_profiles
  alter column locale set default coalesce(app.default_language(), 'es');

-- Whether the operation open in this transaction is limited to the profile of `target` (a
-- profile_self operation of that person, or the undo of one). Answers only about the caller's
-- own transaction, so it is granted to `authenticated` for the profile guard below.
create function app.current_operation_is_self(target uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(app.operation_self_scope(app.current_operation_id()) = target, false)
$$;

revoke execute on function app.current_operation_is_self(uuid) from public;
grant execute on function app.current_operation_is_self(uuid) to authenticated;

-- Same function as in 20261127120000_core_settings.sql, plus one rule: without write on
-- core.user a person's own changes belong to a profile_self operation (or its undo), so they are
-- never filed under another subject's operation.
create or replace function app.core_profiles_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user = 'authenticated' and not app.can('core.user', 'write') then
    if (to_jsonb(new) - array['display_name', 'locale', 'updated_at', 'updated_by'])
      is distinct from (to_jsonb(old) - array['display_name', 'locale', 'updated_at', 'updated_by'])
    then
      raise exception using errcode = '42501', message = 'without write on core.user a person changes only their own name and language';
    end if;
    if not app.current_operation_is_self(old.user_id) then
      raise exception using errcode = '42501', message = 'an own profile change belongs to a profile_self operation';
    end if;
  end if;
  return new;
end
$$;

-- Deactivation ends every session of the user at once (their next request is signed out: the
-- session check of every request, core/auth/session-store.ts, finds no session) and disables
-- their access keys. Runs on every path — the users page, a form, an undo, direct SQL — as the
-- function's owner: auth.sessions belongs to Supabase Auth, and the keys are another user's.
-- Reactivation brings neither back: sessions are gone, keys stay disabled until their owner
-- re-enables them.
create function app.core_profiles_deactivated()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Refresh tokens go with their session (foreign key, on delete cascade).
  delete from auth.sessions s where s.user_id = new.user_id;
  update app.core_access_keys k
  set disabled_at = now()
  where k.user_id = new.user_id and k.revoked_at is null and k.disabled_at is null;
  return null;
end
$$;

revoke execute on function app.core_profiles_deactivated() from public;

create trigger core_profiles_deactivated
  after update of is_active on app.core_profiles
  for each row
  when (old.is_active and not new.is_active)
  execute function app.core_profiles_deactivated();

-- The last active admin stays an active admin: no deactivation, no other role, no delete — by a
-- form, the users page, an undo, a cascade from Supabase Auth or direct SQL, whoever runs it.
-- Two admins demoting each other at once are serialised by a transaction lock, so the second
-- sees the first one's change. That relies on READ COMMITTED (Postgres' default, used by every
-- connection of the app and the pooler): the check after the lock takes a new snapshot, which
-- includes the first transaction committed meanwhile. Under REPEATABLE READ / SERIALIZABLE the
-- snapshot would be older than the lock. Named, so the app explains the refusal
-- (records/db-errors.ts).
create function app.core_profiles_last_admin()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.role = 'admin' and old.is_active
    and (tg_op = 'DELETE' or new.role <> 'admin' or not new.is_active)
  then
    perform pg_advisory_xact_lock(hashtext('app.core_profiles:last_admin'));
    if not exists (
      select 1 from app.core_profiles p
      where p.role = 'admin' and p.is_active and p.user_id <> old.user_id
    ) then
      raise exception using errcode = '23514', message = 'the last active admin stays an active admin',
        constraint = 'core_profiles_last_admin';
    end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end
$$;

revoke execute on function app.core_profiles_last_admin() from public;

create trigger core_profiles_last_admin
  before update or delete on app.core_profiles
  for each row execute function app.core_profiles_last_admin();

-- 2. Access keys ------------------------------------------------------------------------------------

alter table app.core_access_keys add column disabled_at timestamptz;

grant select (disabled_at) on app.core_access_keys to authenticated;
grant update (disabled_at) on app.core_access_keys to authenticated;

-- Same function as in 20261123120100_core_permissions.sql, plus: a disabled key is re-enabled
-- only by its owner, in person and active (an administrator may disable, never re-enable).
create or replace function app.core_access_keys_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user <> 'authenticated' then
    return new;
  end if;
  if (new.id, new.user_id, new.type, new.prefix, new.secret_hash, new.created_at, new.last_used_at)
     is distinct from
     (old.id, old.user_id, old.type, old.prefix, old.secret_hash, old.created_at, old.last_used_at)
  then
    raise exception using errcode = '42501', message = 'access key identity cannot change';
  end if;
  if old.revoked_at is not null and new.revoked_at is distinct from old.revoked_at then
    raise exception using errcode = '42501', message = 'a revoked access key stays revoked';
  end if;
  if old.expires_at is not null and old.expires_at <= now()
    and new.expires_at is distinct from old.expires_at
  then
    raise exception using errcode = '42501', message = 'an expired access key stays expired';
  end if;
  if old.user_id <> auth.uid()
    and (new.name, new.permissions, new.expires_at) is distinct from (old.name, old.permissions, old.expires_at)
  then
    raise exception using errcode = '42501', message = 'only the owner edits an access key';
  end if;
  if old.disabled_at is not null and new.disabled_at is distinct from old.disabled_at
    and (
      old.user_id <> auth.uid()
      or app.actor_type() <> 'human'
      or app.current_key_id() is not null
      or not app.is_active_user()
    )
  then
    raise exception using errcode = '42501', message = 'only the owner re-enables a disabled access key';
  end if;
  return new;
end
$$;

-- Same function as in 20261123120100_core_permissions.sql, with disabled keys not usable.
create or replace function app.access_key_lookup(key_prefix text)
returns table (
  id uuid,
  user_id uuid,
  type text,
  name text,
  secret_hash bytea,
  usable boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    k.id,
    k.user_id,
    k.type,
    k.name,
    k.secret_hash,
    k.revoked_at is null
      and k.disabled_at is null
      and (k.expires_at is null or k.expires_at > now())
      and coalesce(p.is_active, false)
  from app.core_access_keys k
  left join app.core_profiles p on p.user_id = k.user_id
  where k.prefix = key_prefix
$$;

-- 3a. Module states ---------------------------------------------------------------------------------

alter table app.core_module_state add column id uuid not null default gen_random_uuid();
alter table app.core_module_state drop constraint core_module_state_pkey;
alter table app.core_module_state add constraint core_module_state_pkey primary key (id);
alter table app.core_module_state add constraint core_module_state_module_id_key unique (module_id);
alter table app.core_module_state
  add column custom jsonb not null default '{}'::jsonb check (jsonb_typeof(custom) = 'object');

create index core_module_state_custom_gin on app.core_module_state using gin (custom jsonb_path_ops);

-- A row names one module for good.
create function app.core_module_state_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.id, new.module_id) is distinct from (old.id, old.module_id) then
    raise exception using errcode = '42501', message = 'a module state keeps its module';
  end if;
  return new;
end
$$;

revoke execute on function app.core_module_state_guard() from public;

create trigger core_module_state_guard
  before update on app.core_module_state
  for each row execute function app.core_module_state_guard();

-- Read with read on core.module_state (the registry reads every state through
-- app.module_states(), before sign-in); written with the `modules` capability and write on the
-- model (admin by default), never deleted by a person: a module without a row is enabled.
drop policy core_module_state_select on app.core_module_state;
drop policy core_module_state_insert on app.core_module_state;
drop policy core_module_state_update on app.core_module_state;
drop policy core_module_state_delete on app.core_module_state;
revoke delete on app.core_module_state from authenticated;

create policy core_module_state_select on app.core_module_state
  for select to authenticated
  using ((select app.can('core.module_state', 'read')));

create policy core_module_state_insert on app.core_module_state
  for insert to authenticated
  with check ((select app.can('modules', 'write')) and (select app.can('core.module_state', 'write')));

create policy core_module_state_update on app.core_module_state
  for update to authenticated
  using ((select app.can('modules', 'write')) and (select app.can('core.module_state', 'write')))
  with check ((select app.can('modules', 'write')) and (select app.can('core.module_state', 'write')));

select app.enable_audit('app.core_module_state', 'core.module_state');

-- 3b. Role permissions -----------------------------------------------------------------------------

alter table app.core_role_permissions add column id uuid not null default gen_random_uuid();
alter table app.core_role_permissions drop constraint core_role_permissions_pkey;
alter table app.core_role_permissions add constraint core_role_permissions_pkey primary key (id);
alter table app.core_role_permissions
  add constraint core_role_permissions_role_subject_key unique (role, subject);
alter table app.core_role_permissions
  add column custom jsonb not null default '{}'::jsonb check (jsonb_typeof(custom) = 'object');

create index core_role_permissions_custom_gin on app.core_role_permissions using gin (custom jsonb_path_ops);

-- A row keeps its role and subject (the sync may follow a subject's kind; people change the
-- level only). The admin role keeps, whoever writes, the rights whose loss nothing could undo:
-- - `users` (capability): every role override needs it (RLS of this table, the overrides
--   service) — without it no override could give anything back, this one included;
-- - write on core.role_permission: the same, for the model level of these rows (RLS, the
--   operation's subject); an undo also needs it, so a lost one could not even be undone;
-- - write on core.user: administering people (roles, deactivation) — the role-override path of
--   the last-admin rule.
-- Everything else (settings, modules, audit, undo, custom fields, every model) an admin who keeps
-- these three can give back through an override; the sync writes admin = full rights anyway.
create function app.core_role_permissions_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and app.actor_type() <> 'system'
    and (new.id, new.role, new.subject, new.kind) is distinct from (old.id, old.role, old.subject, old.kind)
  then
    raise exception using errcode = '42501', message = 'a role permission keeps its role and subject';
  end if;
  if new.role = 'admin' and new.subject in ('users', 'core.user', 'core.role_permission')
    and app.level_rank(new.level) < app.level_rank('write')
  then
    raise exception using errcode = '23514', message = 'the admin role keeps user administration',
      constraint = 'core_role_permissions_admin_kept';
  end if;
  return new;
end
$$;

revoke execute on function app.core_role_permissions_guard() from public;

create trigger core_role_permissions_guard
  before insert or update on app.core_role_permissions
  for each row execute function app.core_role_permissions_guard();

-- Read with read on core.role_permission (admin by default); written with `users` and write on
-- the model, inside an operation (audit). An undo may write a row back to source 'default'
-- (the level it had then); new rows are overrides. Rows are never deleted by a person: the
-- permission sync owns the set of rows.
drop policy core_role_permissions_select on app.core_role_permissions;
drop policy core_role_permissions_insert on app.core_role_permissions;
drop policy core_role_permissions_update on app.core_role_permissions;
drop policy core_role_permissions_delete on app.core_role_permissions;
revoke delete on app.core_role_permissions from authenticated;

create policy core_role_permissions_select on app.core_role_permissions
  for select to authenticated
  using ((select app.can('core.role_permission', 'read')));

create policy core_role_permissions_insert on app.core_role_permissions
  for insert to authenticated
  with check (
    (select app.can('users', 'write')) and (select app.can('core.role_permission', 'write'))
    and source = 'override'
  );

create policy core_role_permissions_update on app.core_role_permissions
  for update to authenticated
  using ((select app.can('users', 'write')) and (select app.can('core.role_permission', 'write')))
  with check ((select app.can('users', 'write')) and (select app.can('core.role_permission', 'write')));

select app.enable_audit('app.core_role_permissions', 'core.role_permission');

-- 4. Key-forbidden subjects ----------------------------------------------------------------------------

alter table app.core_permission_subjects
  drop constraint core_permission_subjects_admin_capabilities,
  add constraint core_permission_subjects_admin_capabilities
    check (not (key_allowed and subject in (
      'users', 'settings', 'modules', 'audit', 'core.user', 'core.settings', 'core.module_state',
      'core.role_permission'
    )));

-- Same function as in 20261127120000_core_settings.sql, with core.module_state and
-- core.role_permission refused to agents and integrations by name, and disabled keys unusable.
create or replace function app.can(subject text, level text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_user uuid := auth.uid();
  v_wanted integer := app.level_rank(can.level);
  v_actor text := app.actor_type();
  v_key_id uuid := app.current_key_id();
  v_role text;
  v_kind text;
  v_key_allowed boolean;
  v_role_level integer;
  v_key_type text;
  v_key_permissions jsonb;
  v_key_level integer;
begin
  if v_user is null or v_wanted is null or v_wanted = 0 then
    return false;
  end if;
  -- Custom field definitions: the capability decides; deleting a field (and every value it
  -- holds) is the admin's, in person.
  if can.subject = 'core.custom_field' then
    if v_wanted >= app.level_rank('delete') then
      if v_actor <> 'human' or v_key_id is not null then
        return false;
      end if;
      if not exists (
        select 1 from app.core_profiles p
        where p.user_id = v_user and p.is_active and p.role = 'admin'
      ) then
        return false;
      end if;
    end if;
    return app.can('custom_fields', 'write');
  end if;
  -- Only people administer: checked by name, before anything a row could say. core.user,
  -- core.settings, core.module_state and core.role_permission are administration too (roles,
  -- company settings, modules, permissions).
  if can.subject in (
      'users', 'settings', 'modules', 'audit', 'core.user', 'core.settings', 'core.module_state',
      'core.role_permission'
    )
    and (v_actor <> 'human' or v_key_id is not null)
  then
    return false;
  end if;

  select s.kind, s.key_allowed into v_kind, v_key_allowed
  from app.core_permission_subjects s
  where s.subject = can.subject;
  if v_kind is null then
    return false;
  end if;

  select p.role into v_role
  from app.core_profiles p
  where p.user_id = v_user and p.is_active;
  if v_role is null then
    return false;
  end if;

  select app.level_rank(rp.level) into v_role_level
  from app.core_role_permissions rp
  where rp.role = v_role and rp.subject = can.subject;
  if v_role_level is null or v_role_level < v_wanted then
    return false;
  end if;

  if v_actor = 'human' and v_key_id is null then
    return true;
  end if;
  if v_actor not in ('agent', 'integration') or v_key_id is null then
    return false;
  end if;
  if not v_key_allowed then
    return false;
  end if;

  v_key_type := case v_actor when 'agent' then 'mcp' else 'rest' end;
  select k.permissions into v_key_permissions
  from app.core_access_keys k
  where k.id = v_key_id
    and k.user_id = v_user
    and k.type = v_key_type
    and k.revoked_at is null
    and k.disabled_at is null
    and (k.expires_at is null or k.expires_at > now());
  if v_key_permissions is null then
    return false;
  end if;

  if v_kind = 'capability' then
    v_key_level := case
      when v_key_permissions -> 'capabilities' -> can.subject = 'true'::jsonb then 2
      else 0
    end;
  else
    v_key_level := coalesce(app.level_rank(v_key_permissions -> 'models' ->> can.subject), 0);
  end if;
  return v_key_level >= v_wanted;
end
$$;
