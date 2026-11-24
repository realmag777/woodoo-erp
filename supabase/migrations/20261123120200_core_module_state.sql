-- Core: enabled state of modules (DIRECTRICES 1.7, 2.3). A module without a row is enabled.
-- Changing the state needs the `modules` capability; reading it is open to every signed-in
-- user and, through app.module_states(), to the server before authentication (the registry
-- loads it at boot). Module states are not sensitive.

create table app.core_module_state (
  module_id text primary key check (module_id ~ '^[a-z][a-z0-9_]*$'),
  enabled boolean not null,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id) on delete set null
);

create trigger core_module_state_audit_columns
  before insert or update on app.core_module_state
  for each row execute function app.set_audit_columns();

alter table app.core_module_state enable row level security;

grant select, insert, update, delete on app.core_module_state to authenticated;

create policy core_module_state_select on app.core_module_state
  for select to authenticated
  using (true);

create policy core_module_state_insert on app.core_module_state
  for insert to authenticated
  with check ((select app.can('modules', 'write')));

create policy core_module_state_update on app.core_module_state
  for update to authenticated
  using ((select app.can('modules', 'write')))
  with check ((select app.can('modules', 'write')));

create policy core_module_state_delete on app.core_module_state
  for delete to authenticated
  using ((select app.can('modules', 'write')));

create function app.module_states()
returns table (module_id text, enabled boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select s.module_id, s.enabled from app.core_module_state s
$$;

revoke execute on function app.module_states() from public;
grant execute on function app.module_states() to anon, authenticated;
