# Demo credentials

Sign-in data of the demo users, for reviewers (DIRECTRICES 2.1). These users exist only in the
local and demo databases; they are created by `npm run db:seed-users` (part of `npm run db:seed`
and `npm run db:reset`) from `supabase/seed-users.json`. They are not secrets, so this file and the
seed files (`supabase/seed*.sql`, `supabase/seed*.json`) are the only ones allow-listed in the
secret scanner, by path. Never put any other key, token or password here.

There is no self-registration: users come from the seed and from an admin.

Sign in at <http://127.0.0.1:3300/login> (after `npm run demo`, or `npm run db:start`, `npm run db:reset`
and `npm run dev`). All demo users share one password:

**Password:** `WooDoo-Demo-2026` (from `supabase/seed-users.json`, key `password`)

| Role | Email | Name | Rights |
| ---- | ----- | ---- | ------ |
| admin | `admin@woodoo.test` | Lucía Fernández | Everything, including users, settings, modules and audit |
| manager | `manager@woodoo.test` | Javier Moreno | Business data, audit log, custom fields, bulk edits and undo; no users, settings or modules |
| sales | `ventas@woodoo.test` | Carmen Ruiz | Sales side (contacts, quotes, orders, invoices), undo |
| warehouse | `almacen@woodoo.test` | Pablo Gómez | Products, stock, delivery notes, bulk edits |
| readonly | `lectura@woodoo.test` | Elena Navarro | Read only |

The rights per role are the defaults in `core/permissions/defaults.ts` plus each module's
manifest; the modules arrive in stages 3–6. The seed never runs against a non-local Supabase
unless `ALLOW_DEMO_SEED=1` is set (for a deliberate demo deployment).

Mail sent by the local stack (password reset) is caught by Mailpit: <http://127.0.0.1:54324>.
