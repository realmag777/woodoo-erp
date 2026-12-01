# Deploying WooDoo to Supabase Cloud and Vercel

This guide takes WooDoo from this repository to a public URL in one sitting (about an hour). You
create the accounts and projects yourself; nothing in the repository talks to a cloud service on
its own. The commands run on your machine from the repository root, after `npm ci`, with Node.js
26 LTS.

What you end up with:

- a Supabase project in the EU (Postgres, Auth, Storage) with WooDoo's schema;
- a Vercel project that builds and serves the app from the GitHub repository, in the same region;
- webhook deliveries every minute from a `pg_cron` job;
- optionally, the demo company _Ferretería Albaida S.L._ with one demo user per role.

Throughout this guide `https://<app>` stands for the public URL of the app: either
`https://<vercel-project-name>.vercel.app` or your own domain. WooDoo itself has no `APP_URL`
variable: it takes its origin from each request (Vercel forwards the host). The URL is entered in
two places only: Supabase Auth (step 7) and the webhook job (step 8).

## 1. Create the Supabase project

1. In the Supabase dashboard, **New project**: name `woodoo`, region **Central EU (Frankfurt)**
   (`eu-central-1`), Postgres 17 (the default; `supabase/config.toml` uses 17).
2. Database password: use **Generate a password** and save it in your password manager. A
   password of letters and digits only avoids URL-encoding it in the connection strings below (if
   it has symbols, write them percent-encoded, e.g. `@` as `%40`).
3. When the project is ready: **Database → Extensions**, enable **pg_cron** and **pg_net**. The
   Vault (`supabase_vault`) is enabled by default.

If you pick another EU region, change `regions` in `vercel.json` to the Vercel region next to it
(Frankfurt `fra1`, Paris `cdg1`, Ireland `dub1`, London `lhr1`, Stockholm `arn1`): every page
makes several database round trips, so the app and the database must sit in the same place.

## 2. Collect the values

| Variable                   | Secret | Required | Where to get it                                                                                                                                                                                  |
| -------------------------- | ------ | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `SUPABASE_URL`             | no     | yes      | **Project Settings → Data API**: Project URL, `https://<ref>.supabase.co`                                                                                                                        |
| `SUPABASE_PUBLISHABLE_KEY` | no     | yes      | **Project Settings → API Keys**: the publishable key `sb_publishable_…`                                                                                                                         |
| `SUPABASE_SECRET_KEY`      | yes    | yes      | **Project Settings → API Keys**: a secret key `sb_secret_…` (server only; never with a `NEXT_PUBLIC_` prefix)                                                                                   |
| `DATABASE_URL`             | yes    | yes      | **Connect** (top bar) **→ Connection string → Transaction pooler**: user `postgres.<ref>`, host `aws-….pooler.supabase.com`, port **6543** (transaction mode, DIRECTRICES 2.7). Copy it and put the database password in place of `[YOUR-PASSWORD]` |
| `DATABASE_DIRECT_URL`      | yes    | yes      | Same dialog, **Session pooler** (port 5432, works over IPv4). The **Direct connection** (`db.<ref>.supabase.co:5432`) works too if your network has IPv6. Used by `deploy:migrate` and `deploy:seed-demo` |
| `WEBHOOK_SECRET_KEY`       | yes    | yes      | Generate: 32+ random characters (command below). Encrypts the webhook signing secrets: changing it later makes existing webhooks unsignable (recreate them)                                    |
| `WEBHOOK_DELIVERY_SECRET`  | yes    | yes      | Generate, different from the one above. The webhook job sends it to `/api/internal/webhooks/deliver`; without it the route answers 503                                                         |
| `DATABASE_POOL_MAX`        | no     | no       | Connections per server instance to the pooler; default 5, keep it unless the pooler reports too many clients                                                                                     |
| `LOG_LEVEL`                | no     | no       | `debug`, `info` (default), `warn` or `error`                                                                                                                                                     |

Not for production: `WEBHOOK_ALLOW_HOSTS` (local testing only, ignored when `NODE_ENV=production`)
and `ALLOW_DEMO_SEED` / `DEMO_SEED_PASSWORD` (step 5, one run only, never in Vercel). `NODE_ENV`
is set by Vercel.

Generate each webhook secret with:

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

