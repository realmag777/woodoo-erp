-- Seed data for local development and tests (DIRECTRICES 8.3).
-- Applied by `npm run db:reset` (after migrations) and by `npm run db:seed`.
-- Modules add their minimal seed here in later stages. Keep it idempotent:
-- `npm run db:seed` may run it again on a database that already has the data.
-- `supabase db query --file` runs one statement: each seed is a single statement.

-- The demo company (fictional; the NIF/CIF only passes the checksum). The settings row is
-- audited: a system write (actor type `system`, DIRECTRICES 3.4), set in the same statement
-- before the row changes (the audit trigger runs at its end).
with actor as (
  select set_config('app.actor_type', 'system', true) as actor_type
)
update app.core_settings
set company_name = 'Ferretería Albaida S.L.',
    legal_name = 'Ferretería Albaida, Sociedad Limitada',
    tax_id = 'B46000006',
    street = 'Avenida del Puerto 123',
    postal_code = '46023',
    city = 'Valencia',
    province = 'Valencia',
    country = 'ES',
    phone = '+34 963 00 00 00',
    email = 'hola@ferreteriaalbaida.test',
    website = 'www.ferreteriaalbaida.test',
    default_language = 'es',
    currency = 'EUR'
where singleton
  and exists (select 1 from actor where actor_type = 'system');
