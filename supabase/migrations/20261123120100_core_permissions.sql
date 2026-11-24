-- Core: profiles and roles, role permissions, access keys and app.can (DIRECTRICES 2.3, 2.6,
-- 2.7, 3.3, 10.9). Permissions are enforced here, in the database, so the web UI, MCP and REST
-- cannot diverge: every RLS policy of an app table calls app.can('<model or capability>', level).
--
-- Levels per model: none < read < write < delete. A capability (settings, users, modules, audit,
-- custom_fields, bulk, undo, module capabilities) is stored with level 'write' when granted
-- and 'none' when not; check it with app.can('<capability>', 'write').

create domain app.user_role as text
  check (value in ('admin', 'manager', 'sales', 'warehouse', 'readonly'));

-- Profiles --------------------------------------------------------------------------------------

create table app.core_profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null check (char_length(btrim(display_name)) between 1 and 120),
  role app.user_role not null default 'readonly',
  locale text not null default 'es' check (locale ~ '^[a-z]{2}(-[A-Z]{2})?$'),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id) on delete set null
);

create trigger core_profiles_audit_columns
  before insert or update on app.core_profiles
  for each row execute function app.set_audit_columns();

-- Permission subjects and role permissions -------------------------------------------------------

-- Every subject the core and the modules declare, written only by the permission sync. A
-- capability is usable by an access key only when key_allowed: the admin capabilities of the
-- core (users, settings, modules, audit) never are, a module capability only when its manifest
-- lists it in permissions.keyAllowed (DIRECTRICES 2.6).
create table app.core_permission_subjects (
  subject text primary key check (subject ~ '^[a-z][a-z0-9_]*$'),
  kind text not null check (kind in ('model', 'capability')),
  key_allowed boolean not null default false,
  constraint core_permission_subjects_admin_capabilities
    check (not (key_allowed and subject in ('users', 'settings', 'modules', 'audit'))),
  unique (subject, kind)
);

-- Rows with source 'default' are written by `npm run db:sync-permissions` from the core and the
-- module manifests; admin overrides (Settings) are written with source 'override' and the sync
-- never touches them. A row's kind is always its subject's kind (composite foreign key): an
-- override cannot turn a capability into a model. Rows of a subject that is no longer declared
-- go with it.
create table app.core_role_permissions (
  role app.user_role not null,
  subject text not null check (subject ~ '^[a-z][a-z0-9_]*$'),
  kind text not null check (kind in ('model', 'capability')),
  level text not null check (app.level_rank(level) is not null),
  source text not null default 'default' check (source in ('default', 'override')),
  created_at timestamptz not null default now(),
  created_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id) on delete set null,
  primary key (role, subject),
  constraint core_role_permissions_subject_kind foreign key (subject, kind)
    references app.core_permission_subjects (subject, kind) on update cascade on delete cascade,
  constraint core_role_permissions_capability_level
    check (kind = 'model' or level in ('none', 'write'))
);

create trigger core_role_permissions_audit_columns
  before insert or update on app.core_role_permissions
  for each row execute function app.set_audit_columns();

-- Access keys (MCP and REST) --------------------------------------------------------------------

-- Plaintext format: wd_<type>_<prefix>_<secret>. Only sha256(secret) is stored; the secret is
-- 32 random bytes, so a fast hash is enough. The permission map is validated by core/keys (Zod):
-- { models: { <model>: level }, capabilities: { <name>: boolean }, tools?: { <name>: boolean } }.
-- Default {} grants nothing (DIRECTRICES 2.6).
create table app.core_access_keys (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  type text not null check (type in ('mcp', 'rest')),
  name text not null check (char_length(btrim(name)) between 1 and 100),
  prefix text not null unique check (prefix ~ '^[A-Za-z0-9]{8}$'),
  secret_hash bytea not null check (octet_length(secret_hash) = 32),
  permissions jsonb not null default '{}'::jsonb check (jsonb_typeof(permissions) = 'object'),
  created_at timestamptz not null default now(),
  created_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id) on delete set null,
  last_used_at timestamptz,
  expires_at timestamptz,
  revoked_at timestamptz
);

create index core_access_keys_user_id_idx on app.core_access_keys (user_id);

create trigger core_access_keys_audit_columns
  before insert or update on app.core_access_keys
  for each row execute function app.set_audit_columns();

-- Helpers ---------------------------------------------------------------------------------------

-- True when the acting user has an active profile.
create function app.is_active_user()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from app.core_profiles p where p.user_id = auth.uid() and p.is_active
  )
$$;

-- app.can(subject, level): may the acting user (and the acting key, if any) do `level` on
-- `subject`? Unknown subject, unknown level, no or inactive profile → false. With a key
-- (agent / integration), the result is the intersection of the role and the key's map: a key
-- never exceeds its owner, a role downgrade reduces it, a revoked or expired key or a key of
-- another user or of the wrong type gives false (DIRECTRICES 2.6). An agent or integration
-- never gets the core admin capabilities (users, settings, modules, audit), whatever the key map
-- says, nor a capability that is not key_allowed in app.core_permission_subjects.
create function app.can(subject text, level text)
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
  -- Only people administer: checked by name, before anything a row could say.
  if can.subject in ('users', 'settings', 'modules', 'audit')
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
    if not v_key_allowed then
      return false;
    end if;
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

-- Key lookup before authentication (core/keys verifyKey, run as `anon`). Returns the stored
-- hash for the constant-time compare in the server, and whether the key may be used at all.
create function app.access_key_lookup(key_prefix text)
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
      and (k.expires_at is null or k.expires_at > now())
      and coalesce(p.is_active, false)
  from app.core_access_keys k
  left join app.core_profiles p on p.user_id = k.user_id
  where k.prefix = key_prefix
