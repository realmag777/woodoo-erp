-- Core: the record timeline, notes with @mentions and mention notifications (stage 2.8;
-- DIRECTRICES 2.3, 3.4, 3.6, 12.1–12.3, 14.1, 14.2).
--
-- 1. app.record_readable(subject, record): whether the caller may read one record — app.can on
--    its subject (keys: key ∩ role) and the row visible under the RLS of the record's table.
--    Two flags: subjects with a timeline (models with a record page, written by the permission
--    sync) and record-scoped audited tables (whose rows are readable through another record, as
--    a note through the record it is on).
-- 2. The role app_record_reader: owner of the few SECURITY DEFINER functions that must check a
--    record under the caller's RLS and then read past a policy. It is a member of
--    `authenticated`, so inside those functions the record tables' `to authenticated` policies
--    apply exactly as for the caller (auth.uid(), app.can and the key come from the same
--    transaction settings); it has no BYPASSRLS and owns no table. What it reads past a policy
--    comes only from internal functions (owned by the migration owner) that only it may execute.
--    Nobody can log in as it or SET ROLE to it once this migration has run. Its functions are
--    read-only by rule: all STABLE, no write anywhere in them (tests/security/rls-timeline.test.ts);
--    the guards that tell people from system jobs by current_user also treat it as a person
--    (section 9), should a function of it ever write.
-- 3. app.can: the subject `core.note` (notes are people's: any active person, never a key).
-- 4. app.core_notes (subject core.note): audited, RLS through app.record_readable, a guard for
--    the 15-minute edit window and mentions that must be mentionable.
-- 5. app.core_notifications: one per mentioned user and note, written only by a trigger; only
--    the owner reads them and sets read_at.
-- 6. The timeline, the mention picker and the notification feed (functions below).
-- 7. The audit log policy: an entry of a record-scoped table (a note) needs read on that record.
-- 8. Operations of record-scoped subjects: visible only to their actor or to whoever may read
--    every record-scoped record they wrote (app.operation_visible now takes the operation), so
--    history, undo entries and later-change warnings never reveal a note on an unreadable record.
-- 9. Guards that recognise system jobs by current_user: app_record_reader counts as a person.

-- 1. Record readability ---------------------------------------------------------------------------

-- Runs as the caller (SECURITY INVOKER): the record table's own RLS decides, plus app.can on the
-- subject (a key gets key ∩ role). The table comes from app.core_audited_tables (every model
-- table is audited); identifiers are quoted through regclass and %I, the id is a parameter.
create function app.record_readable(p_subject text, p_record uuid)
returns boolean
language plpgsql
stable
set search_path = ''
as $$
declare
  v_table text;
  v_id_column text;
  v_found boolean;
begin
  if p_subject is null or p_record is null or not app.can(p_subject, 'read') then
    return false;
  end if;
  for v_table, v_id_column in
    select t.table_name, t.id_column from app.core_audited_tables t where t.subject = p_subject
  loop
    execute format('select exists (select 1 from %s where %I = $1)', v_table::regclass, v_id_column)
      into v_found
      using p_record;
    if v_found then
      return true;
    end if;
  end loop;
  return false;
end
$$;

revoke execute on function app.record_readable(text, uuid) from public;
grant execute on function app.record_readable(text, uuid) to authenticated;

-- Subjects whose records have a timeline: models with a record page (`recordPath`), written by
-- the permission sync (core/permissions/sync.ts). Others (company settings, module states, role
-- permissions) have no record page, so no timeline, notes or mention list.
alter table app.core_permission_subjects
  add column timeline boolean not null default false;

create function app.timeline_subject(p_subject text)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1 from app.core_permission_subjects s
    where s.subject = p_subject and s.kind = 'model' and s.timeline
  )
$$;

revoke execute on function app.timeline_subject(text) from public;
grant execute on function app.timeline_subject(text) to authenticated;

-- Audited tables whose rows are read through another record (a note: through the record it is
-- on), so read on the subject alone says nothing: their audit entries and the operations that
-- wrote them are checked record by record (sections 7 and 8). Set by the migration of the table.
alter table app.core_audited_tables
  add column record_scoped boolean not null default false;

create function app.subject_record_scoped(p_subject text)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1 from app.core_audited_tables t where t.subject = p_subject and t.record_scoped
  )
$$;

revoke execute on function app.subject_record_scoped(text) from public;
grant execute on function app.subject_record_scoped(text) to authenticated;

-- 2. The record reader role ------------------------------------------------------------------------

-- Roles belong to the cluster, not to the database: a reset keeps it, so create it once.
do $$
begin
  if not exists (select 1 from pg_catalog.pg_roles where rolname = 'app_record_reader') then
    create role app_record_reader nologin nobypassrls inherit;
  end if;
