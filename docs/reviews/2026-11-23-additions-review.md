# Review of scope additions (REST API, ADDITIONS-1, ADDITIONS-2)

Date: 2026-11-23. Author: Orchestrator. Status: **decided by Ross on 2026-11-23 and applied** in the docs commit `docs: resolve contradictions after scope additions`.

## Ross's decisions

- C4: a key belongs to a user; rights = role ∩ key map — yes.
- C6: stock undone by compensating moves; an issued invoice is never undone, only corrected by a rectifying invoice — yes.
- 3.6: direct Postgres as the acting user — yes, and through the Supabase pooler (Supavisor, transaction mode) from the start (DIRECTRICES 2.7).
- S1 partly: multiple choice stays, link-to-record goes to ROADMAP. S2 yes. S3 **no**: the spreadsheet grid with inline cell editing stays (key demo feature), limited to 8 editable columns. S4 yes. S5 yes. S6 yes.
- All 13 doc fixes and the core sub-tasks 2.1–2.8 — yes, one docs commit.

## 0. State of the code

No application code exists. The Develop run for task 0.1 was paused before it created anything (verified: `git status` clean except `docs/briefs/`). So the additions break no code. They change what the stage 0 and stage 2 briefs must contain.

## 1. Document consistency

Section numbering 1–14 is continuous. Stage numbering 0–10 matches in `CLAUDE.md` and `progress.md`. Cross-references checked and correct: 3.4→10.4, 10.2→1.6, 10.3→2.6, 10.4→3.4, 10.9→1.6/2.6/3.4, 14.6→6.3, SPEC→9.2, testing.md→14.1–14.6.

Contradictions and gaps found:

| # | Where | Problem | Proposed fix |
|---|---|---|---|
| C1 | 1.2, 1.7 | The manifest has `mcpTools` but no REST routes or webhook events. 1.7 says a disabled module drops hooks, slots, menu and MCP tools, but says nothing about REST routes, webhook events or timeline entries. | Add `restRoutes` and `webhookEvents` to the manifest. In 1.7, a disabled module also exposes no REST routes, webhook events or timeline entries. |
| C2 | 1.6 vs 11.1 | 1.6 says a model is defined once, in code. 11.1 says fields can live in DB metadata. | In 1.6, a model's schema is its code definition plus custom fields from metadata. One core resolver returns both, and every surface reads that resolver. |
| C3 | 11.1 vs SPEC A1 | SPEC wants an index per searchable custom field. That is runtime DDL, and 11.1 forbids schema changes. | One GIN index on `custom` per table, created in the module migration. No per-field indexes. |
| C4 | 2.6 vs 10.3 / 10.9 / 12.3 / 2.3 | It is not defined whose identity a key acts under. RLS needs a user. With the service role, RLS is bypassed, which breaks 12.3 and the RLS tests in 14.1. | Every key belongs to a user. Effective rights = the user's role ∩ the key's map. DB access runs as that user, so RLS applies. Rename 2.6 "access keys", type `mcp` / `rest`. |
| C5 | 2.6 vs 10.2 | The permission map is "none / read / read+write", but REST has DELETE. Non-model tools (custom fields, bulk, undo) have no defined permission entries. | The map says whether `write` covers delete, or adds a separate `delete`. It names entries for `custom_fields`, `bulk` and `undo`. |
| C6 | 6.4 / 13.2 / SPEC MCP showcase vs 3.5 and 9.2 | "Undo restores before-values" conflicts with stock (it changes only through moves) and with issued invoices (no editing, no numbering gaps). Undoing "order created" after `sales.order.confirmed` has already reserved stock is undefined. | Undo rules: stock is reversed by compensating moves, never by restoring a value. Undo of anything that issued an invoice is refused (a rectifying invoice is the only way). Undo of a create cancels the record and its side effects through hooks. Custom fields on issued invoices are locked too. |
| C7 | 6.4 vs 13.2 vs 12.1 | Before-values could end up stored twice: in the audit log and in the bulk history. 12.1 forbids a second copy. | One store: an `operations` row plus per-record audit entries carrying `operation_id`. Undo and the timeline both read the audit log. |
| C8 | SPEC A1/A3 tool names | `custom_fields.create`, `bulk.preview`: the Claude API rejects tool names with dots (`^[a-zA-Z0-9_-]{1,64}$`), so Claude clients would fail on them. | Use underscores. Also use one pattern for every write: write tools return a preview with a token, one `apply` tool commits any preview, one `undo` tool. This covers 6.3, 6.4, 13 and A1. |
| C9 | 11.2 / 14.2 vs 5.4 | CSV export is assumed (custom fields, formula injection) but never required anywhere. | Add CSV export to 5.4 as a core list feature. |
| C10 | SPEC A2 bell vs 1.1 | The core bell shows "activities assigned to me", but activities belong to CRM, and the core must not know modules. | Add a `notifications.sources` filter. CRM feeds its activities through it. |
| C11 | 2.1 / 14.8 vs SPEC demo data | The demo admin password goes in the README, and gitleaks may flag it. | 2.1 exception: demo seed credentials are not secrets. gitleaks allowlist for the seed file and the README. |
| C12 | develop.md | Develop is not told to run `npm run security` or to write the 14.1 access tests, so Testing would reject every first round. | Add both to develop.md, steps 4–5. |
| C13 | SPEC webhook example | `invoicing.invoice.paid` is used as an example but is not declared in the Facturación section. | Declare the events each module emits in its SPEC section. |

