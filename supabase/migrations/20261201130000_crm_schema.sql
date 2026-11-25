-- Module crm (stage 3a): contacts (companies and people), pipeline stages, deals and activities.
-- Every table follows the module table recipe (modules/README.md): RLS through app.can, no hard
-- delete (soft delete guarded by the delete level), housekeeping columns and audit through
-- app.enable_audit, a `custom` JSONB with one GIN index (DIRECTRICES 2.3, 3.3, 3.4, 11.1).
--
-- Rules the definitions cannot express are guards here, so the web UI, MCP and REST meet the same
-- ones; each refusal names its constraint, which the model definitions map to a message
-- (`constraintMessages`):
-- - a contact's company is a contact of kind company, and only people have one;
-- - a deal in a lost stage has a lost reason; a deal's stage is an active stage;
-- - a stage still holding deals is not deleted;
-- - owners and assignees are active people who may read the model (app.subject_people);
-- - an activity on a deal is also on the deal's contact (so the contact card lists it).

-- Helpers -----------------------------------------------------------------------------------------

-- A list of e-mail addresses, each of the shape the core's e-mail field accepts.
create function app.crm_valid_emails(p_emails text[])
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(bool_and(e ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' and char_length(e) <= 254), true)
  from unnest(p_emails) as e
$$;

revoke execute on function app.crm_valid_emails(text[]) from public;
grant execute on function app.crm_valid_emails(text[]) to authenticated;

-- Is `p_user` an active person whose role reads `p_subject`? The same people app.subject_people
-- offers; read as the owner, so the check does not depend on reading core.user. Not granted to
-- anyone: only the guards of this migration call it.
create function app.crm_person_allowed(p_subject text, p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from app.core_profiles p
    join app.core_role_permissions rp on rp.role = p.role and rp.subject = p_subject
    where p.user_id = p_user and p.is_active and app.level_rank(rp.level) >= 1
  )
$$;

-- Called only by the guards below (SECURITY DEFINER, owned by the migration owner): nobody else.
revoke execute on function app.crm_person_allowed(text, uuid) from public;

-- Contacts ----------------------------------------------------------------------------------------

create table app.crm_contacts (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('company', 'person')),
  name text not null check (char_length(btrim(name)) between 1 and 200),
  company_id uuid references app.crm_contacts (id),
  tax_id text check (char_length(tax_id) <= 20),
  emails text[] not null default '{}' check (cardinality(emails) <= 10),
  phones text[] not null default '{}' check (cardinality(phones) <= 10),
  street text check (char_length(street) <= 200),
  postal_code text check (char_length(postal_code) <= 20),
  city text check (char_length(city) <= 100),
  province text check (char_length(province) <= 100),
  country text check (char_length(country) <= 100),
  tags text[] not null default '{}' check (cardinality(tags) <= 20),
  notes text check (char_length(notes) <= 5000),
  owner_id uuid,
  custom jsonb not null default '{}'::jsonb,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  constraint crm_contacts_emails_valid check (app.crm_valid_emails(emails)),
  constraint crm_contacts_company_only_person check (kind = 'person' or company_id is null)
);

create index crm_contacts_custom_gin on app.crm_contacts using gin (custom jsonb_path_ops);
create index crm_contacts_company_idx on app.crm_contacts (company_id) where company_id is not null;
create index crm_contacts_name_idx on app.crm_contacts (name, id);

create function app.crm_contacts_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.company_id is not null
    and (tg_op = 'INSERT' or new.company_id is distinct from old.company_id)
    and not exists (
      select 1 from app.crm_contacts c
      where c.id = new.company_id and c.kind = 'company' and c.deleted_at is null
        and c.id <> new.id
    )
  then
    raise exception using errcode = '23514', constraint = 'crm_contacts_company_kind',
      message = 'the company of a contact must be an active company';
  end if;
  if new.owner_id is not null
    and (tg_op = 'INSERT' or new.owner_id is distinct from old.owner_id)
    and app.actor_type() <> 'system'
    and not app.crm_person_allowed('crm.contact', new.owner_id)
  then
    raise exception using errcode = '23514', constraint = 'crm_contacts_owner_invalid',
      message = 'the owner must be an active person who reads contacts';
  end if;
  return new;
end
$$;

revoke execute on function app.crm_contacts_guard() from public;

create trigger crm_contacts_guard
  before insert or update on app.crm_contacts
  for each row execute function app.crm_contacts_guard();

alter table app.crm_contacts enable row level security;
grant select, insert, update on app.crm_contacts to authenticated;

create policy crm_contacts_select on app.crm_contacts
  for select to authenticated
  using ((select app.can('crm.contact', 'read')));
create policy crm_contacts_insert on app.crm_contacts
  for insert to authenticated
  with check ((select app.can('crm.contact', 'write')));
create policy crm_contacts_update on app.crm_contacts
  for update to authenticated
  using ((select app.can('crm.contact', 'write')))
  with check ((select app.can('crm.contact', 'write')));

select app.enable_audit('app.crm_contacts', 'crm.contact');
select app.enable_soft_delete_guard('app.crm_contacts', 'crm.contact');

-- Stages ------------------------------------------------------------------------------------------

create table app.crm_stages (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 60),
  position integer not null default 0 check (position between 0 and 999),
  kind text not null default 'open' check (kind in ('open', 'won', 'lost')),
  color text not null default 'draft' check (
    color in ('draft', 'sent', 'confirmed', 'partially-delivered', 'delivered', 'issued', 'paid',
      'overdue', 'cancelled')
  ),
  custom jsonb not null default '{}'::jsonb,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid
);

