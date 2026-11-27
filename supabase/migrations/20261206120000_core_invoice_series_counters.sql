-- Invoice numbering has one source of truth (carried over from 2.6a, brief 06): the counters of
-- the invoicing module (app.invoicing_series_counters, per series code and year, taken FOR UPDATE
-- inside the issue's transaction). The settings' invoice series keep only how a number looks —
-- code, prefix, padding, rectifying, active — so `next_number` leaves them, with the guard that
-- protected it. Removing or renaming a series no longer loses a counter: the counters stay with
-- invoicing under the series code, and a number already used is refused there (unique number).

-- Invoice series (DIRECTRICES 9.2): 1–20 of {code, prefix, padding, rectifying, active}, codes
-- unique, at least one active ordinary series. Mirrored by core/settings/rules.ts.
create or replace function app.valid_invoice_series(series jsonb)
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
        <> array['active', 'code', 'padding', 'prefix', 'rectifying']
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

revoke execute on function app.valid_invoice_series(jsonb) from public;
grant execute on function app.valid_invoice_series(jsonb) to authenticated;

-- The settings row keeps its identity; nothing else to guard here any more.
create or replace function app.core_settings_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.id, new.singleton) is distinct from (old.id, old.singleton) then
    raise exception using errcode = '42501', message = 'the settings row keeps its identity';
  end if;
  return new;
end
$$;

revoke execute on function app.core_settings_guard() from public;

-- The stored series without their old counters (a system write, audited as such). Nothing was
-- numbered before invoicing existed, so no counter is lost.
select set_config('app.actor_type', 'system', false);
update app.core_settings
set invoice_series = (
  select jsonb_agg(item - 'next_number' order by position)
  from jsonb_array_elements(invoice_series) with ordinality as e(item, position)
)
where singleton;
select set_config('app.actor_type', '', false);