end
$$;

grant authenticated to app_record_reader;
-- The migration owner hands functions over to it, which needs SET ROLE to it — only for this
-- migration: the right is taken back at its end.
grant app_record_reader to current_user with set true, inherit false;

-- 3. app.can: notes ----------------------------------------------------------------------------------

-- Same function as in 20261128120000_core_users_modules.sql, plus `core.note`: notes are written
-- by people (any active person, never a key — MCP note tools would come with stage 7); which
-- note a person may read, write or delete is decided per row by the RLS of app.core_notes
-- (read on the note's record) and its guard (author within 15 minutes, admins delete any).
create or replace function app.can(subject text, level text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_user uuid := auth.uid();
  v_wanted integer := app.level_rank(can.level);
  v_actor text := app.actor_type();
  v_key_id uuid := app.current_key_id();
  v_role text;
  v_kind text;
  v_key_allowed boolean;
  v_role_level integer;
  v_key_type text;
  v_key_permissions jsonb;
  v_key_level integer;
begin
  if v_user is null or v_wanted is null or v_wanted = 0 then
    return false;
  end if;
  -- Notes: people only; the row rules decide the rest.
  if can.subject = 'core.note' then
    if v_actor <> 'human' or v_key_id is not null then
      return false;
    end if;
    return exists (
      select 1 from app.core_profiles p where p.user_id = v_user and p.is_active
    );
  end if;
  -- Custom field definitions: the capability decides; deleting a field (and every value it
  -- holds) is the admin's, in person.
  if can.subject = 'core.custom_field' then
    if v_wanted >= app.level_rank('delete') then
      if v_actor <> 'human' or v_key_id is not null then
        return false;
      end if;
      if not exists (
        select 1 from app.core_profiles p
        where p.user_id = v_user and p.is_active and p.role = 'admin'
      ) then
        return false;
      end if;
    end if;
    return app.can('custom_fields', 'write');
  end if;
  -- Only people administer: checked by name, before anything a row could say. core.user,
  -- core.settings, core.module_state and core.role_permission are administration too (roles,
  -- company settings, modules, permissions).
  if can.subject in (
      'users', 'settings', 'modules', 'audit', 'core.user', 'core.settings', 'core.module_state',
      'core.role_permission'
    )
    and (v_actor <> 'human' or v_key_id is not null)
  then
    return false;
  end if;

  select s.kind, s.key_allowed into v_kind, v_key_allowed
  from app.core_permission_subjects s
  where s.subject = can.subject;
  if v_kind is null then
    return false;
  end if;

  select p.role into v_role
  from app.core_profiles p
  where p.user_id = v_user and p.is_active;
  if v_role is null then
    return false;
  end if;

  select app.level_rank(rp.level) into v_role_level
  from app.core_role_permissions rp
  where rp.role = v_role and rp.subject = can.subject;
  if v_role_level is null or v_role_level < v_wanted then
    return false;
  end if;

  if v_actor = 'human' and v_key_id is null then
    return true;
  end if;
  if v_actor not in ('agent', 'integration') or v_key_id is null then
    return false;
  end if;
  if not v_key_allowed then
    return false;
  end if;

  v_key_type := case v_actor when 'agent' then 'mcp' else 'rest' end;
  select k.permissions into v_key_permissions
  from app.core_access_keys k
  where k.id = v_key_id
    and k.user_id = v_user
    and k.type = v_key_type
    and k.revoked_at is null
    and k.disabled_at is null
    and (k.expires_at is null or k.expires_at > now());
  if v_key_permissions is null then
    return false;
  end if;

  if v_kind = 'capability' then
    v_key_level := case
      when v_key_permissions -> 'capabilities' -> can.subject = 'true'::jsonb then 2
      else 0
    end;
  else
    v_key_level := coalesce(app.level_rank(v_key_permissions -> 'models' ->> can.subject), 0);
  end if;
  return v_key_level >= v_wanted;
end
$$;

-- An administrator acting in person (deletes any note).
create function app.is_admin_person()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.actor_type() = 'human'
    and app.current_key_id() is null
    and exists (
      select 1 from app.core_profiles p
      where p.user_id = auth.uid() and p.is_active and p.role = 'admin'
    )
$$;

revoke execute on function app.is_admin_person() from public;
grant execute on function app.is_admin_person() to authenticated;

-- Whether `target` may be mentioned on a record of `subject`: an active person whose role reads
-- the subject (the admin role reads every subject). Internal: the guard and the picker use it.
create function app.mentionable_user(target uuid, p_subject text)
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
    where p.user_id = target and p.is_active and app.level_rank(rp.level) >= 1
  )
$$;

revoke execute on function app.mentionable_user(uuid, text) from public;

-- 4. Notes ------------------------------------------------------------------------------------------

create table app.core_notes (
  id uuid primary key default gen_random_uuid(),
  subject text not null
    check (subject ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)?$' and char_length(subject) <= 64
      and subject <> 'core.note'),
  record_id uuid not null,
  -- Plain text (never HTML): rendered as text with mentions and http(s) links (14.2).
  body text not null
    constraint core_notes_body_length check (char_length(btrim(body)) between 1 and 5000),
  mentions uuid[] not null default '{}'
    constraint core_notes_mentions_max check (cardinality(mentions) <= 20),
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  deleted_at timestamptz
);

