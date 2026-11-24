-- Core: the model engine (stage 2.4, DIRECTRICES 1.6, 2.3, 2.6, 3.4, 11.1).
--
-- 1. Subjects may be `<module>.<model>` (`crm.contact`, `core.user`) wherever subjects are
--    stored; capabilities and operation kinds stay single names.
-- 2. app.can: an access key never reaches a model whose subject is not key_allowed (written by
--    the permission sync from each model definition's `keyAccess`), as for capabilities.
-- 3. The first real model, `core.user`, on app.core_profiles: a `custom` JSONB column with one
--    GIN index (11.1), RLS by the model subject `core.user` (default: admin only), audited, and
--    the e-mail readable through app.user_email() for whoever may read the profile.
-- 4. Audit: a delete by Supabase Auth itself (its own connection, role supabase_auth_admin,
--    deleting a user removes the profile through the foreign key) is recorded as `system`.

-- 1. Subject format ------------------------------------------------------------------------------

alter table app.core_permission_subjects
  drop constraint core_permission_subjects_subject_check,
  add constraint core_permission_subjects_subject_check
    check (subject ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)?$' and char_length(subject) <= 64);

alter table app.core_role_permissions
  drop constraint core_role_permissions_subject_check,
  add constraint core_role_permissions_subject_check
    check (subject ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)?$' and char_length(subject) <= 64);

alter table app.core_operations
  drop constraint core_operations_subject_check,
  add constraint core_operations_subject_check
    check (subject ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)?$' and char_length(subject) <= 64);

alter table app.core_audited_tables
  drop constraint core_audited_tables_subject_check,
  add constraint core_audited_tables_subject_check
    check (subject ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)?$' and char_length(subject) <= 64);

alter table app.core_previews
  drop constraint core_previews_subject_check,
  add constraint core_previews_subject_check
    check (subject ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)?$' and char_length(subject) <= 64);

-- 2. app.can: key_allowed applies to models too; core.user is people-only ----------------------

-- core.user (the user records) joins the core admin subjects that no access key may ever carry:
-- write on it sets roles, so it is administration (DIRECTRICES 2.6).
alter table app.core_permission_subjects
  drop constraint core_permission_subjects_admin_capabilities,
  add constraint core_permission_subjects_admin_capabilities
    check (not (key_allowed and subject in ('users', 'settings', 'modules', 'audit', 'core.user')));

-- Same function as in 20261123120100_core_permissions.sql, except that a key is refused any
-- subject — model or capability — that is not key_allowed, and core.user is refused to agents
-- and integrations by name, like the core admin capabilities.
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
  -- Only people administer: checked by name, before anything a row could say. core.user is
  -- the user records themselves: write on it sets roles, so it is administration too.
  if can.subject in ('users', 'settings', 'modules', 'audit', 'core.user')
    and (v_actor <> 'human' or v_key_id is not null)
  then
    return false;
  end if;

  -- The kind comes from the subjects (written only by the sync), never from a role row.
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
  -- A subject keys may never carry (core admin models such as core.user, people-only
  -- capabilities): refused whatever the key map says.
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

-- 3. core.user on app.core_profiles ----------------------------------------------------------------

alter table app.core_profiles
  add column custom jsonb not null default '{}'::jsonb check (jsonb_typeof(custom) = 'object');

create index core_profiles_custom_gin on app.core_profiles using gin (custom jsonb_path_ops);

-- The e-mail of a user (Supabase Auth's table is not readable as `authenticated`): only for the
-- user themself or whoever may read `core.user`; NULL otherwise.
create function app.user_email(target uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select u.email::text
  from auth.users u
  where u.id = target
    and (target = auth.uid() or app.can('core.user', 'read'))
$$;

revoke execute on function app.user_email(uuid) from public;
grant execute on function app.user_email(uuid) to authenticated;

-- Role, active flag and user id change only with write on `core.user`; a user may edit their own
-- display name and locale.
create or replace function app.core_profiles_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user = 'authenticated'
    and (new.user_id, new.role, new.is_active) is distinct from (old.user_id, old.role, old.is_active)
    and not app.can('core.user', 'write')
  then
    raise exception using errcode = '42501', message = 'profile role and status need write on core.user';
  end if;
  return new;
end
$$;

-- Profiles: everyone reads their own; an active person edits their own name and locale (the guard
-- keeps role and status); other profiles need the model levels of `core.user`.
drop policy core_profiles_select on app.core_profiles;
drop policy core_profiles_insert on app.core_profiles;
drop policy core_profiles_update on app.core_profiles;

create policy core_profiles_select on app.core_profiles
  for select to authenticated
  using (user_id = (select auth.uid()) or (select app.can('core.user', 'read')));

create policy core_profiles_insert on app.core_profiles
  for insert to authenticated
  with check ((select app.can('core.user', 'write')));

create policy core_profiles_update on app.core_profiles
  for update to authenticated
  using (
    (
      user_id = (select auth.uid())
      and (select app.actor_type()) = 'human'
      and (select app.is_active_user())
    )
    or (select app.can('core.user', 'write'))
  )
  with check (
    (
      user_id = (select auth.uid())
      and (select app.actor_type()) = 'human'
      and (select app.is_active_user())
    )
    or (select app.can('core.user', 'write'))
  );

-- 4. Audit: cascaded deletes of privileged jobs --------------------------------------------------------

-- Same function as in 20261124120000_core_operations_audit.sql, plus one rule: a DELETE without
-- any actor context on Supabase Auth's own connection (session user supabase_auth_admin: the
-- Auth admin API deleting a user, which cascades to the profile) is recorded as `system`.
-- Any other write without actor context is still refused.
create or replace function app.audit_row()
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
  -- session_user, not current_user: inside this SECURITY DEFINER function current_user is its owner.
  if v_actor = '' and tg_op = 'DELETE' and session_user = 'supabase_auth_admin' then
    v_actor := 'system';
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

select app.enable_audit('app.core_profiles', 'core.user', 'user_id');
