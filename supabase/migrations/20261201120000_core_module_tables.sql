-- What every module table needs from the core besides RLS and audit (stage 3, carried over from
-- 2.4), as generic, documented helpers for the module table recipe (modules/README.md):
--
-- 1. The soft-delete guard: a change of `deleted_at` (a soft delete or a restore) asks for the
--    `delete` level, not only the `write` that RLS checks for an update. One exception: an undo
--    by the same actor — the same person AND the same access key, or both without a key — that
--    cancels a record their own undone operation created (DIRECTRICES 3.6: undo of a create
--    soft-deletes it), so whoever may create a record may take their own creation back. Undoing
--    someone else's creation (another person, or the same person through another key or without
--    one) needs `delete`; the change-set engine refuses it at the preview with that reason.
-- 2. People of a subject: the active people whose role reads a subject, for relations to people
--    (an owner, an assignee) on a module's records. Reading `core.user` is the admin's alone, so a
--    salesperson would otherwise see no names and could not pick anyone.

-- 1. Soft-delete guard ------------------------------------------------------------------------------

-- Is the transaction's current operation an undo, still applying, of an operation of the same
-- actor (same user, same key or both without one) that created `p_record` (audit action insert)?
-- Reads the operations and the audit log as the owner; the answer is only this boolean about the
-- operation the caller is running.
create function app.undo_cancels_created(p_subject text, p_record uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from app.core_operations o
    join app.core_operations undone on undone.id = o.undo_of
    join app.core_audit_log a on a.operation_id = undone.id
    where o.id = app.current_operation_id()
      and o.kind = 'undo'
      and o.status = 'applying'
      and o.user_id = auth.uid()
      and o.key_id is not distinct from app.current_key_id()
      and undone.user_id = o.user_id
      and undone.key_id is not distinct from o.key_id
      and a.subject = p_subject
      and a.record_id = p_record
      and a.action = 'insert'
  )
$$;

revoke execute on function app.undo_cancels_created(text, uuid) from public;
grant execute on function app.undo_cancels_created(text, uuid) to authenticated;

-- The trigger: arguments are the subject and the id column (installed by
-- app.enable_soft_delete_guard). System jobs (seed, sync) are exempt, like everywhere else.
create function app.soft_delete_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_subject text := tg_argv[0];
  v_id uuid;
begin
  if new.deleted_at is not distinct from old.deleted_at or app.actor_type() = 'system' then
    return new;
  end if;
  if app.can(v_subject, 'delete') then
    return new;
  end if;
  execute format('select ($1).%I', tg_argv[1]) into v_id using new;
  if old.deleted_at is null and new.deleted_at is not null
    and app.undo_cancels_created(v_subject, v_id)
  then
    return new;
  end if;
  raise exception using
    errcode = '42501',
    message = format('deleting or restoring %s needs the delete level', v_subject);
end
$$;

revoke execute on function app.soft_delete_guard() from public;

-- Installs the guard on a module table with a `deleted_at` column; call it in the migration that
-- creates the table, after app.enable_audit:
--   select app.enable_soft_delete_guard('app.<table>', '<module>.<model>');
create function app.enable_soft_delete_guard(
  target regclass,
  subject text,
  id_column text default 'id'
)
returns void
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_table text;
begin
  select c.relname into v_table from pg_catalog.pg_class c where c.oid = target;
  if not exists (
    select 1 from pg_catalog.pg_attribute a
    where a.attrelid = target and a.attname = 'deleted_at' and not a.attisdropped
  ) then
    raise exception using errcode = '22023', message = format('%s has no deleted_at column', target);
  end if;
  if subject !~ '^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$' then
    raise exception using errcode = '22023', message = format('invalid subject %s', subject);
  end if;
  execute format('drop trigger if exists %I on %s', v_table || '_soft_delete_guard', target);
  execute format(
    'create trigger %I before update on %s for each row execute function app.soft_delete_guard(%L, %L)',
    v_table || '_soft_delete_guard', target, subject, id_column
  );
end
$$;

revoke execute on function app.enable_soft_delete_guard(regclass, text, text) from public;

-- 2. People of a subject ----------------------------------------------------------------------------

-- Models with a relation to people (an owner, an assignee), flagged by the permission sync
-- (core/permissions/defaults.ts): only they answer app.subject_people. Without the flag, a subject
-- every role reads (company settings) would list every active user's name.
alter table app.core_permission_subjects
  add column people boolean not null default false;

-- The active people whose role reads `p_subject` (as the permission sync writes the levels), by
-- name; with `p_ids`, only those. Empty unless `p_subject` is a model with a relation to people
-- (`people` flag) and the caller may read it (key ∩ role): whoever reads such a record may see who
-- can work on it — the same people the mention list offers.
create function app.subject_people(p_subject text, p_ids uuid[] default null)
returns table (user_id uuid, display_name text)
language sql
stable
security definer
set search_path = ''
as $$
  select p.user_id, p.display_name
  from app.core_profiles p
  join app.core_role_permissions rp on rp.role = p.role and rp.subject = p_subject
  where app.can(p_subject, 'read')
    and exists (
      select 1 from app.core_permission_subjects s
      where s.subject = p_subject and s.kind = 'model' and s.people
    )
    and p.is_active
    and app.level_rank(rp.level) >= 1
    and (p_ids is null or p.user_id = any (p_ids))
  order by p.display_name, p.user_id
  limit 500
$$;

revoke execute on function app.subject_people(text, uuid[]) from public;
grant execute on function app.subject_people(text, uuid[]) to authenticated;
