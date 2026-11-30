-- Company contact details (user-testing round 1, task A): phone, e-mail and website of the company,
-- edited in Settings > Company and printed on every business document (quotation, order, delivery
-- note, invoice). Written like the other company fields: the `settings` capability and write on
-- `core.settings`, through the record service (audited, undoable).
alter table app.core_settings
  add column phone text check (char_length(phone) <= 40),
  add column email text check (char_length(email) <= 254),
  add column website text check (char_length(website) <= 200);

grant update (phone, email, website) on app.core_settings to authenticated;
