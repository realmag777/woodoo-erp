-- Core: accent- and case-insensitive search (user testing round 1, C01/J07).
--
-- People type "Martinez" for "Martínez", "Raco" for "Racó", "Xativa" for "Xàtiva", and phone
-- numbers with or without spaces and +34. Every search compares app.search_text(value) with
-- app.search_text(what was typed), and phone-like text by its digits (app.search_digits).
-- unaccent() is only STABLE (it reads a dictionary); the wrappers name the dictionary explicitly,
-- which makes them safe to declare IMMUTABLE and so usable in expression indexes.

create extension if not exists unaccent with schema extensions;
create extension if not exists pg_trgm with schema extensions;

create function app.search_text(p_value text)
returns text
language sql
immutable
parallel safe
strict
set search_path = ''
as $$
  select lower(extensions.unaccent('extensions.unaccent'::regdictionary, p_value))
$$;

create function app.search_digits(p_value text)
returns text
language sql
immutable
parallel safe
strict
set search_path = ''
as $$
  select regexp_replace(p_value, '[^0-9]', '', 'g')
$$;

revoke execute on function app.search_text(text) from public;
revoke execute on function app.search_digits(text) from public;
grant execute on function app.search_text(text) to authenticated;
grant execute on function app.search_digits(text) to authenticated;

-- Trigram indexes for the searches people make most (contacts and products by name), so a
-- "contains" search stays an index scan when the catalogue grows. Smaller tables are scanned.
create index crm_contacts_name_search_idx on app.crm_contacts
  using gin (app.search_text(name) extensions.gin_trgm_ops);
create index inventory_products_name_search_idx on app.inventory_products
  using gin (app.search_text(name) extensions.gin_trgm_ops);