## 3. Put the values in `.env.deploy` and check them

On your machine, create `.env.deploy` in the repository root (git-ignored by the `.env*` rule;
never commit it) with the variables of step 2, one `NAME=value` per line, then:

```sh
npm run deploy:check-env
```

It prints `ok`, `MISSING` or `INVALID` per variable, with the reason, never a value, and exits
with an error code when something is wrong. It checks the shapes: https project URL, `sb_…` keys
(or legacy JWT keys), port 6543 for `DATABASE_URL` and not 6543 for `DATABASE_DIRECT_URL`, no
`127.0.0.1`, webhook secrets of 32+ characters that differ from each other. It warns when
`WEBHOOK_ALLOW_HOSTS` or `ALLOW_DEMO_SEED` is set.

## 4. Create the schema: one command

```sh
npm run deploy:migrate -- --dry-run   # optional: lists the migrations it would apply
npm run deploy:migrate
```

It runs `supabase db push` against `DATABASE_DIRECT_URL` (every file of `supabase/migrations`
not applied yet, in order) and then `db:sync-permissions` (the default role permissions and the
module states). It is safe to run again: applied migrations are skipped and the sync keeps admin
overrides. Run it again after every release that adds a migration, before or right after Vercel
deploys it.

## 5. Users: the demo company, or your first admin

There is no sign-up: people are created by an admin in **Ajustes → Usuarios**. You need one admin
to start, either from the demo seed or by hand.

### Option A — the demo company (for a review or a demo)

> **Warning.** This fills the database with the fictional company _Ferretería Albaida S.L._ (21
> customers, 40 products, orders, invoices, history) and five demo accounts, one per role
> (`admin@woodoo.test`, `manager@woodoo.test`, `ventas@woodoo.test`, `almacen@woodoo.test`,
> `lectura@woodoo.test`). Never run it on a database with real business data. The demo password
> in the repository is public, so the cloud accounts get your own password instead.

1. Add two lines to `.env.deploy`: `ALLOW_DEMO_SEED=1` and `DEMO_SEED_PASSWORD=<12+ letters and
digits, not the published one>`.
2. Run `npm run deploy:seed-demo` (after step 4). It loads `supabase/seed.sql`, the demo users
   with that password and every module's demo data. It can run again without duplicating
   anything; a second run puts the demo password back on the five accounts.
3. Remove the two lines from `.env.deploy`. Do not add them to Vercel.
4. Give the reviewers the URL, an e-mail from the list above and the password, through a channel
   other than the repository. The `.test` addresses cannot receive mail, so "forgot password" does
   not work for them: change a password by running step 2 again with a new `DEMO_SEED_PASSWORD`.

### Option B — your first admin (no demo data)

1. **Authentication → Users → Add user → Create new user**: your e-mail, a password of 12+ letters
   and digits, **Auto Confirm User** on.
2. **SQL Editor**, with your e-mail in place of the placeholder (actor type `system`, as the
   seeds write):

   ```sql
   with actor as (
     select set_config('app.actor_type', 'system', true) as actor_type
   )
   insert into app.core_profiles (user_id, display_name, role, locale, is_active)
   select u.id, 'Administrador', 'admin', 'es', true
   from auth.users u, actor
   where u.email = 'you@example.com' and actor.actor_type = 'system';
   ```

3. After step 7, sign in and fill **Ajustes → Empresa** (company data, currency, tax rates,
   invoice series), then create the other people in **Ajustes → Usuarios** (they get an e-mail to
   set their password, which needs SMTP from step 7).

## 6. Create the Vercel project

1. In Vercel, **Add New → Project → Import** the GitHub repository. Framework: Next.js (detected).
   Keep the default install (`npm ci`) and build (`npm run build`) commands and the root
   directory.
2. **Environment Variables**: add the seven required variables of step 2 (plus the optional ones
   you use) for the **Production** environment, with the same values as `.env.deploy`. Mark
   `SUPABASE_SECRET_KEY`, `DATABASE_URL`, `DATABASE_DIRECT_URL`, `WEBHOOK_SECRET_KEY` and
   `WEBHOOK_DELIVERY_SECRET` as **Sensitive**. (`DATABASE_DIRECT_URL` is not read by the app;
   adding it is harmless and keeps the lists equal. You may leave it out of Vercel.)
