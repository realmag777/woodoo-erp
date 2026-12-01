-- Module crm, user-testing round 2 (docs/qa/round-2/triage.md, task D2, C top1):
-- - An activity's deal must belong to the activity's contact (the deal's contact itself, or a
--   person of that company). A meeting planned for "Reformas Turia" on a deal of "Reformas
--   Turianova" is refused on every write path (web, MCP, REST), not saved for the wrong customer.
--   Without a contact, the deal's contact is filled in as before.

create or replace function app.crm_activities_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_contact uuid;
begin
  if new.deal_id is not null
    and (tg_op = 'INSERT' or new.deal_id is distinct from old.deal_id
      or new.contact_id is distinct from old.contact_id)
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
    elsif new.contact_id <> v_contact and not exists (
      select 1 from app.crm_contacts c where c.id = new.contact_id and c.company_id = v_contact
    ) then
      raise exception using errcode = '23514', constraint = 'crm_activities_deal_contact',
        message = 'the deal of an activity must belong to its contact';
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