create index core_notes_record_idx on app.core_notes (subject, record_id, created_at desc, id desc);

alter table app.core_notes enable row level security;
grant select, insert on app.core_notes to authenticated;
-- Only the note's text, its mentions and the soft delete change; never hard-deleted.
grant update (body, mentions, deleted_at) on app.core_notes to authenticated;

-- A note is visible to whoever may read its record (12.3), deleted or not (undo restores one).
create policy core_notes_select on app.core_notes
  for select to authenticated
  using (app.record_readable(subject, record_id));

-- Writing a note needs read on its record; the author is set by app.touch_row.
create policy core_notes_insert on app.core_notes
  for insert to authenticated
  with check (
    app.can('core.note', 'write') and app.timeline_subject(subject)
    and app.record_readable(subject, record_id)
  );

-- The author changes their own note; an admin may delete any (the guard keeps the details).
create policy core_notes_update on app.core_notes
  for update to authenticated
  using (
    app.can('core.note', 'write') and app.record_readable(subject, record_id)
    and (created_by = (select auth.uid()) or (select app.is_admin_person()))
  )
  with check (
    app.can('core.note', 'write') and app.record_readable(subject, record_id)
    and (created_by = (select auth.uid()) or (select app.is_admin_person()))
  );

-- The note's identity stays; the text and mentions change only by their author within 15 minutes
-- of writing it; the soft delete (and its undo) by the author within the same window, or by an
-- admin at any time. A new mention must be mentionable (an active person reading the subject),
-- except a mention an undo writes back exactly as the audit log recorded it for this note in the
-- operation being undone. Raised with a constraint name, so
-- the app explains the refusal (core/records/db-errors.ts). System jobs are exempt.
create function app.core_notes_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_author boolean;
  v_in_window boolean;
  v_undone uuid;
  v_recorded uuid[] := '{}';
  v_mention uuid;
begin
  if app.actor_type() = 'system' then
    return new;
  end if;
  -- Notes are written only in operations on notes (an undo of one keeps the subject): an
  -- operation of another subject would make its history follow that subject's rights instead of
  -- the note's record (app.operation_visible).
  if not exists (
    select 1 from app.core_operations o
    where o.id = app.current_operation_id() and o.subject = 'core.note'
  ) then
    raise exception using errcode = '42501', message = 'a note is written only in an operation on notes';
  end if;
  -- An undo writes back what the audit log recorded for this note in the operation it undoes:
  -- those mentions (and only those) are accepted even if no longer mentionable. Never on insert:
  -- an undo restores or cancels notes, it never creates one.
  if tg_op = 'UPDATE' then
    select o.undo_of into v_undone
    from app.core_operations o
    where o.id = app.current_operation_id() and o.kind = 'undo';
  end if;
  if v_undone is not null then
    select coalesce(array_agg(distinct m::uuid), '{}') into v_recorded
    from app.core_audit_log a,
      jsonb_array_elements_text(
        coalesce(a.before -> 'mentions', '[]'::jsonb) || coalesce(a.after -> 'mentions', '[]'::jsonb)
      ) as m
    where a.operation_id = v_undone and a.subject = 'core.note' and a.record_id = old.id;
  end if;
  if tg_op = 'UPDATE' then
    if new.id <> old.id or new.subject <> old.subject or new.record_id <> old.record_id then
      raise exception using errcode = '42501', message = 'a note keeps its record';
    end if;
    v_author := old.created_by = auth.uid()
      and app.actor_type() = 'human' and app.current_key_id() is null;
    v_in_window := now() - old.created_at <= interval '15 minutes';
    if (new.body, new.mentions) is distinct from (old.body, old.mentions) then
      if not (v_author and v_in_window) then
        raise exception using errcode = '23514', constraint = 'core_notes_edit_window',
          message = 'only the author changes a note, within 15 minutes';
      end if;
      if old.deleted_at is not null and new.deleted_at is not null then
        raise exception using errcode = '23514', constraint = 'core_notes_edit_window',
          message = 'a deleted note does not change';
      end if;
    end if;
    if new.deleted_at is distinct from old.deleted_at
      and not ((v_author and v_in_window) or app.is_admin_person())
    then
      raise exception using errcode = '23514', constraint = 'core_notes_delete_window',
        message = 'only the author within 15 minutes, or an admin, deletes a note';
    end if;
  end if;
  if cardinality(new.mentions) <> (select count(distinct m) from unnest(new.mentions) as m) then
    raise exception using errcode = '23514', constraint = 'core_notes_mention_invalid',
      message = 'a mention is listed twice';
  end if;
  for v_mention in
    select m from unnest(new.mentions) as m
    where tg_op = 'INSERT' or not (m = any (old.mentions))
  loop
    if not (v_mention = any (v_recorded)) and not app.mentionable_user(v_mention, new.subject) then
      raise exception using errcode = '23514', constraint = 'core_notes_mention_invalid',
        message = 'a mention must be an active person who reads the record''s model';
    end if;
  end loop;
  return new;
