-- Core: a record's timeline shows the changes of its child records (user testing round 1, C04).
--
-- An order's lines (an invoice's, a delivery note's) are records of their own, audited under
-- their own subject. A salesperson reads them as part of the order: "line added", "quantity
-- 2 → 4". A child table names its parent here (subject and the column holding the parent's id);
-- the timeline of the parent then lists the child's audit entries too, read through the same
-- checked function (read on the parent record, under the caller's RLS), each with its subject.

alter table app.core_audited_tables
  add column parent_subject text,
  add column parent_column text
    constraint core_audited_tables_parent_column check (parent_column ~ '^[a-z_][a-z0-9_]*$'),
  add constraint core_audited_tables_parent check ((parent_subject is null) = (parent_column is null));

-- The parents' lines (their modules' tables; registered by app.enable_audit in their migrations).
update app.core_audited_tables set parent_subject = 'sales.order', parent_column = 'order_id'
  where subject = 'sales.order_line';
update app.core_audited_tables set parent_subject = 'sales.delivery', parent_column = 'delivery_id'
  where subject = 'sales.delivery_line';
update app.core_audited_tables set parent_subject = 'invoicing.invoice', parent_column = 'invoice_id'
  where subject = 'invoicing.invoice_line';

-- The record reader owns the checked function: SET ROLE to it for this migration only (as the
-- timeline migration did), taken back at the end.
grant app_record_reader to current_user with set true, inherit false;

set role app_record_reader;
drop function app.record_timeline_changes(text, uuid, timestamptz, text, integer);
reset role;
drop function app.timeline_changes_internal(text, uuid, timestamptz, text, integer);

-- The record's own entries and its children's (by the parent column in the child's values),
-- newest first, one page; `subject` says whose entry it is.
create function app.timeline_changes_internal(
  p_subject text,
  p_record uuid,
  p_before_at timestamptz,
  p_before_key text,
  p_limit integer
)
returns table (
  id bigint,
  entry_key text,
  created_at timestamptz,
  operation_id uuid,
  operation_kind text,
  operation_status text,
  operation_undone boolean,
  operation_summary jsonb,
  action text,
  before jsonb,
  after jsonb,
  changed_fields text[],
  actor_type text,
  user_id uuid,
  key_name text,
  subject text
)
language sql
stable
security definer
set search_path = ''
as $$
  select a.id, 'a:' || lpad(a.id::text, 19, '0'), a.created_at, a.operation_id, o.kind, o.status,
    o.undone_by is not null, o.summary, a.action, a.before, a.after, a.changed_fields,
    a.actor_type, a.user_id, a.key_name, a.subject
  from (
    -- Two branches, so each keeps the (subject, record_id) index of the audit log.
    select e.* from app.core_audit_log e
    where e.subject = p_subject and e.record_id = p_record
    union all
    select e.* from app.core_audited_tables t
    join app.core_audit_log e on e.subject = t.subject and e.table_name = t.table_name
    where t.parent_subject = p_subject
      and coalesce(e.after, e.before) ->> t.parent_column = p_record::text
  ) a
  left join app.core_operations o on o.id = a.operation_id
  where p_before_at is null
    or (a.created_at, 'a:' || lpad(a.id::text, 19, '0')) < (p_before_at, coalesce(p_before_key, ''))
  order by a.created_at desc, a.id desc
  limit least(greatest(coalesce(p_limit, 30), 1), 101)
$$;

revoke execute on function app.timeline_changes_internal(text, uuid, timestamptz, text, integer) from public;
grant execute on function app.timeline_changes_internal(text, uuid, timestamptz, text, integer) to app_record_reader;

create function app.record_timeline_changes(
  p_subject text,
  p_record uuid,
  p_before_at timestamptz,
  p_before_key text,
  p_limit integer
)
returns table (
  id bigint,
  entry_key text,
  created_at timestamptz,
  operation_id uuid,
  operation_kind text,
  operation_status text,
  operation_undone boolean,
  operation_summary jsonb,
  action text,
  before jsonb,
  after jsonb,
  changed_fields text[],
  actor_type text,
  user_id uuid,
  key_name text,
  subject text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.timeline_subject(p_subject) or not app.record_readable(p_subject, p_record) then
    return;
  end if;
  return query
    select * from app.timeline_changes_internal(p_subject, p_record, p_before_at, p_before_key, p_limit);
end
$$;

-- The children's actors are named on the parent's timeline too.
create or replace function app.record_people_internal(p_subject text, p_record uuid)
returns table (user_id uuid, display_name text)
language sql
stable
security definer
set search_path = ''
as $$
  select p.user_id, p.display_name
  from app.core_profiles p
  where p.user_id in (
    select a.user_id from app.core_audit_log a
    where a.subject = p_subject and a.record_id = p_record and a.user_id is not null
    union
    select a.user_id from app.core_audit_log a
    join app.core_audited_tables t on t.table_name = a.table_name
    where t.parent_subject = p_subject
      and coalesce(a.after, a.before) ->> t.parent_column = p_record::text
      and a.user_id is not null
    union
    select n.created_by from app.core_notes n
    where n.subject = p_subject and n.record_id = p_record and n.created_by is not null
    union
    select m from app.core_notes n, unnest(n.mentions) as m
    where n.subject = p_subject and n.record_id = p_record
  )
$$;

-- Hand-over, as in the timeline migration: privileges first, then the owner.
do $$
begin
  grant create on schema app to app_record_reader;
  revoke execute on function app.record_timeline_changes(text, uuid, timestamptz, text, integer) from public;
  grant execute on function app.record_timeline_changes(text, uuid, timestamptz, text, integer) to authenticated;
  alter function app.record_timeline_changes(text, uuid, timestamptz, text, integer) owner to app_record_reader;
  revoke create on schema app from app_record_reader;
end
$$;

grant app_record_reader to current_user with set false, inherit false;
