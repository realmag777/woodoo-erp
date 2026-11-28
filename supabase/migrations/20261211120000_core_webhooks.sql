-- Outgoing webhooks (stage 8b, DIRECTRICES 10.5, 14.4, 2.3): subscriptions to the domain events
-- of the enabled modules, and one delivery per subscription and event, delivered from the event
-- outbox by a system job (core/webhooks/deliver.ts, job `webhooks-deliver`).
--
-- Like access keys, a webhook is configuration, not a business record: its writes are not
-- operations of the history (no undo); `created_by` / `updated_by` say who. Only a person with the
-- `settings` capability (an admin, never a key) manages them. The signing secret is stored
-- encrypted by the app (AES-256-GCM, key from WEBHOOK_SECRET_KEY) and is not readable through
-- the API roles at all (no column grant); the person sees it once, when it is created.

create table app.core_webhooks (
  id uuid primary key default gen_random_uuid(),
  url text not null check (char_length(url) between 8 and 2000 and url ~ '^https?://'),
  events text[] not null check (
    cardinality(events) between 1 and 50
    and array_position(events, null) is null
  ),
  secret_encrypted bytea not null check (octet_length(secret_encrypted) between 29 and 200),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id) on delete set null
);

create trigger core_webhooks_touch_row
  before insert or update on app.core_webhooks
  for each row execute function app.touch_row();

-- One delivery per webhook and outbox event: its state, the number of attempts and the last
-- answer. `pending` until delivered (2xx) or `failed` after the last retry (1 min, 5 min, 30 min,
-- 2 h, 12 h). The event and its payload stay in the outbox row.
create table app.core_webhook_deliveries (
  id uuid primary key default gen_random_uuid(),
  webhook_id uuid not null references app.core_webhooks (id) on delete cascade,
  outbox_id bigint not null references app.core_event_outbox (id),
  event text not null,
  status text not null default 'pending' check (status in ('pending', 'delivered', 'failed')),
  attempts integer not null default 0 check (attempts between 0 and 100),
  next_attempt_at timestamptz not null default now(),
  last_attempt_at timestamptz,
  response_code integer check (response_code between 100 and 599),
  response_ms integer check (response_ms >= 0),
  error text check (char_length(error) <= 60),
  delivered_at timestamptz,
  created_at timestamptz not null default now(),
  unique (webhook_id, outbox_id)
);

create index core_webhook_deliveries_due_idx on app.core_webhook_deliveries (next_attempt_at)
  where status = 'pending';
create index core_webhook_deliveries_webhook_idx
  on app.core_webhook_deliveries (webhook_id, created_at desc);

alter table app.core_webhooks enable row level security;
alter table app.core_webhook_deliveries enable row level security;

-- People with `settings` (admins, in person) manage webhooks and read the delivery log.
create policy core_webhooks_select on app.core_webhooks
  for select to authenticated
  using ((select app.actor_type()) = 'human' and (select app.can('settings', 'write')));
create policy core_webhooks_insert on app.core_webhooks
  for insert to authenticated
  with check ((select app.actor_type()) = 'human' and (select app.can('settings', 'write')));
create policy core_webhooks_update on app.core_webhooks
  for update to authenticated
  using ((select app.actor_type()) = 'human' and (select app.can('settings', 'write')))
  with check ((select app.actor_type()) = 'human' and (select app.can('settings', 'write')));
create policy core_webhooks_delete on app.core_webhooks
  for delete to authenticated
  using ((select app.actor_type()) = 'human' and (select app.can('settings', 'write')));

create policy core_webhook_deliveries_select on app.core_webhook_deliveries
  for select to authenticated
  using ((select app.actor_type()) = 'human' and (select app.can('settings', 'write')));

-- The secret is written once and never read back through the API roles.
grant select (id, url, events, active, created_at, created_by, updated_at, updated_by)
  on app.core_webhooks to authenticated;
grant insert (url, events, secret_encrypted) on app.core_webhooks to authenticated;
grant update (active) on app.core_webhooks to authenticated;
grant delete on app.core_webhooks to authenticated;
grant select on app.core_webhook_deliveries to authenticated;

-- "Retry" in the delivery log: a failed delivery is tried once more at the next run. The only
-- write a person makes to a delivery; same guard as the policies.
create function app.webhook_delivery_retry(delivery uuid)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_found boolean;
begin
  if app.actor_type() <> 'human' or not app.can('settings', 'write') then
    return false;
  end if;
  update app.core_webhook_deliveries d
  set status = 'pending', next_attempt_at = now()
  where d.id = delivery and d.status = 'failed'
    and exists (select 1 from app.core_webhooks w where w.id = d.webhook_id and w.active)
  returning true into v_found;
  return coalesce(v_found, false);
end
$$;

revoke execute on function app.webhook_delivery_retry(uuid) from public;
grant execute on function app.webhook_delivery_retry(uuid) to authenticated;