create index crm_stages_custom_gin on app.crm_stages using gin (custom jsonb_path_ops);
create index crm_stages_position_idx on app.crm_stages (position, id);

-- Managing the pipeline needs write on the model and the capability `crm_pipeline` (the Settings
-- section checks both); everyone who works with deals reads the stages.
alter table app.crm_stages enable row level security;
grant select, insert, update on app.crm_stages to authenticated;

create policy crm_stages_select on app.crm_stages
  for select to authenticated
  using ((select app.can('crm.stage', 'read')));
create policy crm_stages_insert on app.crm_stages
  for insert to authenticated
  with check ((select app.can('crm.stage', 'write')) and (select app.can('crm_pipeline', 'write')));
create policy crm_stages_update on app.crm_stages
  for update to authenticated
  using ((select app.can('crm.stage', 'write')) and (select app.can('crm_pipeline', 'write')))
  with check ((select app.can('crm.stage', 'write')) and (select app.can('crm_pipeline', 'write')));

select app.enable_audit('app.crm_stages', 'crm.stage');
select app.enable_soft_delete_guard('app.crm_stages', 'crm.stage');

-- The default pipeline (SPEC): fixed ids, so seeds and tests can name them. A system write
-- (DIRECTRICES 3.4), set in the same statement before the rows change.
with actor as (
  select set_config('app.actor_type', 'system', true) as actor_type
)
insert into app.crm_stages (id, name, position, kind, color)
select v.id, v.name, v.position, v.kind, v.color
from (
  values
    ('6a1f0000-0000-4000-8000-000000000001'::uuid, 'Nuevo', 10, 'open', 'draft'),
    ('6a1f0000-0000-4000-8000-000000000002'::uuid, 'Calificado', 20, 'open', 'sent'),
    ('6a1f0000-0000-4000-8000-000000000003'::uuid, 'Propuesta', 30, 'open', 'confirmed'),
    ('6a1f0000-0000-4000-8000-000000000004'::uuid, 'Ganado', 40, 'won', 'paid'),
    ('6a1f0000-0000-4000-8000-000000000005'::uuid, 'Perdido', 50, 'lost', 'cancelled')
) as v (id, name, position, kind, color)
where exists (select 1 from actor where actor_type = 'system');

-- Deals -------------------------------------------------------------------------------------------

create table app.crm_deals (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(btrim(title)) between 1 and 200),
  contact_id uuid not null references app.crm_contacts (id),
  stage_id uuid not null references app.crm_stages (id),
  -- Integer cents (DIRECTRICES 3.2); the currency is the company's (EUR).
  expected_value bigint check (expected_value between 0 and 99999999999),
  expected_close date,
  owner_id uuid,
  probability numeric(5, 2) check (probability between 0 and 100),
  lost_reason text check (char_length(lost_reason) <= 500),
  custom jsonb not null default '{}'::jsonb,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid
);

create index crm_deals_custom_gin on app.crm_deals using gin (custom jsonb_path_ops);
create index crm_deals_contact_idx on app.crm_deals (contact_id);
create index crm_deals_stage_idx on app.crm_deals (stage_id) where deleted_at is null;
create index crm_deals_title_idx on app.crm_deals (title, id);

-- Reads the stage as the owner: the rule holds whatever the actor's own read on stages.
create function app.crm_deals_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_kind text;
begin
  if tg_op = 'INSERT' or new.stage_id is distinct from old.stage_id
    or new.lost_reason is distinct from old.lost_reason
  then
    select s.kind into v_kind
    from app.crm_stages s
    where s.id = new.stage_id and s.deleted_at is null;
    if v_kind is null and (tg_op = 'INSERT' or new.stage_id is distinct from old.stage_id) then
      raise exception using errcode = '23514', constraint = 'crm_deals_stage_inactive',
        message = 'the stage of a deal must be an active stage';
    end if;
    if v_kind = 'lost' and coalesce(btrim(new.lost_reason), '') = '' then
      raise exception using errcode = '23514', constraint = 'crm_deals_lost_reason',
        message = 'a deal in a lost stage needs a lost reason';
    end if;
  end if;
  if (tg_op = 'INSERT' or new.contact_id is distinct from old.contact_id)
    and not exists (
      select 1 from app.crm_contacts c where c.id = new.contact_id and c.deleted_at is null
    )
  then
    raise exception using errcode = '23514', constraint = 'crm_deals_contact_inactive',
      message = 'the contact of a deal must be an active contact';
  end if;
  if new.owner_id is not null
    and (tg_op = 'INSERT' or new.owner_id is distinct from old.owner_id)
    and app.actor_type() <> 'system'
    and not app.crm_person_allowed('crm.deal', new.owner_id)
  then
    raise exception using errcode = '23514', constraint = 'crm_deals_owner_invalid',
      message = 'the owner must be an active person who reads deals';
  end if;
  return new;
