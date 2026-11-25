-- Core: the audit log page (stage 2.7b; DIRECTRICES 3.4, 3.6, 14.1, 14.2).
--
-- Who could read app.core_audit_log before this migration (20261127120000_core_settings.sql):
-- anyone with read on an entry's subject — so a warehouse user with read on a model saw every
-- colleague's before/after values of that model — plus a person's own profile entries.
--
-- From here on, another person's entries need the `audit` capability (people only: app.can
-- refuses it to keys and to non-human actors by name) together with read on the subject. Without
-- `audit`, an actor reads only the entries it wrote itself (same user and same key) on subjects
-- it may read — what the undo of one's own change reads — and the existing self-read of one's
-- own profile stays. The record timeline (stage 2.8) will read through its own function.
--
-- Undo of a colleague's change (3.6, docs/design.md 13.3) stays possible for whoever could make
-- it: app.operation_undo_entries gives the entries of one operation to an actor holding `undo`
-- and write on every subject the operation touched — a stronger right than reading. The undo
-- preview also lists records changed by others after the operation (the overwrite warning); it
-- asks app.operation_later_changes, which returns field names only, never values.

-- The audited subjects the actor may read, computed once per statement (an InitPlan in the
-- policy below) instead of one app.can call per row: the audit page counts tens of thousands of
-- entries. Every entry's subject is an audited table's subject (app.audit_row).
create function app.readable_audit_subjects()
returns text[]
language sql
stable
set search_path = ''
as $$
  select coalesce(array_agg(t.subject order by t.subject), '{}')
  from (select distinct subject from app.core_audited_tables) as t
  where app.can(t.subject, 'read')
$$;

revoke execute on function app.readable_audit_subjects() from public;
grant execute on function app.readable_audit_subjects() to authenticated;

drop policy core_audit_log_select on app.core_audit_log;
create policy core_audit_log_select on app.core_audit_log
  for select to authenticated
  using (
    (
      (select app.can('audit', 'write'))
      and subject = any ((select app.readable_audit_subjects())::text[])
    )
    or (
      user_id = (select auth.uid())
      and key_id is not distinct from (select app.current_key_id())
      and subject = any ((select app.readable_audit_subjects())::text[])
    )
    or (
      subject = 'core.user'
      and record_id = (select auth.uid())
      and user_id = (select auth.uid())
      and key_id is null
      and (select app.actor_type()) = 'human'
      and (select app.current_key_id()) is null
    )
  );

-- The audit page lists newest first and filters by person.
create index core_audit_log_created_idx on app.core_audit_log (created_at desc, id desc);
create index core_audit_log_user_idx on app.core_audit_log (user_id, created_at desc);

-- Later changes to the records an operation wrote (the overwrite warning of an undo, 3.6), by
-- any actor: subject, record, changed columns, the operation, and for `custom` the keys whose
-- value changed. Only when the caller may see the operation (app.operation_visible) and only on
-- subjects the caller may read; values never leave the function.
create function app.operation_later_changes(op uuid)
returns table (
  subject text,
  record_id uuid,
  changed_fields text[],
  operation_id uuid,
  custom_keys text[]
)
language sql
stable
security definer
set search_path = ''
as $$
  with visible as (
    select 1
    from app.core_operations o
    where o.id = op and app.operation_visible(o.user_id, o.key_id, o.subject)
  ),
  touched as (
    select a.subject, a.record_id, max(a.id) as last_id
    from app.core_audit_log a
    where a.operation_id = op and exists (select 1 from visible)
    group by a.subject, a.record_id
  ),
  last_entry as (
    select max(t.last_id) as id from touched t
  )
  select a.subject, a.record_id, a.changed_fields, a.operation_id,
    case when 'custom' = any (a.changed_fields) then
      array(
        select k
        from jsonb_object_keys(
          coalesce(a.before -> 'custom', '{}'::jsonb) || coalesce(a.after -> 'custom', '{}'::jsonb)
        ) as k
        where coalesce(a.before -> 'custom' -> k, 'null'::jsonb)
          is distinct from coalesce(a.after -> 'custom' -> k, 'null'::jsonb)
        order by k
      )
    else '{}'::text[] end
  from app.core_audit_log a
  join touched t on t.subject = a.subject and t.record_id = a.record_id
  where a.id > (select l.id from last_entry l)
    and a.operation_id is distinct from op
    and app.can(a.subject, 'read')
  order by a.id
$$;

revoke execute on function app.operation_later_changes(uuid) from public;
grant execute on function app.operation_later_changes(uuid) to authenticated;

-- Names of people for the audit page (actor column, person filter): every profile, active or
-- not, only for a caller holding `audit` (a person, never a key). The page cannot read profiles
-- under their own RLS when the auditor has no read on core.user (a manager).
create function app.audit_people()
returns table (user_id uuid, display_name text)
language sql
stable
security definer
set search_path = ''
as $$
  select p.user_id, p.display_name
  from app.core_profiles p
  where app.can('audit', 'write')
  order by lower(p.display_name), p.user_id
$$;

revoke execute on function app.audit_people() from public;
grant execute on function app.audit_people() to authenticated;

-- The entries of one operation for its undo (3.6): visible to the caller, who holds `undo` and
-- write on every subject the operation touched (what the undo will need anyway). Own entries and
-- the auditor's come through the table's policy; this covers a colleague's operation.
create function app.operation_undo_entries(op uuid)
returns table (
  id bigint,
  subject text,
  record_id uuid,
  action text,
  before jsonb,
  after jsonb,
  changed_fields text[]
)
language sql
stable
security definer
set search_path = ''
as $$
  select a.id, a.subject, a.record_id, a.action, a.before, a.after, a.changed_fields
  from app.core_audit_log a
  where a.operation_id = op
    and app.can('undo', 'write')
    and exists (
      select 1 from app.core_operations o
      where o.id = op and app.operation_visible(o.user_id, o.key_id, o.subject)
    )
    and not exists (
      select 1 from app.core_audit_log b
      where b.operation_id = op and not app.can(b.subject, 'write')
    )
  order by a.id
$$;

revoke execute on function app.operation_undo_entries(uuid) from public;
grant execute on function app.operation_undo_entries(uuid) to authenticated;
