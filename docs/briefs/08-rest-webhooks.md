# Task brief — Stage 8: REST API and webhooks

DIRECTRICES 10 (all), 14.4 (SSRF), 2.6 (keys), 3.4 (actor `integration`), 13.1 (bulk with preview). Same foundation as MCP (10.9): schema resolver, record service, change-set engine, key table, audit.


## Simplifications (Orchestrator, 2026-11-26 — these override the sections below where they conflict)

- REST generated from the same definitions as MCP. `/api/docs`: a simple server-rendered page from the OpenAPI document (no Scalar/Redoc, no CSP work).
- SSRF: check resolved IPs in the HTTP agent's own `lookup` (covers DNS rebinding), no redirects followed; the brief's test list is enough.
- Locally, webhook delivery runs via `npm run webhooks:deliver` (e2e calls the delivery route directly); the `pg_cron` job is created by the deployment migration (stage 10). DIRECTRICES 10.5 reads "in the cloud; locally by script".
- No "test delivery" button; keep the delivery log with retry.
- **Split into two tasks:** **8a** — `/api/v1` generated endpoints (list/get/create/update/delete within key ∩ role, `visibleTo` and `serviceOnly` respected), module endpoints via `rest.routes` validated against manifests, bulk preview → apply → undo, errors, rate limits with headers, OpenAPI 3.1 + simple docs page, REST keys page (`type=rest`, same component and presets), audit actor `integration`. **8b** — webhooks: tables, Settings page, outbox delivery with HMAC signature, retries, delivery log, SSRF checks, `npm run webhooks:deliver`, the e2e with a local receiver.

## Decisions already made

1. **Routes** `/api/v1/[...path]` (one route handler dispatching to generated endpoints): `GET /api/v1/<model>` (q, filters as `filter[field][op]=value`, `sort=field,-other`, `page`, `per_page` ≤ 100, response `{ data, meta: { total, page, per_page } }` + `Link` header), `GET /api/v1/<model>/<id>`, `POST`, `PATCH`, `DELETE` (soft); `<model>` path segment from the subject (`crm.contact` → `crm/contacts`). Module endpoints via the `rest.routes` filter, **validated against the owner's manifest `restRoutes`**. Bulk: `POST /api/v1/bulk/preview` → `{ token, count, items, excluded }`, `POST /api/v1/operations/apply` `{ token, count }`, `POST /api/v1/operations/<id>/undo` (returns a preview; applied via apply).
2. **Auth**: `Authorization: Bearer wd_rest_…` → Actor `integration`; per-key rate limit (e.g. 600/min) with `RateLimit-*` headers and 429; failed auth per-IP limit. No cookies accepted on `/api/v1` (CSRF not applicable; reject cookie-only requests).
3. **Errors** (10.7): one JSON format `{ "error": { "code": "validation_failed", "message": "<i18n en>", "details": [...] } }` with stable codes (unauthorized, forbidden, not_found, validation_failed, conflict, rate_limited, preview_required, confirmation_invalid, count_mismatch, locked, internal); never stack traces/SQL.
4. **OpenAPI 3.1** generated per request from the schema resolver (custom fields included, permission-filtered for the calling key when authenticated, full public shape otherwise) at `/api/v1/openapi.json`; human docs at `/api/docs` (Scalar or Redoc via npm, self-hosted assets, CSP-compatible — verify no inline script without nonce; otherwise render a simple server-side docs page from the spec).
5. **API keys page**: same page as MCP with `type=rest` (stage 7 component reused).
6. **Webhooks** (10.5, 14.4): `app.core_webhooks(id, url, events text[], secret (shown once, stored encrypted or hashed + derived HMAC key — store the secret encrypted with a key from env `WEBHOOK_SECRET_KEY`), active, created_by…)`, `app.core_webhook_deliveries(id, webhook_id, event_id, attempt, status, response_code, response_ms, error, created_at)`. Settings page "Webhooks" (capability `settings`): create (URL https only, events from enabled modules' `webhookEvents`), secret once, test delivery button, delivery log with retry. Delivery worker: route handler `/api/internal/webhooks/deliver` protected by a shared secret header (env), triggered **every minute by `pg_cron` + `pg_net`** (local and cloud — migration creates the job reading the app URL from a setting) and also runnable by `npm run webhooks:deliver` locally; reads due outbox rows (`deliverable`, `next_attempt_at <= now()`), signs body with HMAC-SHA256 (`X-WooDoo-Signature: t=<ts>,v1=<hex>`, timestamp for replay protection), POSTs with 5 s timeout and 64 KB response cap, retries 1 min / 5 min / 30 min / 2 h / 12 h then failed. **SSRF**: URL must be https; host resolved and every resolved IP checked against localhost, private (10/8, 172.16/12, 192.168/16), link-local (169.254/16 incl. metadata 169.254.169.254), CGNAT, IPv6 loopback/ULA/link-local, on save **and** on every delivery; connect to the vetted IP (no DNS rebinding); no redirects followed. Local testing uses an allow-list env `WEBHOOK_ALLOW_HOSTS=127.0.0.1:<port>` honoured only when `NODE_ENV !== 'production'` (documented).
7. **Audit**: actor `integration` + key name (10.4).

## Acceptance criteria

1. Per endpoint (10.8) tests: no key → 401, wrong type/revoked → 401, no permission → 403, success, validation error → 422 with the format; IDOR on ids; rate limit 429 with headers.
2. Bulk via REST: preview → apply with count → undo; wrong count refused.
3. OpenAPI validates (a schema validator in tests), includes custom fields; docs page renders under CSP (prod e2e).
4. Webhooks: signature verifiable with the documented algorithm (test computes it), retries schedule, delivery log; SSRF tests: `https://127.0.0.1`, `https://localhost`, `https://169.254.169.254`, `https://10.0.0.1`, a hostname resolving to a private IP (mock resolver), `http://` URL, redirect to a private IP → all refused at save and/or delivery.
5. E2E: create a REST key, call `GET /api/v1/crm/contacts` from Playwright's request context, create a webhook pointing to a local test receiver (allow-listed in dev), confirm an order → receiver gets a signed `sales.order.confirmed`.
6. All checks green: typecheck, lint, format:check, test, test:coverage, test:e2e (dev + prod), security, build, Linux.

## Carried over from 7b review (do in 8a)

- The change-set engine trusts the `kind` it is given: `engine.changes.preview(actor, {kind: "sales_quotation", items: [...]})` skips `bulk` and counts as internal (`serviceOnly` writable). No caller path passes a kind today — make `preview` refuse module kinds (leave them to `previewPlan`), so REST cannot ever pass one through.
- `invoicing_payment_register` accepts a 200-char `reference`, the DB allows 100: set `maxLength: 100` in the tool schema (and the same limit for REST).

## Carried over from 8a review (do in 8b)

- A module action (MCP tool or REST `/actions/<name>`) previews fine but fails at apply with the generic "batch failed" when the key lacks a model the action writes (e.g. `sales_order_confirm` without `inventory.stock_move`); the preview also shows stock as 0 because the key cannot read it. Simplest answer: refuse at preview with a clear message naming the missing permission (or, if that is not cheap, say it in the tool description and docs).

## DIRECTRICES sections

2.4–2.6, 3.4, 10.1–10.9, 13.1, 14.1, 14.3, 14.4, 14.7, 14.9.