end
$$;

revoke execute on function app.crm_deals_guard() from public;

create trigger crm_deals_guard
  before insert or update on app.crm_deals
  for each row execute function app.crm_deals_guard();

alter table app.crm_deals enable row level security;
grant select, insert, update on app.crm_deals to authenticated;

create policy crm_deals_select on app.crm_deals
  for select to authenticated
  using ((select app.can('crm.deal', 'read')));
create policy crm_deals_insert on app.crm_deals
  for insert to authenticated
  with check ((select app.can('crm.deal', 'write')));
create policy crm_deals_update on app.crm_deals
  for update to authenticated
  using ((select app.can('crm.deal', 'write')))
  with check ((select app.can('crm.deal', 'write')));

select app.enable_audit('app.crm_deals', 'crm.deal');
select app.enable_soft_delete_guard('app.crm_deals', 'crm.deal');

-- A stage that still holds deals stays (moving them first is the person's decision).
create function app.crm_stages_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.deleted_at is null and new.deleted_at is not null
    and exists (
      select 1 from app.crm_deals d where d.stage_id = new.id and d.deleted_at is null
    )
  then
    raise exception using errcode = '23514', constraint = 'crm_stages_in_use',
      message = 'a stage that holds deals cannot be deleted';
  end if;
  return new;
end
$$;

revoke execute on function app.crm_stages_guard() from public;

create trigger crm_stages_guard
  before update on app.crm_stages
  for each row execute function app.crm_stages_guard();

-- Activities --------------------------------------------------------------------------------------

create table app.crm_activities (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('task', 'reminder', 'call', 'meeting')),
  title text not null check (char_length(btrim(title)) between 1 and 200),
  due_at timestamptz not null,
  assigned_to uuid not null,
  done boolean not null default false,
  contact_id uuid references app.crm_contacts (id),
  deal_id uuid references app.crm_deals (id),
  notes text check (char_length(notes) <= 5000),
  custom jsonb not null default '{}'::jsonb,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid
);

create index crm_activities_custom_gin on app.crm_activities using gin (custom jsonb_path_ops);
create index crm_activities_assigned_idx on app.crm_activities (assigned_to, due_at)
  where deleted_at is null;
create index crm_activities_contact_idx on app.crm_activities (contact_id) where contact_id is not null;
create index crm_activities_deal_idx on app.crm_activities (deal_id) where deal_id is not null;

create function app.crm_activities_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_contact uuid;
begin
  if new.deal_id is not null
    and (tg_op = 'INSERT' or new.deal_id is distinct from old.deal_id)
  then
    select d.contact_id into v_contact
    from app.crm_deals d
    where d.id = new.deal_id and d.deleted_at is null;
    if v_contact is null then
      raise exception using errcode = '23514', constraint = 'crm_activities_deal_inactive',
        message = 'the deal of an activity must be an active deal';
    end if;
    -- On the deal's contact too: the contact card lists every activity of its deals.
    if new.contact_id is null then
      new.contact_id := v_contact;
    end if;
  end if;
  if new.contact_id is not null
    and (tg_op = 'INSERT' or new.contact_id is distinct from old.contact_id)
    and not exists (
      select 1 from app.crm_contacts c where c.id = new.contact_id and c.deleted_at is null
    )
  then
    raise exception using errcode = '23514', constraint = 'crm_activities_contact_inactive',
      message = 'the contact of an activity must be an active contact';
  end if;
  if (tg_op = 'INSERT' or new.assigned_to is distinct from old.assigned_to)
    and app.actor_type() <> 'system'
    and not app.crm_person_allowed('crm.activity', new.assigned_to)
  then
    raise exception using errcode = '23514', constraint = 'crm_activities_assignee_invalid',
      message = 'the assignee must be an active person who reads activities';
  end if;
  return new;
end
$$;

revoke execute on function app.crm_activities_guard() from public;

create trigger crm_activities_guard
  before insert or update on app.crm_activities
  for each row execute function app.crm_activities_guard();

alter table app.crm_activities enable row level security;
grant select, insert, update on app.crm_activities to authenticated;

create policy crm_activities_select on app.crm_activities
  for select to authenticated
  using ((select app.can('crm.activity', 'read')));
create policy crm_activities_insert on app.crm_activities
  for insert to authenticated
  with check ((select app.can('crm.activity', 'write')));
create policy crm_activities_update on app.crm_activities
  for update to authenticated
  using ((select app.can('crm.activity', 'write')))
  with check ((select app.can('crm.activity', 'write')));

select app.enable_audit('app.crm_activities', 'crm.activity');
select app.enable_soft_delete_guard('app.crm_activities', 'crm.activity');
