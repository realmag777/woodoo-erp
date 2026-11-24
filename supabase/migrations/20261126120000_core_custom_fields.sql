-- Core: custom fields without code (stage 2.5, DIRECTRICES 2.3, 2.6, 3.4, 3.6, 11).
--
-- 1. app.can: the definitions' subject `core.custom_field` follows the `custom_fields`
--    capability; its `delete` level (hard delete of a field and its values) is for a person with
--    the admin role only, never for an access key.
-- 2. app.core_custom_fields: field definitions in metadata (11.1). Values live in each model
--    table's `custom` JSONB (one GIN index per table, created by the model's own migration).
--    A key is unique per model and never reused: a hard delete leaves a tombstone
--    (`deleted_at`), which undo can bring back with the values (3.6).
-- 3. Value counts for the service (type change, options in use, hard delete preview).
-- 4. A guard for what policies cannot express: identity never changes, the type only while no
--    record holds a value, an option value only while no record uses it, hard delete only for
--    the admin, a tombstone stays as it is, and at most 50 definitions per model (archived ones
--    count, tombstones do not).
-- 5. RLS: definitions are read by whoever may read the model; written with `custom_fields` and
--    write on the model, so a field never opens values to anyone the model itself would refuse.
--    Audited under the subject `core.custom_field`.

-- 1. app.can ------------------------------------------------------------------------------------

-- Same function as in 20261125120000_core_model_engine.sql, plus the first block: the subject
-- `core.custom_field` (definitions, their operations and their audit entries) is answered by the
-- `custom_fields` capability — for people and, through the key map, for agents and integrations
-- (MCP custom_fields_* tools) — and its `delete` level only for a person without key whose role
-- is admin.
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

-- 2. Definitions ------------------------------------------------------------------------------

create table app.core_custom_fields (
  id uuid primary key default gen_random_uuid(),
  -- The model (`<module>.<model>`); its table comes from app.core_audited_tables.
  subject text not null
    check (subject ~ '^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$' and char_length(subject) <= 64),
  -- The key inside `custom`; unique per model and never reused (see deleted_at).
  key text not null check (key ~ '^[a-z][a-z0-9_]{1,39}$'),
  type text not null
    check (type in ('text', 'longtext', 'number', 'money', 'date', 'boolean', 'choice', 'multichoice')),
  -- Text per language: { "es": "Talla", "en": "Size" }; the default language is required by the
  -- service (core/custom-fields), the others fall back to it (DIRECTRICES 11.4).
  labels jsonb not null check (jsonb_typeof(labels) = 'object'),
  help jsonb not null default '{}'::jsonb check (jsonb_typeof(help) = 'object'),
  required boolean not null default false,
  -- A value of the field's type, written into new records that do not give one; NULL = none.
  default_value jsonb,
  -- Choices: [{ "value": "m", "labels": { "es": "M" } }]; values never change once used.
  options jsonb not null default '[]'::jsonb check (jsonb_typeof(options) = 'array'),
  show_in_list boolean not null default false,
  searchable boolean not null default false,
  -- Order in the form's "Custom fields" section and among the list columns.
  position integer not null default 0 check (position between 0 and 100000),
  -- Archived: hidden everywhere, values kept; restore brings it back.
  archived_at timestamptz,
  -- Hard-deleted (admin): values removed from the records, definition kept as a tombstone so
  -- the key is never reused and undo can restore both.
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id) on delete set null,
  constraint core_custom_fields_subject_key unique (subject, key),
  constraint core_custom_fields_options_for_choices
    check ((type in ('choice', 'multichoice')) = (jsonb_array_length(options) > 0))
);

create index core_custom_fields_subject_idx on app.core_custom_fields (subject, position);

-- 3. Value counts ------------------------------------------------------------------------------

-- The table of a model that can hold custom fields: registered for audit under that subject
-- and with a `custom` jsonb column. NULL for anything else.
create function app.custom_field_table(subject text)
returns regclass
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_table text;
begin
  select t.table_name into v_table
  from app.core_audited_tables t
  where t.subject = custom_field_table.subject;
  if v_table is null then
    return null;
  end if;
  if not exists (
    select 1 from pg_catalog.pg_attribute a
    where a.attrelid = v_table::regclass and a.attname = 'custom' and not a.attisdropped
      and a.atttypid = 'jsonb'::regtype
  ) then
    return null;
  end if;
  return v_table::regclass;
end
$$;

-- Records of `target` holding a value for `key` (any value, or containing `value`: a string for
-- a single choice, a one-element array for a multiple choice). Soft-deleted records count too.
-- Internal: no grant; the guard and app.custom_field_value_count call it.
create function app.custom_field_count_internal(target regclass, key text, value jsonb)
returns bigint
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_count bigint;
begin
  if value is null then
    execute format('select count(*) from %s t where t.custom ? $1', target)
      into v_count using key;
  else
    execute format(
      'select count(*) from %s t where t.custom @> jsonb_build_object($1::text, $2::jsonb)', target
    ) into v_count using key, value;
  end if;
  return v_count;
end
$$;