3. **Settings → Build and Deployment → Node.js Version**: 26.x (Node.js 26 LTS, the version the tests run on; `engines.node` in package.json selects it).
4. **Deploy**. `vercel.json` places the functions in `fra1` (Frankfurt), next to the database.
   The default timeouts are enough: a webhook run sends in parallel with a 5 s limit per call, and
   PDFs are generated in memory.
5. Keep **Deployment Protection** at its default (preview deployments only). If it also covered
   production, the webhook job (step 8) would get 401 instead of reaching the app.
6. Optional: **Settings → Domains** for your own domain; it then becomes `https://<app>`.

Preview deployments get other URLs that Supabase Auth does not allow (step 7) and they use the
production database if you give them its variables: use the production URL for the review.

## 7. Supabase Auth settings

In the Supabase dashboard (the local equivalents are in `supabase/config.toml`, `[auth]`):

- **Authentication → Sign In / Providers**: **Allow new users to sign up** off; **Allow anonymous
  sign-ins** off; Email provider on. Under Email: minimum password length **12**, password
  requirements **letters and digits** (the same policy as the app, `core/auth/schemas.ts`).
- **Authentication → URL Configuration**: Site URL `https://<app>`; Redirect URLs: add
  `https://<app>/reset-password` (the password reset and invitation e-mails link there; a link to
  a URL not on this list falls back to the Site URL and fails).
- **Authentication → Emails → SMTP Settings**: enable custom SMTP (host, port, user, password),
  **Sender email** `no-reply@your-domain` and **Sender name** `WooDoo` (the local equivalent is
  `[local_smtp]` in `supabase/config.toml`; without it people get mail from "Admin", which looks
  like phishing). The built-in sender only delivers to your own team's addresses, a few per hour.
- **Authentication → Emails → Templates**, both with the subjects and HTML of
  `supabase/config.toml` (the app's `/reset-password` page expects these links, not the default
  ones). They are in Spanish, the demo company's language; for another language, replace the texts
  with that language's `email.recovery` / `email.invite` from `messages/*.json`:
  - **Reset password**: subject `Restablecer la contraseña de WooDoo`, body = the content of
    `supabase/templates/recovery.html` (it reads well both when the person asked for it and when
    an admin sent it from **Ajustes → Usuarios**);
  - **Invite user**: subject `Tu acceso a WooDoo`, body = `supabase/templates/invite.html`.
- **Authentication → Rate Limits**: WooDoo calls Auth from the server, so Auth sees Vercel's
  addresses for every person and its per-IP limits are shared by the whole team. For a team of up
  to about 50 people set: sign-ups and sign-ins **300** per 5 min, token refreshes **1800** per 5
  min, token verifications **300** per 5 min, e-mails **30** per hour. Per-person limits are
  WooDoo's own (`core/auth/limits.ts`).
- **JWT expiry**: **Project Settings → JWT Keys** (on older dashboards **Authentication →
  Sessions**), access token expiry **600** seconds (DIRECTRICES 14.3; the app refreshes the session
  cookie when needed). Keep refresh token rotation on.

Two behaviours to know:

- Sign-in attempts are limited to **10 per 15 minutes per account** (plus per-IP limits). Someone
  who keeps typing a wrong password, or guesses at another person's account, locks that account's
  sign-in for up to 15 minutes; it unlocks on its own. This is the trade-off that stops password
  guessing without an admin unlock step.
- The client IP for those limits comes from `X-Forwarded-For`. That is trustworthy behind Vercel,
  which overwrites the header; a bare `next start` exposed directly to the internet would let a
  client choose its IP (the per-account cap still applies). Always run it behind Vercel or a proxy
  that sets the header.

## 8. Webhook delivery job (pg_cron)

Deliveries run when something calls `POST https://<app>/api/internal/webhooks/deliver` with the
header `x-woodoo-delivery-secret: <WEBHOOK_DELIVERY_SECRET>`. A `pg_cron` job does it every minute
through `pg_net`, reading the URL and the secret from the Vault.

1. **Integrations → Vault → Add new secret** (keeps the value out of the SQL history), twice:
   - name `woodoo_app_url`, value `https://<app>` (no trailing slash);
   - name `woodoo_webhook_delivery_secret`, value = `WEBHOOK_DELIVERY_SECRET`.