end
$$;

revoke execute on function app.core_notes_guard() from public;

create trigger core_notes_guard
  before insert or update on app.core_notes
  for each row execute function app.core_notes_guard();

select app.enable_audit('app.core_notes', 'core.note');
update app.core_audited_tables set record_scoped = true where table_name = 'app.core_notes';

-- 5. Notifications ----------------------------------------------------------------------------------

-- One row per mentioned person and note (mentions only, Ross's decision S4). Not audited: it is
-- derived from the note (audited) and holds only the reader's own read mark.
create table app.core_notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null default 'mention' check (kind = 'mention'),
  subject text not null,
  record_id uuid not null,
  note_id uuid not null references app.core_notes (id) on delete cascade,
  actor_user_id uuid,
  created_at timestamptz not null default now(),
  read_at timestamptz,
  constraint core_notifications_once unique (note_id, user_id)
);

create index core_notifications_user_idx on app.core_notifications (user_id, created_at desc, id desc);

alter table app.core_notifications enable row level security;
grant select on app.core_notifications to authenticated;
grant update (read_at) on app.core_notifications to authenticated;

-- Only the owner, in person, reads and marks their notifications.
create policy core_notifications_select on app.core_notifications
  for select to authenticated
  using (
    user_id = (select auth.uid())
    and (select app.actor_type()) = 'human'
    and (select app.current_key_id()) is null
  );

create policy core_notifications_update on app.core_notifications
  for update to authenticated
  using (
    user_id = (select auth.uid())
    and (select app.actor_type()) = 'human'
    and (select app.current_key_id()) is null
  )
  with check (user_id = (select auth.uid()));

-- One notification per newly mentioned person (never the author), when a note is written or its
-- mentions grow; a person already notified of this note is not notified again (an undo that
-- brings a mention back included). Only mentionable people: a stale id gets nothing.
create function app.core_notes_notify()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into app.core_notifications (user_id, subject, record_id, note_id, actor_user_id)
  select m, new.subject, new.record_id, new.id, new.created_by
  from unnest(new.mentions) as m
  where m is distinct from new.created_by
    and (tg_op = 'INSERT' or not (m = any (old.mentions)))
    and app.mentionable_user(m, new.subject)
  on conflict on constraint core_notifications_once do nothing;
  return null;
end
$$;

revoke execute on function app.core_notes_notify() from public;

create trigger core_notes_notify
  after insert or update of mentions on app.core_notes
  for each row execute function app.core_notes_notify();

-- 6. Reads past a policy -------------------------------------------------------------------------------

-- Internal functions (owner: the migration owner, so they read past RLS). Only app_record_reader
-- may execute them, and only from the checked functions further down.

-- The audit entries of one record, newest first, before a cursor (time, then entry key), with
-- their operation's kind and whether it was undone. Values as recorded (excluded columns never
-- reach the log); the app removes fields hidden from the actor before showing them.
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
  key_name text
)
language sql
stable
security definer
set search_path = ''
as $$
  select a.id, 'a:' || lpad(a.id::text, 19, '0'), a.created_at, a.operation_id, o.kind, o.status,
    o.undone_by is not null, o.summary, a.action, a.before, a.after, a.changed_fields,
    a.actor_type, a.user_id, a.key_name
  from app.core_audit_log a
  left join app.core_operations o on o.id = a.operation_id
  where a.subject = p_subject
    and a.record_id = p_record
    and (
      p_before_at is null
      or (a.created_at, 'a:' || lpad(a.id::text, 19, '0')) < (p_before_at, coalesce(p_before_key, ''))
    )
  order by a.created_at desc, a.id desc
  limit least(greatest(coalesce(p_limit, 30), 1), 101)