-- The same count for the service (preview of a type change, an option removal, a hard delete).
-- Needs `custom_fields` and read on the model.
create function app.custom_field_value_count(subject text, key text, value jsonb default null)
returns bigint
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_table regclass := app.custom_field_table(custom_field_value_count.subject);
begin
  if v_table is null then
    raise exception using errcode = '22023', message = 'not a model that holds custom fields';
  end if;
  if not (app.can('custom_fields', 'write') and app.can(custom_field_value_count.subject, 'read')) then
    raise exception using errcode = '42501', message = 'counting custom values needs custom_fields and read on the model';
  end if;
  return app.custom_field_count_internal(v_table, custom_field_value_count.key, custom_field_value_count.value);
end
$$;

revoke execute on function app.custom_field_table(text) from public;
revoke execute on function app.custom_field_count_internal(regclass, text, jsonb) from public;
revoke execute on function app.custom_field_value_count(text, text, jsonb) from public;
grant execute on function app.custom_field_value_count(text, text, jsonb) to authenticated;

-- 4. Guard ----------------------------------------------------------------------------------

-- Definitions per model a person, key or job may keep (archived count, tombstones do not).
-- Mirrored by MAX_CUSTOM_FIELDS in core/custom-fields/types.ts.
create function app.custom_field_limit()
returns integer
language sql
immutable
set search_path = ''
as $$ select 50 $$;

-- SECURITY DEFINER so the value checks see every record of the model, not only the actor's.
create function app.core_custom_fields_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_table regclass;
  v_value text;
begin
  v_table := app.custom_field_table(new.subject);
  if tg_op = 'INSERT' then
    if v_table is null then
      raise exception using errcode = '22023', message = 'custom fields need a model table with a custom column';
    end if;
    if new.deleted_at is not null then
      raise exception using errcode = '42501', message = 'a custom field is created, not deleted';
    end if;
  end if;

  -- The limit per model, for a new field and for a tombstone brought back (undo). One writer
  -- per model at a time (transaction lock), so two concurrent creations cannot both pass.
  if new.deleted_at is null and (tg_op = 'INSERT' or old.deleted_at is not null) then
    perform pg_advisory_xact_lock(hashtext('app.core_custom_fields:' || new.subject));
    if (
      select count(*) from app.core_custom_fields f
      where f.subject = new.subject and f.deleted_at is null
        and f.id is distinct from new.id
    ) >= app.custom_field_limit() then
      raise exception using errcode = '23514', message = 'too many custom fields on this model';
    end if;
  end if;
  if tg_op = 'INSERT' then
    return new;
  end if;

  if (new.id, new.subject, new.key, new.created_at, new.created_by)
     is distinct from (old.id, old.subject, old.key, old.created_at, old.created_by)
  then
    raise exception using errcode = '42501', message = 'the identity of a custom field never changes';
  end if;
  if new.deleted_at is distinct from old.deleted_at
    and app.actor_type() <> 'system'
    and not app.can('core.custom_field', 'delete')
  then
    raise exception using errcode = '42501', message = 'deleting a custom field needs the admin role';
  end if;
  if old.deleted_at is not null and new.deleted_at is not null
    and (new.type, new.labels, new.help, new.required, new.default_value, new.options,
         new.show_in_list, new.searchable, new.position, new.archived_at)
      is distinct from
        (old.type, old.labels, old.help, old.required, old.default_value, old.options,
         old.show_in_list, old.searchable, old.position, old.archived_at)
  then
    raise exception using errcode = '42501', message = 'a deleted custom field cannot change';
  end if;
  if new.type <> old.type and app.custom_field_count_internal(v_table, new.key, null) > 0 then
    raise exception using errcode = '23514', message = 'the type of a custom field cannot change while records hold a value';
  end if;
  for v_value in
    select o ->> 'value' from jsonb_array_elements(old.options) as o
    except
    select o ->> 'value' from jsonb_array_elements(new.options) as o
  loop
    if app.custom_field_count_internal(
      v_table,
      new.key,
      case when old.type = 'multichoice' then jsonb_build_array(v_value) else to_jsonb(v_value) end
    ) > 0 then
      raise exception using errcode = '23514', message = 'an option value in use cannot be removed or changed';
    end if;
  end loop;
  return new;
end
$$;

revoke execute on function app.core_custom_fields_guard() from public;
revoke execute on function app.custom_field_limit() from public;

create trigger core_custom_fields_guard
  before insert or update on app.core_custom_fields
  for each row execute function app.core_custom_fields_guard();

-- 5. Grants, Row Level Security, audit ------------------------------------------------------

alter table app.core_custom_fields enable row level security;

grant select on app.core_custom_fields to authenticated;
grant insert (subject, key, type, labels, help, required, default_value, options, show_in_list,
  searchable, position)
  on app.core_custom_fields to authenticated;
grant update (type, labels, help, required, default_value, options, show_in_list, searchable,
  position, archived_at, deleted_at)
  on app.core_custom_fields to authenticated;
-- No delete for anyone acting as a user: a hard delete is a tombstone (see deleted_at).

create policy core_custom_fields_select on app.core_custom_fields
  for select to authenticated
  using (app.can(subject, 'read'));

create policy core_custom_fields_insert on app.core_custom_fields
  for insert to authenticated
  with check ((select app.can('custom_fields', 'write')) and app.can(subject, 'write'));

create policy core_custom_fields_update on app.core_custom_fields
  for update to authenticated
  using ((select app.can('custom_fields', 'write')) and app.can(subject, 'write'))
  with check ((select app.can('custom_fields', 'write')) and app.can(subject, 'write'));

select app.enable_audit('app.core_custom_fields', 'core.custom_field');