$$;

-- Marks the acting key as used, at most once a minute. Only the key of the current
-- transaction (app.key_id, set by withActor after verification) can be touched.
create function app.access_key_touch()
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  update app.core_access_keys k
  set last_used_at = now()
  where k.id = app.current_key_id()
    and k.user_id = auth.uid()
    and (k.last_used_at is null or k.last_used_at < now() - interval '1 minute')
$$;

revoke execute on function app.is_active_user() from public;
revoke execute on function app.can(text, text) from public;
revoke execute on function app.access_key_lookup(text) from public;
revoke execute on function app.access_key_touch() from public;
grant execute on function app.is_active_user() to authenticated;
grant execute on function app.can(text, text) to authenticated;
grant execute on function app.access_key_lookup(text) to anon;
grant execute on function app.access_key_touch() to authenticated;

-- Guards for what a policy cannot express (it does not see old and new values) ----------------

-- Role, active flag and user id of a profile change only with the `users` capability; a user
-- may edit their own display name and locale.
create function app.core_profiles_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user = 'authenticated'
    and (new.user_id, new.role, new.is_active) is distinct from (old.user_id, old.role, old.is_active)
    and not app.can('users', 'write')
  then
    raise exception using errcode = '42501', message = 'profile role and status need the users capability';
  end if;
  return new;
end
$$;

revoke execute on function app.core_profiles_guard() from public;

create trigger core_profiles_guard
  before update on app.core_profiles
  for each row execute function app.core_profiles_guard();

-- Identity, type and secret of a key never change; a revoked or expired key stays so (create a
-- new key instead); last use is
-- written only by app.access_key_touch. An admin acting on another user's key may only revoke it.
create function app.core_access_keys_guard()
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
  return new;
end
$$;

revoke execute on function app.core_access_keys_guard() from public;

create trigger core_access_keys_guard
  before update on app.core_access_keys
  for each row execute function app.core_access_keys_guard();

-- Grants and Row Level Security -----------------------------------------------------------------

alter table app.core_profiles enable row level security;
alter table app.core_role_permissions enable row level security;
alter table app.core_access_keys enable row level security;
alter table app.core_permission_subjects enable row level security;

grant select, insert, update on app.core_profiles to authenticated;
grant select, insert, update, delete on app.core_role_permissions to authenticated;
-- No secret_hash for anyone acting as a user; no delete (keys are revoked, never deleted).
grant select (id, user_id, type, name, prefix, permissions, created_at, created_by, updated_at,
  updated_by, last_used_at, expires_at, revoked_at)
  on app.core_access_keys to authenticated;
grant insert (user_id, type, name, prefix, secret_hash, permissions, expires_at)
  on app.core_access_keys to authenticated;
grant update (name, permissions, expires_at, revoked_at) on app.core_access_keys to authenticated;
-- Subjects are not sensitive (createKey checks key_allowed); only the sync writes them.
grant select on app.core_permission_subjects to authenticated;

create policy core_permission_subjects_select on app.core_permission_subjects
  for select to authenticated
  using (true);

-- Profiles: everyone reads their own; an active person edits their own name and locale (the
-- guard keeps role and status); user administration needs `users`.
create policy core_profiles_select on app.core_profiles
  for select to authenticated
  using (user_id = (select auth.uid()) or (select app.can('users', 'write')));

create policy core_profiles_insert on app.core_profiles
  for insert to authenticated
  with check ((select app.can('users', 'write')));

create policy core_profiles_update on app.core_profiles
  for update to authenticated
  using (
    (
      user_id = (select auth.uid())
      and (select app.actor_type()) = 'human'
      and (select app.is_active_user())
    )
    or (select app.can('users', 'write'))
  )
  with check (
    (
      user_id = (select auth.uid())
      and (select app.actor_type()) = 'human'
      and (select app.is_active_user())
    )
    or (select app.can('users', 'write'))
  );

-- Role permissions: read and override with `users`; only overrides are written by users.
create policy core_role_permissions_select on app.core_role_permissions
  for select to authenticated
  using ((select app.can('users', 'write')));

create policy core_role_permissions_insert on app.core_role_permissions
  for insert to authenticated
  with check ((select app.can('users', 'write')) and source = 'override');

create policy core_role_permissions_update on app.core_role_permissions
  for update to authenticated
  using ((select app.can('users', 'write')))
  with check ((select app.can('users', 'write')) and source = 'override');

create policy core_role_permissions_delete on app.core_role_permissions
  for delete to authenticated
  using ((select app.can('users', 'write')) and source = 'override');

-- Access keys: managed by people only (never by an agent or integration with a key). Owners see
-- and manage their own; `users` sees all and may revoke any (the guard limits it to revoking).
create policy core_access_keys_select on app.core_access_keys
  for select to authenticated
  using (
    (select app.actor_type()) = 'human'
    and (user_id = (select auth.uid()) or (select app.can('users', 'write')))
  );

create policy core_access_keys_insert on app.core_access_keys
  for insert to authenticated
  with check (
    (select app.actor_type()) = 'human'
    and user_id = (select auth.uid())
    and (select app.is_active_user())
  );

create policy core_access_keys_update on app.core_access_keys
  for update to authenticated
  using (
    (select app.actor_type()) = 'human'
    and (user_id = (select auth.uid()) or (select app.can('users', 'write')))
  )
  with check (
    (select app.actor_type()) = 'human'
    and (user_id = (select auth.uid()) or (select app.can('users', 'write')))
  );