$$;

-- Names of the people a record's timeline shows: the actors of its audit entries, the authors of
-- its notes and the people they mention.
create function app.record_people_internal(p_subject text, p_record uuid)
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
    select n.created_by from app.core_notes n
    where n.subject = p_subject and n.record_id = p_record and n.created_by is not null
    union
    select m from app.core_notes n, unnest(n.mentions) as m
    where n.subject = p_subject and n.record_id = p_record
  )
$$;

-- People who may be mentioned on a record of `p_subject` (app.mentionable_user): by name (case-
-- and accent-insensitive prefix of any word, the caller excluded) or by id (the caller included,
-- to resolve a save).
create function app.mentionable_internal(
  p_subject text,
  p_query text,
  p_ids uuid[],
  p_limit integer
)
returns table (user_id uuid, display_name text)
language sql
stable
security definer
set search_path = ''
as $$
  select p.user_id, p.display_name
  from app.core_profiles p
  join app.core_role_permissions rp on rp.role = p.role and rp.subject = p_subject
  where p.is_active
    and app.level_rank(rp.level) >= 1
    and (
      (p_ids is not null and p.user_id = any (p_ids))
      or (
        p_ids is null
        and p.user_id <> auth.uid()
        -- The query starts a word of the name (plain text: no LIKE wildcards).
        and position(
          ' ' || translate(lower(coalesce(p_query, '')), 'áàäâéèëêíìïîóòöôúùüûñç', 'aaaaeeeeiiiioooouuuunc')
          in ' ' || translate(lower(p.display_name), 'áàäâéèëêíìïîóòöôúùüûñç', 'aaaaeeeeiiiioooouuuunc')
        ) > 0
      )
    )
  order by lower(p.display_name), p.user_id
  limit least(greatest(coalesce(p_limit, 8), 1), 20)
$$;

