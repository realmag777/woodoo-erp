# Process audit — 2026-11-26

Independent read-only review of the Orchestrator's decisions (stages 0–4b), requested by Ross after the bulk-editor leave-guard chain. Full findings were reported in the session; this file records the conclusions and the rules adopted.

## Numbers

18 tasks, 47 Develop ⇄ Testing rounds, 29 of them FAIL. About 10 FAIL rounds were real security / data-integrity defects; about 7 were host load, flakes or test infrastructure; the rest were edge cases, cosmetics, "close the whole class" and items the Orchestrator added mid-round.

## Over-engineered (most costly first)

1. 4b leave guard (document-level link interception, guarded navigation in shared components, capture popstate before hydration, own history index, hidden-route handling) → replaced by Ross's scheme: `beforeunload`, one sentinel history entry against Back, nav links disabled with a progress cursor and tooltip while edits are pending; Apply / Discard is the way out.
2. Unwritten test-stability gates: full e2e twice per round, Linux every round, stress runs, root-causing every flake, mobile running every spec, self-healing shared-state machinery.
3. 0.2 secret-scanner "catch one more form" (5 rounds).
4. Orchestrator items added to FAIL rounds (≥ 3 extra rounds).
5. Stale-write check pulled forward from 3b into 4a (works — keep, do not extend).
6. Rare UX/a11y engineering: pre-hydration Ctrl+K script, bidi stripping, 360 px label wrap as FAIL.
7. Sign-in timing equalisation (keep, no further work); 8. custom import lint rule; 9. universal undo (approved design, but limit undo in stages 5–6 to what SPEC requires).

## Right (keep the bar)

Permission bypasses and leaks (2.2a, 2.3, 2.5, 2.8 IDOR, 3a undo soft-delete, open redirect, deny-by-default proxy), stuck operations, reset-token bug, last-admin lockout, module "folder + one line", the generated access suite, and the carry-overs: `visibleTo` not writable via MCP/REST, gap-free invoice numbering, issued-invoice lock, webhook SSRF.

## Rules adopted

Written into `.claude/agents/testing.md` ("What is blocking", "How much to run"), `.claude/agents/develop.md` ("Keep it simple") and `CLAUDE.md` ("Process rules"):

- R1 blocking = reproducible red check; exploitable vulnerability by a real actor via a real path; data loss in a normal scenario; unmet acceptance criterion; flow broken for an ordinary user at 1280/360. Everything else is a Note.
- R2 the Orchestrator forwards only Testing's FAIL list; no own items in FAIL rounds.
- R3 from round 2, new findings are Notes unless regression or (b)/(c).
- R4 at most 2 carry-overs outside SPEC per brief.
- R5 one full e2e + one Linux run in the final round; a flake is re-run once; environment failures are not FAIL; no stress runs.
- R6 simple product answer first when a fix grows past ~100 lines / ~5 shared files.
- R7 disabled controls are fine with an always-reachable way out.
- R8 stubs allowed for non-SPEC, non-demo or defense-only items.
- R9 mobile/tablet e2e = layout + smoke; full flows on desktop.
- R10 after a crashed run, `db:reset`; freeze (do not extend) the existing self-healing test machinery.