## 2. Existing code vs new rules

Nothing to redo, because nothing is written. The brief `docs/briefs/00-setup.md` does not conflict with the additions. Task 0.2 (security baseline) was already planned for 14.7, 14.8 and 14.10.

## 3. Core architecture for custom fields

The core does not exist yet, so the requirement can be designed in from the start. Without the items below, every surface would end up handling custom fields separately. Stage 2 must include:

1. **Field type registry**: one place per field type. Each entry has a Zod validator, storage (a column or a `custom` JSONB path), filter operators, list cell, form input, CSV serializer (with formula-injection escaping) and a JSON Schema fragment. Built-in and custom fields both use it.
2. **Schema resolver** `getModelSchema(model, ctx)`: code definition + active custom fields + permissions, cached and invalidated when a field changes. Forms, lists, filters, CSV, REST, OpenAPI and MCP all read only this.
3. **Runtime generation**: OpenAPI, the MCP tool list and REST validation are built per request from the resolver, not at build time, because custom fields change without a deploy.
4. **One record service** (validate → permission → write → audit) for UI, MCP and REST.
5. **Audit by DB trigger**: before/after, actor type, key name and `operation_id` come from transaction settings. Then every write path is audited and the timeline and undo share one source.
6. **DB access**: a direct Postgres connection in server code. Each request runs in a transaction as role `authenticated` with the user's JWT claims. This gives RLS, atomic write+audit and batches in transactions (13.3). supabase-js alone has no transactions. It stays inside the stack (Supabase Postgres) and adds one driver library.

## 4. Stage order

What must be ready earlier so it is not rebuilt later. All of it goes into stage 2:

- audit (trigger + `operation_id`) **before** the timeline;
- model engine + field type registry **before** custom fields;
- the **access-key table** (user-bound, `type` mcp/rest, permission map) and the actor context in the record service, even though the key pages come in stages 7/8;
- the **change-set engine** (preview → token + count → apply → undo). The bulk editor (stage 4), MCP (7) and REST bulk (8) all use it, so it must not be built inside inventory;
- the **event outbox table**: the event bus writes there from day one, and webhooks (stage 8) only deliver from it;
- a Postgres-based **rate limiter** (sign-in in stage 2, keys in 7/8);
- **CSV export** in the generic list.

