-- Core: change-set previews with confirmation tokens, and the event outbox (DIRECTRICES 1.4,
-- 2.3, 6.3, 10.5, 13.1).

-- Previews ---------------------------------------------------------------------------------------

-- A preview stores the exact change set the user (or agent) saw, its count and the sha256 of a
-- random confirmation token (the token itself is shown once and never stored). Apply needs the
-- token, the same user and key, an unexpired and unused preview, and the exact count.
-- user_id, key_id, created_at and expires_at are stamped here from the transaction, never by
-- the client.
create table app.core_previews (
  id uuid primary key default gen_random_uuid(),
  token_hash bytea not null unique check (octet_length(token_hash) = 32),
  operation_kind text not null check (operation_kind ~ '^[a-z][a-z0-9_]*$'),
  subject text not null check (subject ~ '^[a-z][a-z0-9_]*$'),
  change_set jsonb not null check (jsonb_typeof(change_set) = 'object'),
  change_set_hash bytea not null check (octet_length(change_set_hash) = 32),
  record_count integer not null check (record_count > 0),
  user_id uuid not null references auth.users (id) on delete cascade,
  key_id uuid references app.core_access_keys (id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz
);

create index core_previews_user_id_idx on app.core_previews (user_id, expires_at);

create function app.core_previews_stamp()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.user_id := auth.uid();
  new.key_id := app.current_key_id();
  new.created_at := now();
  new.expires_at := now() + interval '15 minutes';
  new.used_at := null;
  return new;
end
$$;

revoke execute on function app.core_previews_stamp() from public;

create trigger core_previews_stamp
  before insert on app.core_previews
  for each row execute function app.core_previews_stamp();

-- A preview is consumed once: only used_at changes, from NULL, and never after expiry.
create function app.core_previews_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user <> 'authenticated' then
    return new;
  end if;
  if (new.id, new.token_hash, new.operation_kind, new.subject, new.change_set,
      new.change_set_hash, new.record_count, new.user_id, new.key_id, new.created_at,
      new.expires_at)
     is distinct from
     (old.id, old.token_hash, old.operation_kind, old.subject, old.change_set,
      old.change_set_hash, old.record_count, old.user_id, old.key_id, old.created_at,
      old.expires_at)
  then
    raise exception using errcode = '42501', message = 'a preview cannot change';
  end if;
  if old.used_at is not null or new.used_at is null then
    raise exception using errcode = '42501', message = 'a preview is used once';
  end if;
  if old.expires_at <= now() then
    raise exception using errcode = '42501', message = 'an expired preview cannot be used';
  end if;
  return new;
end
$$;

revoke execute on function app.core_previews_guard() from public;

create trigger core_previews_guard
  before update on app.core_previews
  for each row execute function app.core_previews_guard();

alter table app.core_previews enable row level security;

grant select, delete on app.core_previews to authenticated;
grant insert (token_hash, operation_kind, subject, change_set, change_set_hash, record_count)
  on app.core_previews to authenticated;
grant update (used_at) on app.core_previews to authenticated;

-- A preview belongs to one user and one key (or no key: the person in the web UI). Another
-- user, or the same user through another key, does not see it, so cannot apply it (IDOR).
create policy core_previews_select on app.core_previews
  for select to authenticated
  using (
    user_id = (select auth.uid())
    and key_id is not distinct from (select app.current_key_id())
  );

create policy core_previews_insert on app.core_previews
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and key_id is not distinct from (select app.current_key_id())
    and (select app.is_active_user())
  );

create policy core_previews_update on app.core_previews
  for update to authenticated
  using (
    user_id = (select auth.uid())
    and key_id is not distinct from (select app.current_key_id())
  )
  with check (
    user_id = (select auth.uid())
    and key_id is not distinct from (select app.current_key_id())
  );

-- Own previews may be deleted (housekeeping of expired ones).
create policy core_previews_delete on app.core_previews
  for delete to authenticated
  using (
    user_id = (select auth.uid())
    and key_id is not distinct from (select app.current_key_id())
  );

-- Event outbox -----------------------------------------------------------------------------------

-- Every emitted domain event, written in the transaction of the change that caused it, so an
-- event exists exactly when its change was committed (DIRECTRICES 1.4). Webhook delivery (stage
-- 8) reads the deliverable rows as a system job; nobody acting as a user reads this table.
create table app.core_event_outbox (
  id bigint generated always as identity primary key,
  event text not null
    check (event ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$' and char_length(event) <= 200),
  payload jsonb not null,
  operation_id uuid references app.core_operations (id),
  deliverable boolean not null default false,
  created_at timestamptz not null default now(),
  delivered_at timestamptz,
  attempts integer not null default 0 check (attempts >= 0),
  next_attempt_at timestamptz not null default now(),
  last_error text
);

create index core_event_outbox_pending_idx on app.core_event_outbox (next_attempt_at)
  where deliverable and delivered_at is null;

-- RLS on and no policy: no direct access for anon or authenticated (DIRECTRICES 2.3).
alter table app.core_event_outbox enable row level security;

-- Appends one event, stamped with the transaction's operation. The only write path.
create function app.outbox_append(event text, payload jsonb, deliverable boolean)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_variable
begin
  if app.actor_type() not in ('human', 'agent', 'integration', 'system') then
    raise exception using errcode = '42501', message = 'an event needs an actor';
  end if;
  -- A person, agent or integration emits only inside an open operation of their own: an event
  -- exists only for a write that happened (deliverable comes from the server's module registry).
  if app.actor_type() <> 'system' and not app.operation_is_open_for_actor(app.current_operation_id()) then
    raise exception using errcode = '42501', message = 'an event needs an open operation';
  end if;
  insert into app.core_event_outbox (event, payload, operation_id, deliverable)
  values (event, coalesce(payload, 'null'::jsonb), app.current_operation_id(), coalesce(deliverable, false));
end
$$;

revoke execute on function app.outbox_append(text, jsonb, boolean) from public;
grant execute on function app.outbox_append(text, jsonb, boolean) to authenticated;
