-- Core: the `app` schema and shared helpers (DIRECTRICES 2.3, 2.7, 3.1, 3.3).
--
-- Every WooDoo table lives in `app`, which PostgREST does not expose (supabase/config.toml
-- api.schemas has no `app`): the browser never reaches app data. Server code connects through
-- the pooler and runs each request as role `authenticated` (people, agents, integrations) or
-- `anon` (before authentication); both reach `app` only through grants given table by table.
-- `anon` gets no table at all, only a few SECURITY DEFINER functions.

create schema if not exists app;

revoke all on schema app from public;
grant usage on schema app to authenticated, anon;

-- Postgres lets PUBLIC execute every new function, and a per-schema default privilege cannot
-- take that away: each migration revokes it function by function and grants explicitly.
-- tests/security/rls-core.test.ts checks that no function in app is executable by PUBLIC.

-- Actor context, set per transaction by core/db (withActor / withSystem) with
-- set_config(..., true). Empty string when unset.

create function app.actor_type()
returns text
language sql
stable
set search_path = ''
as $$
  select coalesce(current_setting('app.actor_type', true), '')
$$;

create function app.current_key_id()
returns uuid
language sql
stable
set search_path = ''
as $$
  select nullif(current_setting('app.key_id', true), '')::uuid
$$;

-- Permission levels per model, each including the previous ones (DIRECTRICES 2.6).
-- NULL for anything that is not a level.
create function app.level_rank(level text)
returns integer
language sql
immutable
set search_path = ''
as $$
  select case level
    when 'none' then 0
    when 'read' then 1
    when 'write' then 2
    when 'delete' then 3
  end
$$;

-- created_at / created_by / updated_at / updated_by are set here, never by the client
-- (DIRECTRICES 3.3). auth.uid() is NULL for system jobs (withSystem, seed, sync).
create function app.set_audit_columns()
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

revoke execute on function app.actor_type() from public;
revoke execute on function app.current_key_id() from public;
revoke execute on function app.level_rank(text) from public;
revoke execute on function app.set_audit_columns() from public;
grant execute on function app.actor_type() to authenticated;
grant execute on function app.current_key_id() to authenticated;
grant execute on function app.level_rank(text) to authenticated;