-- The caller's own notifications whose note still exists, is not deleted and still mentions
-- them, with the author's name and the note's text (masked by the checked caller below when the
-- record is no longer readable).
create function app.notifications_internal(p_unread_only boolean, p_limit integer)
returns table (
  id uuid,
  subject text,
  record_id uuid,
  note_id uuid,
  actor_user_id uuid,
  actor_name text,
  body text,
  created_at timestamptz,
  read_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select n.id, n.subject, n.record_id, n.note_id, n.actor_user_id, p.display_name, t.body,
    n.created_at, n.read_at
  from app.core_notifications n
  join app.core_notes t on t.id = n.note_id
  left join app.core_profiles p on p.user_id = n.actor_user_id
  where n.user_id = auth.uid()
    and auth.uid() is not null
    and app.actor_type() = 'human'
    and app.current_key_id() is null
    and t.deleted_at is null
    and n.user_id = any (t.mentions)
    and (not p_unread_only or n.read_at is null)
  order by n.created_at desc, n.id desc
  limit least(greatest(coalesce(p_limit, 20), 1), 100)
$$;

revoke execute on function app.timeline_changes_internal(text, uuid, timestamptz, text, integer) from public;
revoke execute on function app.record_people_internal(text, uuid) from public;
revoke execute on function app.mentionable_internal(text, text, uuid[], integer) from public;
revoke execute on function app.notifications_internal(boolean, integer) from public;
grant execute on function app.timeline_changes_internal(text, uuid, timestamptz, text, integer) to app_record_reader;
grant execute on function app.record_people_internal(text, uuid) to app_record_reader;
grant execute on function app.mentionable_internal(text, text, uuid[], integer) to app_record_reader;
grant execute on function app.notifications_internal(boolean, integer) to app_record_reader;

-- Checked functions (owner: app_record_reader, granted to authenticated). Each first checks the
-- record under the caller's own RLS (app.record_readable runs as app_record_reader, a member of
-- authenticated, with the caller's settings) and returns nothing when it fails.

-- A record's audit entries for its timeline (12.1, 12.3): a subject with a timeline, read on that
-- record (keys: key ∩ role).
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
  key_name text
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

-- Names of the people on a record's timeline: read on that record.
create function app.record_people(p_subject text, p_record uuid)
returns table (user_id uuid, display_name text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.timeline_subject(p_subject) or not app.record_readable(p_subject, p_record) then
    return;
  end if;
  return query select * from app.record_people_internal(p_subject, p_record);
end
$$;

-- The people the caller may mention in a note on a record: the caller may write a note there
-- (a person who reads the record). Ids and names only, active people only.
create function app.mentionable_people(
  p_subject text,
  p_record uuid,
  p_query text,
  p_ids uuid[],
  p_limit integer
)
returns table (user_id uuid, display_name text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.can('core.note', 'write') or not app.timeline_subject(p_subject)
    or not app.record_readable(p_subject, p_record)
  then
    return;
  end if;
  return query select * from app.mentionable_internal(p_subject, p_query, p_ids, p_limit);
end
$$;

-- The caller's notifications for the bell (12.2): each says whether its record is still readable
-- now (permission re-checked on every read); the note's text only when it is.
create function app.my_notifications(p_unread_only boolean, p_limit integer)
returns table (
  id uuid,
  subject text,
  record_id uuid,
  note_id uuid,
  actor_user_id uuid,
  actor_name text,
  excerpt text,
  readable boolean,
  created_at timestamptz,
  read_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return query
    select n.id, n.subject, n.record_id, n.note_id, n.actor_user_id, n.actor_name,
      case when r.ok then left(n.body, 200) end, r.ok, n.created_at, n.read_at
    from app.notifications_internal(p_unread_only, p_limit) n
    cross join lateral (select app.record_readable(n.subject, n.record_id) as ok) r;
end
$$;

-- 7. Audit entries of record-scoped tables ----------------------------------------------------------

-- The record-scoped subjects, once per statement (an InitPlan in the policy below).
create function app.record_scoped_subjects()
returns text[]
language sql
stable
set search_path = ''
as $$
  select coalesce(array_agg(distinct t.subject), '{}')
  from app.core_audited_tables t
  where t.record_scoped
$$;

revoke execute on function app.record_scoped_subjects() from public;
grant execute on function app.record_scoped_subjects() to authenticated;

-- Same policy as in 20261129120000_core_audit_page.sql, plus: an entry of a record-scoped table
-- (a note) is readable only by whoever may read that record now (a note: its own record, so an
-- auditor included).
drop policy core_audit_log_select on app.core_audit_log;
create policy core_audit_log_select on app.core_audit_log
  for select to authenticated
  using (
    (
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
    )
    and case
      when subject = any ((select app.record_scoped_subjects())::text[])
        then app.record_readable(subject, record_id)
      else true
    end
  );

-- 8. Operations of record-scoped subjects ----------------------------------------------------------

-- The record-scoped records an operation wrote. Internal: only app_record_reader runs it.
create function app.operation_scoped_records_internal(op uuid)
returns table (subject text, record_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select distinct a.subject, a.record_id
  from app.core_audit_log a
  join app.core_audited_tables t on t.table_name = a.table_name and t.record_scoped
  where a.operation_id = op
$$;

revoke execute on function app.operation_scoped_records_internal(uuid) from public;
grant execute on function app.operation_scoped_records_internal(uuid) to app_record_reader;

-- Whether operation `op` wrote record-scoped records and the caller may read every one of them,
-- each under the caller's own RLS (owner: app_record_reader, see section 2). An operation that
-- wrote none (opened, then nothing changed) says nothing to anyone but its actor.
create function app.operation_records_readable(op uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_any boolean := false;
  v_record record;
begin
  for v_record in select r.subject, r.record_id from app.operation_scoped_records_internal(op) r loop
    if not app.record_readable(v_record.subject, v_record.record_id) then
      return false;
    end if;
    v_any := true;
  end loop;
  return v_any;
end
$$;

-- May the acting user and key see operation `op`? Their own — same user and same key — or one on
-- a subject they may read (app.can: key ∩ role); for a record-scoped subject (a note), only when
-- they may read every such record it wrote. Records of a record-scoped table are written only by
-- operations of its own subject (the notes service, and undo, which keeps the subject).
create function app.operation_visible(op uuid, op_user uuid, op_key uuid, op_subject text)
returns boolean
language sql
stable
set search_path = ''
as $$
  select (op_user = auth.uid() and op_key is not distinct from app.current_key_id())
    or (
      app.can(op_subject, 'read')
      and case
        when app.subject_record_scoped(op_subject) then app.operation_records_readable(op)
        else true
      end
    )
$$;

revoke execute on function app.operation_visible(uuid, uuid, uuid, text) from public;
grant execute on function app.operation_visible(uuid, uuid, uuid, text) to authenticated;

drop policy core_operations_select on app.core_operations;
create policy core_operations_select on app.core_operations
  for select to authenticated
  using (app.operation_visible(id, user_id, key_id, subject));

-- The functions below are those of 20261127120000_core_settings.sql (operation_begin),
-- 20261124120000_core_operations_audit.sql (operation_audit_subjects) and
-- 20261129120000_core_audit_page.sql (operation_later_changes, operation_undo_entries), with the
-- operation passed to app.operation_visible. The old three-argument form is then dropped, so no
-- gate can forget the record check.
create or replace function app.operation_begin(
  kind text,
  subject text,
  summary jsonb default '{}'::jsonb,
  undo_of uuid default null,
  compensation_subjects text[] default '{}'
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_variable
declare
  v_actor text := app.actor_type();
  v_user uuid := auth.uid();
  v_system boolean := app.actor_type() = 'system';
  v_person boolean := app.actor_type() = 'human' and app.current_key_id() is null;
  v_self boolean := false;
  v_id uuid;
  v_target record;
  v_subject text;
begin
  if v_actor not in ('human', 'agent', 'integration', 'system') then
    raise exception using errcode = '42501', message = 'an operation needs an actor';
  end if;
  if not v_system and (v_user is null or not app.is_active_user()) then
    raise exception using errcode = '42501', message = 'an operation needs an active user';
  end if;
  if app.current_operation_id() is not null then
    raise exception using errcode = '55000', message = 'an operation is already open in this transaction';
  end if;
  if not exists (select 1 from app.core_operation_kinds k where k.kind = kind) then
    raise exception using errcode = '22023', message = 'unknown operation kind';
  end if;
  if (undo_of is not null) <> (kind = 'undo') then
    raise exception using errcode = '22023', message = 'kind undo goes with undo_of, and only it';
  end if;
  if undo_of is null and cardinality(coalesce(compensation_subjects, '{}')) > 0 then
    raise exception using errcode = '22023', message = 'compensation subjects belong to an undo';
  end if;
  if kind = 'profile_self' and (subject <> 'core.user' or not v_person) then
    raise exception using errcode = '42501', message = 'profile_self is a person editing their own profile';
  end if;
  v_self := kind = 'profile_self';

  if undo_of is not null then
    -- Lazy cleanup: an undo of this operation that has given no sign of life (heartbeat, renewed
    -- by every batch) for 15 minutes is a run that died; close it (partial if it wrote
    -- something) so the undo can be retried. A live long undo keeps its heartbeat fresh.
    update app.core_operations o
    set status = case when app.operation_written_records(o.id) > 0 then 'partial' else 'failed' end,
        record_count = app.operation_written_records(o.id),
        applied_at = case when app.operation_written_records(o.id) > 0 then now() end
    where o.undo_of = undo_of
      and o.status = 'applying'
      and o.heartbeat_at < now() - interval '15 minutes';

    select o.kind, o.status, o.subject, o.user_id, o.key_id, o.undone_by into v_target
    from app.core_operations o
    where o.id = undo_of;
    if not found
      or (not v_system and not app.operation_visible(undo_of, v_target.user_id, v_target.key_id, v_target.subject))
    then
      raise exception using errcode = '42501', message = 'operation to undo not found';
    end if;
    if v_target.kind = 'undo' or v_target.status not in ('applied', 'partial')
      or v_target.undone_by is not null
    then
      raise exception using errcode = '55000', message = 'operation cannot be undone';
    end if;
    if v_target.subject <> subject then
      raise exception using errcode = '22023', message = 'an undo has the subject of the operation it undoes';
    end if;
    v_self := v_target.kind = 'profile_self' and v_person and v_target.user_id = v_user
      and v_target.key_id is null
      and cardinality(coalesce(compensation_subjects, '{}')) = 0;
    if not v_system and not v_self then
      if not app.can('undo', 'write') then
        raise exception using errcode = '42501', message = 'undo needs the undo capability';
      end if;
      for v_subject in
        select distinct a.subject from app.core_audit_log a where a.operation_id = undo_of
        union
        select unnest(coalesce(compensation_subjects, '{}'))
      loop
        if not app.can(v_subject, 'write') then
          raise exception using errcode = '42501', message = 'undo needs write on every subject it changes';
        end if;
      end loop;
    end if;
  end if;

  if not v_system and not v_self and not app.can(subject, 'write') then
    raise exception using errcode = '42501', message = 'an operation needs write on its subject';
  end if;

  insert into app.core_operations
    (kind, subject, summary, status, actor_type, user_id, key_id, key_name, undo_of,
     compensation_subjects, heartbeat_at)
  values (
    kind, subject, coalesce(summary, '{}'::jsonb), 'applying', v_actor, v_user,
    app.current_key_id(), nullif(current_setting('app.key_name', true), ''), undo_of,
    coalesce(compensation_subjects, '{}'), now()
  )
  returning id into v_id;

  perform set_config('app.operation_id', v_id::text, true);
  return v_id;
end
$$;

create or replace function app.operation_audit_subjects(op uuid)
returns table (subject text, entries bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select a.subject, count(*)
  from app.core_audit_log a
  where a.operation_id = op
    and exists (
      select 1 from app.core_operations o
      where o.id = op and app.operation_visible(o.id, o.user_id, o.key_id, o.subject)
    )
  group by a.subject
  order by a.subject
$$;

create or replace function app.operation_later_changes(op uuid)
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
    where o.id = op and app.operation_visible(o.id, o.user_id, o.key_id, o.subject)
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

create or replace function app.operation_undo_entries(op uuid)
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
      where o.id = op and app.operation_visible(o.id, o.user_id, o.key_id, o.subject)
    )
    and not exists (
      select 1 from app.core_audit_log b
      where b.operation_id = op and not app.can(b.subject, 'write')
    )
  order by a.id
$$;

drop function app.operation_visible(uuid, uuid, text);

-- 9. Guards that recognise system jobs by current_user --------------------------------------------

-- Same functions as in 20261124120100_core_previews_outbox.sql (previews),
-- 20261128120000_core_users_modules.sql (access keys, profiles): they treat any role other than
-- `authenticated` as a system job. app_record_reader acts for a person too, so it gets the same
-- checks (its functions write nothing anyway, section 2).
create or replace function app.core_previews_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user not in ('authenticated', 'app_record_reader') then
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

create or replace function app.core_access_keys_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user not in ('authenticated', 'app_record_reader') then
    return new;
  end if;
  if (new.id, new.user_id, new.type, new.prefix, new.secret_hash, new.created_at, new.last_used_at)
     is distinct from
     (old.id, old.user_id, old.type, old.prefix, old.secret_hash, old.created_at, old.last_used_at)
  then
    raise exception using errcode = '42501', message = 'access key identity cannot change';
  end if;
  if old.revoked_at is not null and new.revoked_at is distinct from old.revoked_at then
    raise exception using errcode = '42501', message = 'a revoked access key stays revoked';
  end if;
  if old.expires_at is not null and old.expires_at <= now()
    and new.expires_at is distinct from old.expires_at
  then
    raise exception using errcode = '42501', message = 'an expired access key stays expired';
  end if;
  if old.user_id <> auth.uid()
    and (new.name, new.permissions, new.expires_at) is distinct from (old.name, old.permissions, old.expires_at)
  then
    raise exception using errcode = '42501', message = 'only the owner edits an access key';
  end if;
  if old.disabled_at is not null and new.disabled_at is distinct from old.disabled_at
    and (
      old.user_id <> auth.uid()
      or app.actor_type() <> 'human'
      or app.current_key_id() is not null
      or not app.is_active_user()
    )
  then
    raise exception using errcode = '42501', message = 'only the owner re-enables a disabled access key';
  end if;
  return new;
end
$$;

create or replace function app.core_profiles_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('authenticated', 'app_record_reader') and not app.can('core.user', 'write') then
    if (to_jsonb(new) - array['display_name', 'locale', 'updated_at', 'updated_by'])
      is distinct from (to_jsonb(old) - array['display_name', 'locale', 'updated_at', 'updated_by'])
    then
      raise exception using errcode = '42501', message = 'without write on core.user a person changes only their own name and language';
    end if;
    if not app.current_operation_is_self(old.user_id) then
      raise exception using errcode = '42501', message = 'an own profile change belongs to a profile_self operation';
    end if;
  end if;
  return new;
end
$$;

-- Hand-over -------------------------------------------------------------------------------------------

do $$
declare
  v_function text;
begin
  -- The reader may own functions in `app` only while they are handed over.
  grant create on schema app to app_record_reader;
  foreach v_function in array array[
    'app.record_timeline_changes(text, uuid, timestamptz, text, integer)',
    'app.record_people(text, uuid)',
    'app.mentionable_people(text, uuid, text, uuid[], integer)',
    'app.my_notifications(boolean, integer)',
    'app.operation_records_readable(uuid)'
  ]
  loop
    -- Privileges first: once the owner changes, only the new owner could change them.
    execute format('revoke execute on function %s from public', v_function);
    execute format('grant execute on function %s to authenticated', v_function);
    execute format('alter function %s owner to app_record_reader', v_function);
  end loop;
  revoke create on schema app from app_record_reader;
end
$$;

-- From here on no connection can SET ROLE to the reader (the migration owner keeps only the
-- membership it needs to administer the role; a later migration grants SET again for itself).
grant app_record_reader to current_user with set false, inherit false;