2. **SQL Editor**:

   ```sql
   select cron.schedule(
     'woodoo-webhooks-deliver',
     '* * * * *',
     $$
     select net.http_post(
       url := (select decrypted_secret from vault.decrypted_secrets
               where name = 'woodoo_app_url') || '/api/internal/webhooks/deliver',
       headers := jsonb_build_object(
         'content-type', 'application/json',
         'x-woodoo-delivery-secret', (select decrypted_secret from vault.decrypted_secrets
                                      where name = 'woodoo_webhook_delivery_secret')
       ),
       body := '{}'::jsonb,
       timeout_milliseconds := 15000
     );
     $$
   );
   ```

3. A minute later, check it ran and the app answered 200:

   ```sql
   select status, return_message, start_time from cron.job_run_details
   order by start_time desc limit 3;
   select status_code, created from net._http_response order by created desc limit 3;
   ```

   401: the two secrets differ. 503: `WEBHOOK_DELIVERY_SECRET` is missing in Vercel (redeploy after
   adding it). 404 or no answer: wrong `woodoo_app_url`.

**New URL** (own domain, renamed project): change only the Vault secret `woodoo_app_url` (Vault
page, or `select vault.update_secret((select id from vault.secrets where name =
'woodoo_app_url'), 'https://<new-app>');`). The job reads it on every run. **New delivery
secret**: change it in Vercel (redeploy) and in the Vault secret. **Stop the job**:
`select cron.unschedule('woodoo-webhooks-deliver');`.

Optional housekeeping: `cron.job_run_details` keeps a row per run (1 440 a day); remove old ones
with `select cron.schedule('woodoo-cron-history', '0 3 * * *', $$delete from cron.job_run_details
where end_time < now() - interval '7 days'$$);`.

Unreferenced uploads (old logos and product images, kept 30 days for undo) have no job: run
`npm run deploy:storage-cleanup` (uses `.env.deploy`) by hand every month or two.

## 9. Check the deployment

Do each step and tick it:

1. **Headers**: `curl -sI https://<app>/login` shows `strict-transport-security: max-age=63072000;
includeSubDomains`, a `content-security-policy` with a `nonce-…`, `x-frame-options: DENY`,
   `x-content-type-options: nosniff`, `referrer-policy` and `permissions-policy`; there is no
   `x-powered-by`.
2. **Sign in** at `https://<app>/login` as the admin (demo or your own). The dashboard shows the
   company's figures; switch language and theme; sign out and in again.
3. **Password reset**: on the login page, **¿Has olvidado la contraseña?** for a real address of
   yours (create that user first in **Ajustes → Usuarios**): the e-mail arrives through your SMTP
   and its link opens `https://<app>/reset-password`.
4. **MCP**: as the admin, user menu → **Mis claves de acceso → MCP (tu IA) → Nueva clave**, preset
   _Solo lectura_. Then:

   ```sh
   curl -s https://<app>/api/mcp \
     -H "Authorization: Bearer wd_mcp_XXXXXXXX_<secret>" \
     -H "Content-Type: application/json" -H "Accept: application/json, text/event-stream" \
     -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"company_get","arguments":{}}}'
   ```

   It answers the company data inside `data`. Then connect your AI client with that URL and key
   (README, "Connect your AI") and ask "¿Qué clientes tienen facturas pendientes?".

5. **REST**: create a key the same way under **API REST**, then
   `curl -s -H "Authorization: Bearer wd_rest_XXXXXXXX_<secret>" "https://<app>/api/v1/crm/contacts?per_page=2"`
   answers two contacts and `RateLimit-*` headers; `https://<app>/api/docs` shows the API.
6. **Webhook**: in **Ajustes → Webhooks** add an `https://` receiver you control (any request
   inspector works) for the event `crm.contact.created`, then create a contact. Within about a
   minute the receiver gets a POST with `X-WooDoo-Signature`, and the delivery log shows it as
   delivered with code 200.
7. **Revoke** the test keys and delete the test webhook.

## Updating later

Push to the branch Vercel deploys from; if the release adds files to `supabase/migrations`, run
`npm run deploy:migrate` with `.env.deploy` too. Nothing else changes between releases.
