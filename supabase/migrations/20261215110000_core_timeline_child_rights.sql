-- Core: a record's timeline lists its children's changes only to people who may read the
-- children (user testing round 1, task C, from the task B review). A role that reads an order
-- but not its lines saw the lines' entries raw: they are left out for it, as the lines tab is.
-- Same function as in 20261214130000_core_timeline_children.sql, plus the read check on the
-- child's subject (app.can, the caller's rights: the session settings survive security definer).

create or replace function app.timeline_changes_internal(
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
      and app.can(t.subject, 'read')
      and coalesce(e.after, e.before) ->> t.parent_column = p_record::text
  ) a
  left join app.core_operations o on o.id = a.operation_id
  where p_before_at is null
    or (a.created_at, 'a:' || lpad(a.id::text, 19, '0')) < (p_before_at, coalesce(p_before_key, ''))
  order by a.created_at desc, a.id desc
  limit least(greatest(coalesce(p_limit, 30), 1), 101)
$$;
