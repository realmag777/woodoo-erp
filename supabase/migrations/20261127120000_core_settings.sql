-- Core: company settings, the self-edit of one's own profile, logo storage, and two hardenings
-- (stage 2.6a; DIRECTRICES 2.3, 2.6, 3.4, 3.6, 4.3, 9.1, 9.2, 14.5).
--
-- 1. A forged `system` actor: a user session that sets app.actor_type = 'system' gets nothing.
-- 2. Self-edit: operation kind `profile_self` lets every active person change their own display
--    name and language (subject core.user, own row, those two columns only) and undo it.
-- 3. app.core_settings: the single row of company settings (model `core.settings`), with the
--    tax rates and invoice series as JSONB arrays checked here as well as in the app.
-- 4. The private Storage bucket `company` for the logo (server-side access only).
-- 5. The custom field limit is raised with a constraint name, so the app can name the refusal.

-- 1. Forged system actor ----------------------------------------------------------------------

-- Actor type `system` belongs to jobs on the connection's own role (withSystem, seed, sync). A
-- transaction running as `authenticated` or `anon` that claims it gets 'forged', which no check
-- accepts: app.can is false, operation_begin and the audit trigger refuse. The `role` setting
-- is the SET ROLE of the transaction; SECURITY DEFINER functions do not change it.
create or replace function app.actor_type()
returns text
language sql
stable
set search_path = ''
as $$
  select case
    when coalesce(current_setting('app.actor_type', true), '') = 'system'
      and coalesce(current_setting('role', true), 'none') in ('authenticated', 'anon')
    then 'forged'
    else coalesce(current_setting('app.actor_type', true), '')
  end
$$;

-- 2. Self-edit of one's own profile -------------------------------------------------------------

insert into app.core_operation_kinds (kind) values ('profile_self');