Stage 2 becomes large. It is split into sub-tasks, each run through Develop ⇄ Testing:
2.1 hooks/events/slots + module registry → 2.2 DB access layer, auth, roles, permissions, rate limiter → 2.3 audit + operations + change-set engine → 2.4 model engine + field type registry + generic list/form/filters/CSV → 2.5 custom fields → 2.6 i18n + settings → 2.7 app shell → 2.8 timeline, notes, mentions, bell.

Also: each module stage ships its own minimal seed for its e2e tests. Stage 9 only turns it into the realistic demo company.

## 5. Agent definitions in this session

The `develop` / `testing` files are **not registered as agent types** in this session. The session was opened in another folder (`D:\projects\claude-code-test`). The Orchestrator starts general-purpose agents and tells them to read `.claude/agents/<role>.md`. They read the file fresh on every start, so the current testing.md (with Security review) is used. But the `tools: Read, Grep, Glob, Bash` limit of testing is only an instruction here, not enforced. The project's CLAUDE.md is also not auto-loaded; the Orchestrator read it by hand.

If the session is restarted in `D:\projects\_claude\claude-woodoo`, the roles become real agent types and CLAUDE.md loads automatically. Caveat: Ross's personal rules live in the memory of the `claude-code-test` project. A session in another folder would not see them unless they are copied over.

## 6. Scope and possible simplifications (Ross decides)

The additions roughly double the work of stages 2 and 4. They add stage 8, plus security tests for every model across four surfaces. Options that keep the meaning:

| # | Simplification | Saves |
|---|---|---|
| S1 | Custom field types at launch: text, long text, number, money, date, yes/no, single choice. Multiple choice and link-to-record go to ROADMAP. | Link-to-record (picker, filters, OpenAPI refs) is the most expensive type. |
| S2 | Search on custom fields: equality through one GIN index, plus `ILIKE` on text. No per-field indexes. | Runtime DDL, and C3 is resolved. |
| S3 | Bulk editor: list view with row selection + a bulk-action dialog with preview, instead of a spreadsheet grid with inline cell editing. Operations: set value, ± amount/percent, round to .99, find/replace. "Copy field to field" moves to ROADMAP. | A spreadsheet grid component is the biggest UI cost. |
| S4 | Timeline: audit entries + notes + @mentions + bell for mentions only. Assigned activities stay in CRM's "my activities". | C10 disappears and the bell is simpler. |
| S5 | Access tests (14.1) are one parametrised suite generated from model definitions, not handwritten per model. | Not a cut. It makes 14.1 cheap and complete. Recommended in any case. |
| S6 | Webhooks: Postgres outbox, delivery in a Node route triggered by pg_cron every minute (local and cloud); retries 1 min / 5 min / 30 min / 2 h / 12 h. No queue service. | No new service, Vercel cron limits do not matter. |

## 7. Other risks

- **Disk**: Docker data is on D: (8.7 GB free), C: has 6.5 GB. The Supabase images need about 2–3 GB, node_modules about 0.7 GB, Chromium about 0.4 GB on C:. Docker shows about 6 GB of reclaimable images and 6 GB of build cache from other projects. Ross decides whether to free them; the Orchestrator will not touch them.
- **14.3 httpOnly cookies**: the default Supabase SSR cookies are readable by JS. httpOnly means all auth calls stay on the server, with no Supabase client in the browser. This is fine for us, but it must be decided in 2.2.
- **Logout (14.3)**: a Supabase access JWT stays valid until it expires. Needs a short JWT lifetime and a test that the old token stops working after logout.
- **CSP (14.7)**: nonce-based CSP in Next.js makes pages dynamic. Acceptable for an ERP.
- **MCP on Vercel**: Streamable HTTP must be stateless. Preview tokens are stored in the DB, not in memory.
- **`npm audit --audit-level=high`** can block on transitive advisories that have no fix. The rule already allows "documented with reason"; we keep a `docs/security-exceptions.md`.
- **Time**: every Testing round runs the full e2e on two viewports. Bigger tasks make hitting the 5-failed-rounds stop rule more likely. Mitigation: smaller sub-tasks (section 4).