-- The person whose own profile operation `op` may write, or NULL when `op` is not limited: an
-- operation of kind profile_self writes only its author's profile, and so does an undo of one.
create function app.operation_self_scope(op uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when o.kind = 'profile_self' then o.user_id
    when o.kind = 'undo' and t.kind = 'profile_self' then t.user_id
  end
  from app.core_operations o
  left join app.core_operations t on t.id = o.undo_of
  where o.id = op
$$;

revoke execute on function app.operation_self_scope(uuid) from public;

-- Same function as in 20261124120000_core_operations_audit.sql, plus the self-edit rules:
-- - kind profile_self: subject core.user, a person in their own name (no key); no write on
--   core.user needed — the profile guard and the audit trigger keep it to their own name and
--   language;
-- - an undo of a profile_self operation by its own author needs neither `undo` nor write on
--   core.user: it needs what the operation needed (being that person), nothing more.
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
      or (not v_system and not app.operation_visible(v_target.user_id, v_target.key_id, v_target.subject))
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

-- Same function as in 20261124120000_core_operations_audit.sql, except that the author of a
-- profile_self operation marks its undo without the `undo` capability (see operation_begin).
create or replace function app.operation_mark_undone(op uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_undo uuid := app.current_operation_id();
  v_compensation text[];
begin
  select u.compensation_subjects into v_compensation
  from app.core_operations u
  where u.id = v_undo
    and u.undo_of = op
    and u.status = 'applied'
    and u.actor_type = app.actor_type()
    and u.user_id is not distinct from auth.uid()
    and u.key_id is not distinct from app.current_key_id();
  if v_undo is null or not found then
    raise exception using errcode = '42501', message = 'no applied undo operation for this operation';
  end if;
  if app.actor_type() <> 'system' and not app.can('undo', 'write')
    and not (
      app.actor_type() = 'human' and app.current_key_id() is null
      and app.operation_self_scope(op) = auth.uid()
    )
  then
    raise exception using errcode = '42501', message = 'undo needs the undo capability';
  end if;
  if app.operation_written_records(v_undo) = 0 then
    raise exception using errcode = '55000', message = 'an undo that restored nothing does not undo';
  end if;
  if exists (
    select 1
    from app.core_audit_log w
    where w.operation_id = v_undo
      and not exists (
        select 1 from app.core_audit_log t
        where t.operation_id = op and t.subject = w.subject and t.record_id = w.record_id
      )
      and not (
        w.subject = any (v_compensation)
        and exists (
          select 1 from app.core_audit_log c
          where c.operation_id = v_undo and c.subject = w.subject and c.record_id = w.record_id
            and c.action = 'insert'
        )
      )
  ) then
    raise exception using errcode = '42501', message = 'the undo changed records outside the operation';
  end if;
  update app.core_operations o
  set status = 'undone', undone_by = v_undo
  where o.id = op and o.status in ('applied', 'partial') and o.undone_by is null;
  if not found then
    raise exception using errcode = '55000', message = 'operation cannot be undone';
  end if;
end
$$;

-- Without write on core.user a person changes only their own display name and language: role,
-- active flag, custom field values and identity stay. Their own row only (RLS, policy
-- core_profiles_update).
create or replace function app.core_profiles_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user = 'authenticated'
    and not app.can('core.user', 'write')
    and (to_jsonb(new) - array['display_name', 'locale', 'updated_at', 'updated_by'])
      is distinct from (to_jsonb(old) - array['display_name', 'locale', 'updated_at', 'updated_by'])
  then
    raise exception using errcode = '42501', message = 'without write on core.user a person changes only their own name and language';
  end if;
  return new;
end
$$;

-- A person reads the audit entries of their own profile that they wrote themselves (the undo of
-- their own name or language change reads them); everything else needs read on the subject.
drop policy core_audit_log_select on app.core_audit_log;
create policy core_audit_log_select on app.core_audit_log
  for select to authenticated
  using (
    app.can(subject, 'read')
    or (
      subject = 'core.user'
      and record_id = (select auth.uid())
      and user_id = (select auth.uid())
      and key_id is null
      and (select app.actor_type()) = 'human'
      and (select app.current_key_id()) is null
    )
  );

-- Same function as in 20261125120000_core_model_engine.sql, plus two rules:
-- - a forged system actor (a user session claiming `system`, see app.actor_type) is refused;
-- - an operation limited to one person's profile (profile_self, or its undo) writes nothing else.
create or replace function app.audit_row()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_table text := tg_table_schema || '.' || tg_table_name;
  v_actor text := app.actor_type();
  v_op uuid := app.current_operation_id();
  v_config app.core_audited_tables;
  v_skip text[];
  v_before jsonb;
  v_after jsonb;
  v_changed text[];
  v_row jsonb;
  v_record uuid;
  v_scope uuid;
begin
  select * into v_config from app.core_audited_tables t where t.table_name = v_table;
  if not found then
    raise exception using errcode = '55000', message = format('table %s is not registered for audit', v_table);
  end if;
  if v_actor = 'forged' then
    raise exception using errcode = '42501', message = 'a user session cannot act as a system job';
  end if;
  -- session_user, not current_user: inside this SECURITY DEFINER function current_user is its owner.
  if v_actor = '' and tg_op = 'DELETE' and session_user = 'supabase_auth_admin' then
    v_actor := 'system';
  end if;
  if v_actor not in ('human', 'agent', 'integration', 'system') then
    raise exception using errcode = '42501', message = 'audited write without actor context';
  end if;
  if v_op is null and v_actor <> 'system' then
    raise exception using errcode = '42501', message = 'audited write outside an operation';
  end if;
  if v_op is not null and not app.operation_is_open_for_actor(v_op) then
    raise exception using errcode = '42501', message = 'operation is not open for this actor';
  end if;

  v_skip := v_config.excluded_columns;
  if tg_op <> 'INSERT' then
    v_before := to_jsonb(old) - v_skip;
  end if;
  if tg_op <> 'DELETE' then
    v_after := to_jsonb(new) - v_skip;
  end if;
  v_record := (coalesce(v_after, v_before) ->> v_config.id_column)::uuid;

  if v_op is not null then
    v_scope := app.operation_self_scope(v_op);
    if v_scope is not null
      and (v_table <> 'app.core_profiles' or tg_op <> 'UPDATE' or v_record <> v_scope)
    then
      raise exception using errcode = '42501', message = 'a profile operation writes only its own profile';
    end if;
  end if;

  if tg_op = 'UPDATE' then
    select coalesce(array_agg(k order by k), '{}') into v_changed
    from jsonb_object_keys(v_after) as k
    where k not in ('updated_at', 'updated_by')
      and (v_before -> k) is distinct from (v_after -> k);
    if cardinality(v_changed) = 0 then
      return null;
    end if;
  else
    v_row := coalesce(v_after, v_before);
    select coalesce(array_agg(k order by k), '{}') into v_changed
    from jsonb_object_keys(v_row) as k
    where k not in ('created_at', 'created_by', 'updated_at', 'updated_by')
      and v_row -> k <> 'null'::jsonb;
  end if;

  insert into app.core_audit_log
    (operation_id, subject, table_name, record_id, action, before, after, changed_fields,
     actor_type, user_id, key_id, key_name)
  values (
    v_op, v_config.subject, v_table, v_record,
    lower(tg_op), v_before, v_after, v_changed,
    v_actor, auth.uid(), app.current_key_id(), nullif(current_setting('app.key_name', true), '')
  );
  return null;
end
$$;

revoke execute on function app.audit_row() from public;

-- 3. Company settings ---------------------------------------------------------------------------

-- A label as text per language (like custom field labels, DIRECTRICES 11.4): {"es": "…", …}.
create function app.valid_label(label jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select jsonb_typeof(label) = 'object'
    and (select count(*) from jsonb_object_keys(label)) between 1 and 10
    and not exists (
      select 1 from jsonb_each(label) as e
      where e.key !~ '^[a-z]{2}$'
        or jsonb_typeof(e.value) <> 'string'
        or char_length(btrim(e.value #>> '{}')) not between 1 and 80
    )
$$;

-- Tax rates (DIRECTRICES 9.1): 1–20 of {id, label, rate_bp (basis points: 2100 = 21 %),
-- default}, ids unique, exactly one default. Mirrored by core/settings/rules.ts.
create function app.valid_tax_rates(rates jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_item jsonb;
  v_ids text[] := '{}';
  v_defaults integer := 0;
begin
  if jsonb_typeof(rates) is distinct from 'array'
    or jsonb_array_length(rates) not between 1 and 20
  then
    return false;
  end if;
  for v_item in select value from jsonb_array_elements(rates) loop
    if jsonb_typeof(v_item) <> 'object'
      or (select array_agg(k collate "C" order by k collate "C") from jsonb_object_keys(v_item) as k)
        <> array['default', 'id', 'label', 'rate_bp']
      or jsonb_typeof(v_item -> 'id') <> 'string'
      or (v_item ->> 'id') !~ '^[a-z0-9_-]{1,40}$'
      or (v_item ->> 'id') = any (v_ids)
      or jsonb_typeof(v_item -> 'rate_bp') <> 'number'
      or (v_item ->> 'rate_bp') !~ '^[0-9]{1,5}$'
      or (v_item ->> 'rate_bp')::integer > 10000
      or jsonb_typeof(v_item -> 'default') <> 'boolean'
      or not app.valid_label(v_item -> 'label')
    then
      return false;
    end if;
    v_ids := v_ids || (v_item ->> 'id');
    if (v_item ->> 'default')::boolean then
      v_defaults := v_defaults + 1;
    end if;
  end loop;
  return v_defaults = 1;
end
$$;

-- Invoice series (DIRECTRICES 9.2): 1–20 of {code, prefix, padding, rectifying, active,
-- next_number}, codes unique, at least one active ordinary series. `next_number` is
-- {"<year>": <next number>}, kept by the invoicing stage; settings never set it. Mirrored by
-- core/settings/rules.ts.
create function app.valid_invoice_series(series jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_item jsonb;
  v_codes text[] := '{}';
  v_ordinary integer := 0;
begin
  if jsonb_typeof(series) is distinct from 'array'
    or jsonb_array_length(series) not between 1 and 20
  then
    return false;
  end if;
  for v_item in select value from jsonb_array_elements(series) loop
    if jsonb_typeof(v_item) <> 'object'
      or (select array_agg(k collate "C" order by k collate "C") from jsonb_object_keys(v_item) as k)
        <> array['active', 'code', 'next_number', 'padding', 'prefix', 'rectifying']
      or jsonb_typeof(v_item -> 'code') <> 'string'
      or (v_item ->> 'code') !~ '^[A-Z][A-Z0-9]{0,3}$'
      or (v_item ->> 'code') = any (v_codes)
      or jsonb_typeof(v_item -> 'prefix') <> 'string'
      or (v_item ->> 'prefix') !~ '^([A-Z0-9/-]|\{YYYY\}|\{YY\}){0,12}$'
      or char_length(v_item ->> 'prefix') > 24
      or jsonb_typeof(v_item -> 'padding') <> 'number'
      or (v_item ->> 'padding') !~ '^[1-8]$'
      or jsonb_typeof(v_item -> 'rectifying') <> 'boolean'
      or jsonb_typeof(v_item -> 'active') <> 'boolean'
      or jsonb_typeof(v_item -> 'next_number') <> 'object'
      or exists (
        select 1 from jsonb_each(v_item -> 'next_number') as n
        where n.key !~ '^[0-9]{4}$'
          or jsonb_typeof(n.value) <> 'number'
          or (n.value #>> '{}') !~ '^[1-9][0-9]{0,8}$'
      )
    then
      return false;
    end if;
    v_codes := v_codes || (v_item ->> 'code');
    if (v_item ->> 'active')::boolean and not (v_item ->> 'rectifying')::boolean then
      v_ordinary := v_ordinary + 1;
    end if;
  end loop;
  return v_ordinary >= 1;
end
$$;

-- Check constraints run their functions with the writer's privileges: pure checks, granted.
revoke execute on function app.valid_label(jsonb) from public;
revoke execute on function app.valid_tax_rates(jsonb) from public;
revoke execute on function app.valid_invoice_series(jsonb) from public;
grant execute on function app.valid_label(jsonb) to authenticated;
grant execute on function app.valid_tax_rates(jsonb) to authenticated;
grant execute on function app.valid_invoice_series(jsonb) to authenticated;

-- One row (singleton). Company data for documents (DIRECTRICES 9.3), the language of first
-- visits (4.3), the currency, the tax rates and the invoice series. Read by every signed-in
-- actor (company name and currency are needed everywhere); written with the `settings`
-- capability and write on `core.settings` (admin by default), through the record service.
create table app.core_settings (
  id uuid primary key default gen_random_uuid(),
  singleton boolean not null default true unique check (singleton),
  company_name text not null check (char_length(btrim(company_name)) between 1 and 120),
  legal_name text check (char_length(legal_name) <= 200),
  -- Format only; the NIF/NIE/CIF checksum is checked by the app (core/fields/tax-id.ts).
  tax_id text check (tax_id ~ '^[A-Z0-9]{9}$'),
  street text check (char_length(street) <= 200),
  postal_code text check (char_length(postal_code) <= 10),
  city text check (char_length(city) <= 100),
  province text check (char_length(province) <= 100),
  country text not null default 'ES' check (country ~ '^[A-Z]{2}$'),
  -- An object of the private bucket `company`, named by the app (random name, 14.5).
  logo_path text check (logo_path ~ '^logos/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|webp)$'),
  -- The enabled languages are the app's translation files (4.3); the app checks the value.
  default_language text not null default 'es' check (default_language ~ '^[a-z]{2}$'),
  currency text not null default 'EUR' check (currency ~ '^[A-Z]{3}$'),
  tax_rates jsonb not null check (app.valid_tax_rates(tax_rates)),
  invoice_series jsonb not null check (app.valid_invoice_series(invoice_series)),
  custom jsonb not null default '{}'::jsonb check (jsonb_typeof(custom) = 'object'),
  created_at timestamptz not null default now(),
  created_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id) on delete set null
);

create index core_settings_custom_gin on app.core_settings using gin (custom jsonb_path_ops);

-- Identity stays, and invoice numbering only moves forward: a series that has numbered invoices
-- (a counter in next_number) stays, and its counters never go down — not by an edit, not by an
-- undo (DIRECTRICES 9.2: no gaps, no repeated numbers). System jobs (seed, maintenance) are exempt.
create function app.core_settings_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_old jsonb;
  v_new jsonb;
  v_year record;
begin
  if (new.id, new.singleton) is distinct from (old.id, old.singleton) then
    raise exception using errcode = '42501', message = 'the settings row keeps its identity';
  end if;
  if app.actor_type() = 'system' then
    return new;
  end if;
  for v_old in select value from jsonb_array_elements(old.invoice_series) loop
    continue when v_old -> 'next_number' = '{}'::jsonb;
    select value into v_new
    from jsonb_array_elements(new.invoice_series)
    where value ->> 'code' = v_old ->> 'code';
    if v_new is null then
      raise exception using errcode = '23514', message = 'a series with numbered invoices stays',
        constraint = 'core_settings_series_numbered';
    end if;
    for v_year in select key, value from jsonb_each(v_old -> 'next_number') loop
      if coalesce((v_new -> 'next_number' ->> v_year.key)::bigint, 0) < (v_year.value #>> '{}')::bigint then
        raise exception using errcode = '23514', message = 'invoice counters never go down',
          constraint = 'core_settings_series_numbered';
      end if;
    end loop;
  end loop;
  return new;
end
$$;

revoke execute on function app.core_settings_guard() from public;

create trigger core_settings_guard
  before update on app.core_settings
  for each row execute function app.core_settings_guard();

-- The row, with neutral company data; the demo seed (supabase/seed.sql) fills the demo company.
-- Tax rates: IVA 21 / 10 / 4 / 0 % (DIRECTRICES 9.1). Series: F (invoices) and R (rectifying).
-- A system write: the table is audited from the start (enable_audit below runs after it).
insert into app.core_settings (company_name, country, default_language, currency, tax_rates, invoice_series)
values (
  'WooDoo',
  'ES',
  'es',
  'EUR',
  '[
    {"id": "iva21", "label": {"es": "IVA general", "en": "Standard VAT"}, "rate_bp": 2100, "default": true},
    {"id": "iva10", "label": {"es": "IVA reducido", "en": "Reduced VAT"}, "rate_bp": 1000, "default": false},
    {"id": "iva4", "label": {"es": "IVA superreducido", "en": "Super-reduced VAT"}, "rate_bp": 400, "default": false},
    {"id": "iva0", "label": {"es": "Exento", "en": "Exempt"}, "rate_bp": 0, "default": false}
  ]'::jsonb,
  '[
    {"code": "F", "prefix": "F{YYYY}-", "padding": 4, "rectifying": false, "active": true, "next_number": {}},
    {"code": "R", "prefix": "R{YYYY}-", "padding": 4, "rectifying": true, "active": true, "next_number": {}}
  ]'::jsonb
);

alter table app.core_settings enable row level security;

grant select on app.core_settings to authenticated;
-- Insert exists for the model's write level (the single row makes a second one fail); no delete.
grant insert on app.core_settings to authenticated;
grant update (company_name, legal_name, tax_id, street, postal_code, city, province, country,
  logo_path, default_language, currency, tax_rates, invoice_series, custom)
  on app.core_settings to authenticated;

create policy core_settings_select on app.core_settings
  for select to authenticated
  using (true);

create policy core_settings_insert on app.core_settings
  for insert to authenticated
  with check ((select app.can('settings', 'write')) and (select app.can('core.settings', 'write')));

create policy core_settings_update on app.core_settings
  for update to authenticated
  using ((select app.can('settings', 'write')) and (select app.can('core.settings', 'write')))
  with check ((select app.can('settings', 'write')) and (select app.can('core.settings', 'write')));

select app.enable_audit('app.core_settings', 'core.settings');

-- The language of first visits (DIRECTRICES 4.3), for guests too (role anon, before sign-in).
create function app.default_language()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select s.default_language from app.core_settings s where s.singleton
$$;

revoke execute on function app.default_language() from public;
grant execute on function app.default_language() to anon, authenticated;

-- core.settings joins the subjects no access key may carry: writing it is administration
-- (DIRECTRICES 2.6), like `settings` itself. Agents still read the row (select policy above).
alter table app.core_permission_subjects
  drop constraint core_permission_subjects_admin_capabilities,
  add constraint core_permission_subjects_admin_capabilities
    check (not (key_allowed and subject in ('users', 'settings', 'modules', 'audit', 'core.user', 'core.settings')));

-- Same function as in 20261126120000_core_custom_fields.sql, with core.settings refused to
-- agents and integrations by name like the other admin subjects.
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
  -- Only people administer: checked by name, before anything a row could say. core.user and
  -- core.settings are administration too (roles; company settings).
  if can.subject in ('users', 'settings', 'modules', 'audit', 'core.user', 'core.settings')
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

-- 4. Logo storage (DIRECTRICES 14.5) ---------------------------------------------------------------

-- Private bucket: no policy on storage.objects lets `anon` or `authenticated` read or write it,
-- so only server code with the secret key reaches it, after the app's own checks (upload:
-- `settings`; download: any signed-in person, through /api/settings/logo). The bucket's own
-- limits repeat the app's: 512 KB, PNG / JPEG / WebP.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('company', 'company', false, 524288, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- 5. Custom field limit with a constraint name -----------------------------------------------------

-- Same function as in 20261126120000_core_custom_fields.sql; the limit refusal now names the
-- constraint `core_custom_fields_limit`, so a change set that hits it at apply time is reported
-- as "too many fields", not as a generic failure.
create or replace function app.core_custom_fields_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_table regclass;
  v_value text;
begin
  v_table := app.custom_field_table(new.subject);
  if tg_op = 'INSERT' then
    if v_table is null then
      raise exception using errcode = '22023', message = 'custom fields need a model table with a custom column';
    end if;
    if new.deleted_at is not null then
      raise exception using errcode = '42501', message = 'a custom field is created, not deleted';
    end if;
  end if;

  if new.deleted_at is null and (tg_op = 'INSERT' or old.deleted_at is not null) then
    perform pg_advisory_xact_lock(hashtext('app.core_custom_fields:' || new.subject));
    if (
      select count(*) from app.core_custom_fields f
      where f.subject = new.subject and f.deleted_at is null
        and f.id is distinct from new.id
    ) >= app.custom_field_limit() then
      raise exception using errcode = '23514', message = 'too many custom fields on this model',
        constraint = 'core_custom_fields_limit';
    end if;
  end if;
  if tg_op = 'INSERT' then
    return new;
  end if;

  if (new.id, new.subject, new.key, new.created_at, new.created_by)
     is distinct from (old.id, old.subject, old.key, old.created_at, old.created_by)
  then
    raise exception using errcode = '42501', message = 'the identity of a custom field never changes';
  end if;
  if new.deleted_at is distinct from old.deleted_at
    and app.actor_type() <> 'system'
    and not app.can('core.custom_field', 'delete')
  then
    raise exception using errcode = '42501', message = 'deleting a custom field needs the admin role';
  end if;
  if old.deleted_at is not null and new.deleted_at is not null
    and (new.type, new.labels, new.help, new.required, new.default_value, new.options,
         new.show_in_list, new.searchable, new.position, new.archived_at)
      is distinct from
        (old.type, old.labels, old.help, old.required, old.default_value, old.options,
         old.show_in_list, old.searchable, old.position, old.archived_at)
  then
    raise exception using errcode = '42501', message = 'a deleted custom field cannot change';
  end if;
  if new.type <> old.type and app.custom_field_count_internal(v_table, new.key, null) > 0 then
    raise exception using errcode = '23514', message = 'the type of a custom field cannot change while records hold a value';
  end if;
  for v_value in
    select o ->> 'value' from jsonb_array_elements(old.options) as o
    except
    select o ->> 'value' from jsonb_array_elements(new.options) as o
  loop
    if app.custom_field_count_internal(
      v_table,
      new.key,
      case when old.type = 'multichoice' then jsonb_build_array(v_value) else to_jsonb(v_value) end
    ) > 0 then
      raise exception using errcode = '23514', message = 'an option value in use cannot be removed or changed';
    end if;
  end loop;
  return new;
end
$$;

revoke execute on function app.core_custom_fields_guard() from public;
