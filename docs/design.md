# WooDoo — Design system

Status: decided in stage 1 (2026-11-23). Stage 2 installs the libraries and turns the tokens below into `app/globals.css` and `core/ui/`. Every UI task is checked against this file (DIRECTRICES 5.1). When something here and a library default disagree, this file wins; when this file is silent, follow the library default.

Versions below are the latest published on 2026-11-23; stage 2 pins exact versions in `package.json`.

## 1. Decisions at a glance

| Area | Decision | Licence | Why, in one line |
|---|---|---|---|
| Component library | **shadcn/ui** (CLI v4, style **Nova**) on **Base UI** (`@base-ui/react` 1.9) primitives | MIT + MIT | Copy-in Tailwind v4 components we own, on the primitive library shadcn now defaults to, with an explicit CSP switch (`CSPProvider`). |
| Data grid | **TanStack Table v9** (`@tanstack/react-table` 9.3) + **TanStack Virtual** (`@tanstack/react-virtual` 3.14) + own cells | MIT + MIT | Headless DOM grid: cells and editors come from our field type registry (DIRECTRICES 1.6), our tokens style it, nothing injects CSS. |
| Toasts | Base UI **Toast** (shadcn `toast`, not Sonner) | MIT | Sonner injects its stylesheet at runtime without a nonce. |
| Command palette | Base UI **Dialog + Autocomplete** (no cmdk) | MIT | One primitive library; cmdk's dialog pulls in Radix scroll-lock style injection. |
| Mobile drawers / sheets | Base UI **Drawer** | MIT | Native to the chosen library (shadcn replaced vaul with it). |
| Date picker | shadcn **Calendar** (react-day-picker 10) in a Base UI Popover, date-fns locales `es`, `enGB` | MIT | Locale-aware, Monday-first weeks, no runtime styles. |
| Kanban drag and drop | `@dnd-kit/core` 6.3 with keyboard sensor + "Move to stage" menu | MIT | Keyboard and touch drag; the menu is the accessible fallback. |
| Forms | No form library. Server actions + `useActionState` + Zod; Base UI `Form`/`Field` show errors | — | Same Zod schema on server and client, fewer dependencies. |
| UI font | **Inter** variable (`@fontsource-variable/inter` 5.3, files vendored into `app/fonts/`, loaded with `next/font/local`) | SIL OFL 1.1 | Legible at 13 px in dense tables, real tabular figures, full Spanish coverage. |
| Mono font | System stack, no download | — | Only used for keys, ids and code. |
| Icons | **Lucide** (`lucide-react` 1.78) | ISC | Tree-shakable SVG components, consistent 24-grid stroke icons, shadcn default. |
| Theme switch | Cookie + `data-theme` on `<html>` rendered by the server; no `next-themes` | — | No inline script, no nonce plumbing, no flash. |

All licences allow commercial use without fees. Font licence text (`OFL.txt`) is committed next to the font files.

## 2. Component library

### 2.1 Comparison

| Criterion | shadcn/ui + Base UI | shadcn/ui + Radix | React Aria Components (Adobe) | Mantine 9 |
|---|---|---|---|---|
| Tailwind v4 | Native (components are Tailwind classes) | Native | Unstyled; we write all Tailwind classes (shadcn `--base aria` exists since 07/2026) | Own CSS modules + PostCSS preset; Tailwind only alongside |
| React 19 / Next 16 App Router | Yes; primitives are client components, wrappers usable from server components | Yes | Yes | Yes (React ≥ 19.2), but `MantineProvider` must wrap the tree as a client component |
| Server components | Layout, lists and pages stay RSC; only interactive leaves are client | Same | Same | Most of the tree becomes client because of the provider and hooks |
| Accessibility (5.3) | WAI-ARIA patterns, focus management, typeahead | Same, mature | Best in class (Adobe), built-in i18n for date/number fields | Good |
| Light/dark (5.2) | Our CSS variables | Our CSS variables | Our CSS variables | Mantine colour scheme manager (inline script or `<style>` for variables) |
| Runtime `<style>` / scripts (14.7) | `<style>` in ScrollArea and Select (when aligned to trigger); switchable off with `CSPProvider disableStyleElements` or nonce | Dialog/Sheet scroll lock (`react-remove-scroll`) injects `<style>`; nonce comes from a client global (`get-nonce`) | None | `<style>` for CSS variables; needs `getStyleNonce` |
| Bundle | Per component, tree-shaken | Per package | Larger per component (rich behaviours) | Large core package |
| Licence | MIT | MIT | Apache-2.0 | MIT |
| Maintenance | Active (1.9.0, 2026-10-09); shadcn default since 07/2026 | Supported, slower | Active | Active |

**Decision: shadcn/ui on Base UI.** Reasons: Tailwind v4-native components we own as source; the default shadcn base, so every new shadcn component and block ships for it; a documented CSP switch; Drawer, Toast, Autocomplete, Combobox, NumberField, Menu, AlertDialog all from one primitive library. React Aria is the runner-up (stronger a11y, no style injection) but costs more hand-styling and a larger bundle; Mantine fights Tailwind and pushes the tree to the client.

### 2.2 Setup rules (stage 2)

- `components.json`: base `base` (Base UI), style `nova`, CSS variables on, aliases `ui → @/core/ui`, `components → @/core/components`, `utils → @/core/lib/utils`, icon library `lucide`. Generated components live in `core/ui/` because modules may only use core (DIRECTRICES 1.1, 1.3).
- Generated components are edited to use the tokens in section 6 only. No hex/OKLCH literals in components, no Tailwind palette colours (`bg-blue-500` etc.). Lint rule (stage 2): forbid `(bg|text|border|ring|fill|stroke)-(red|blue|…)-\d` in `core/` and `modules/`.
- Root layout wraps the app in `<CSPProvider disableStyleElements>` (see 4.2).
- Stage 2 measures the gzip size each chosen library adds (from the `next build` output) and records the numbers in this file, replacing the estimates in 3.1. Any later UI dependency records its measured size in the same task.
- Modules never import `@base-ui/react` directly; they use `@/core/ui/*`. New primitives go into `core/ui` first.

### 2.3 Component inventory

| Need | Component (`core/ui`) | Primitive |
|---|---|---|
| Buttons, icon buttons | `button` (variants: default, secondary, outline, ghost, destructive, link; sizes sm 32 px, default 36 px, lg 40 px, icon 36 px) | Base UI Button |
| Text inputs, textarea | `input`, `textarea`, `field` (label, description, error) | Base UI Field / Input |
| Money / number | `number-field` (locale formatting, steppers hidden in grid) | Base UI NumberField |
| Select (≤ 10 fixed options, e.g. tax rate) | `select` | Base UI Select |
| Searchable select (category, contact, user) | `combobox` | Base UI Combobox |
| Multi choice | `combobox` (multiple, chips) | Base UI Combobox |
| Yes/no | `switch` (forms), `checkbox` (tables, grid) | Base UI Switch / Checkbox |
| Date | `date-picker` (input + calendar popover) | Popover + react-day-picker |
| Menus | `dropdown-menu`, `context-menu` | Base UI Menu / ContextMenu |
| Dialogs | `dialog`, `alert-dialog` | Base UI Dialog / AlertDialog |
| Side and bottom sheets | `drawer` | Base UI Drawer |
| Tabs | `tabs` | Base UI Tabs |
| Tooltips | `tooltip` (delay 500 ms, never the only place for information) | Base UI Tooltip |
| Popover | `popover` | Base UI Popover |
| Toasts | `toast` | Base UI Toast |
| Command palette | `command` (core-owned, Dialog + Autocomplete) | Base UI |
| Status | `status-badge` (section 6.4) | — |
| Skeleton | `skeleton` | — |
| Table (lists) | server-rendered `<table>` in `core/views/list` with the field type registry's cells (decided in 2.4: read-only lists need no client table library; TanStack Table arrives with the grid in stage 4 and reuses the same cells) | — |
| Grid (bulk editor) | `data-grid` (section 3) | — |

### 2.4 Measured sizes (stage 2.2b)

Measured on 2026-11-24 from the production build (`next build`, Turbopack) with `next analyze`: the client-side bytes each package contributes to `/login` (the page with the most UI so far), minified, and gzip summed per module (a slight over-estimate against whole-file gzip). Whole build: 18 client JS chunks, 271.7 kB gzip in total (React and Next.js runtime included), CSS 9.5 kB gzip; fonts 47.1 kB (latin, preloaded) + 83.1 kB (latin-ext, on demand).

| Package (version) | Used for | Client, minified | Client, gzip |
|---|---|---|---|
| `@base-ui/react` 1.9.0 (+ `@base-ui/utils`, `@floating-ui/utils`) | Button, Input, Field, Form, Toast, CSPProvider | 51.7 kB | 28.0 kB |
| `cn` 0.5.2 (`cn/config`, for the `text-cell` size) | class merging in every component | 158.3 kB | 26.9 kB |
| `zod` 4.6.7 (`zod/mini` only, see `core/lib/zod.ts`) | shared auth schemas, client validation | 49.7 kB | 16.8 kB |
| `next-intl` 4.16.1 (+ `use-intl`, `intl-messageformat`, `@formatjs/*`) | client translations | 41.3 kB | 14.2 kB |
| `lucide-react` 1.79.0 | icons of the sign-in pages | 5.6 kB | 3.6 kB |
| `class-variance-authority` 0.7.1 (+ `clsx`) | component variants | 1.1 kB | 0.6 kB |
| `tw-animate-css` 1.4.0 | animation utilities, build-time CSS | — | in the CSS total |
| `@supabase/ssr` 0.12.7, `@supabase/supabase-js` 2.119.2 | server only | 0 | 0 (checked by `e2e/client-bundle.spec.ts`) |

Stage 2.4 (model engine, generic list and form) added no package: Select, Switch, Checkbox, Dialog, Popover and Drawer are Base UI parts already counted above; the list table is server-rendered. Stage 2.5 (the custom fields page in Settings) added none either: it is built from the same parts.

Stage 2.7a (app shell, command palette) added no package either: the shell uses the Base UI parts Menu, Tooltip, Autocomplete (the palette, with Dialog — no cmdk), Drawer and Popover of `@base-ui/react` 1.9.0, already a dependency. Measured on 2026-11-25 against the production build (each JS response gzipped on its own, so slightly more than a whole-bundle gzip): `/login` loads 17 chunks, 241.7 kB gzip; the dashboard inside the shell loads 19 chunks, 291.1 kB gzip — the shell's Base UI parts and its own components add about 49 kB gzip to every signed-in page. No full `zod` reaches the client (the palette's command checks run on the server).

Stage 2.7b (date picker, audit page) adds **react-day-picker 10.0.2** (MIT) with its dependencies **date-fns 4.4.0** and **@date-fns/tz 1.5.0** (MIT; both were already installed as dependencies of `@base-ui/react`), only the `es` and `en-GB` locales imported. Measured on 2026-11-25 from the production build: Turbopack puts the calendar, date-fns and our picker glue (`core/ui/calendar.tsx`, `core/ui/date-picker.tsx`, the label hook) into one client chunk of **81.5 kB minified, 24.1 kB gzip** (`gzip -9` of the file), loaded by every page with a form or a list filter. The library's stylesheet is not imported; the calendar is styled with Tailwind classes in `core/ui/calendar.tsx`. The audit page, the density toggle and the error summary add no package.

Stage 4b (the bulk editor) adds **@tanstack/react-table 9.3.1** (with **@tanstack/table-core 9.3.1** and **@tanstack/react-store 0.11.4**) and **@tanstack/react-virtual 3.14.26** (with **@tanstack/virtual-core 3.19.11**), MIT, pinned exact. Measured on 2026-11-26 from the production build (`gzip -9` of the file): the bulk editor page's own client chunk — TanStack Table and Virtual, the grid (`core/ui/data-grid/`) and the bulk editor's toolbar, dialogs and history list — is **93.0 kB minified, 27.8 kB gzip**, loaded only by the bulk editor pages. Generic list pages stay server-rendered and do not load it.

Zod's chainable API would add about 90 kB gzip to every page with a form, hence Zod Mini for anything a client component imports (server-only code may use `zod`). `cn/config` is the largest UI helper; if bundles grow, its build-time tables (`cn build`) or `tailwind-merge` are the alternatives.

## 3. Data grid

### 3.1 Comparison

| Criterion | TanStack Table v9 + Virtual (headless) | Glide Data Grid 6.0.3 | AG Grid Community 36 |
|---|---|---|---|
| Rendering | DOM, our markup | Canvas | DOM |
| Inline editing | We build editors (from the field type registry) | Built-in overlay editors | Built-in editors |
| Keyboard navigation | We build it (roving tabindex, ~300 lines) | Built-in, spreadsheet-like | Built-in |
| Virtualised rows | TanStack Virtual | Built-in | Built-in |
| Accessibility | Full control: `role="grid"`, `aria-rowindex`, real focusable cells | Canvas: screen readers and browser find depend on the library's hidden layer | Good ARIA grid |
| Styling with our tokens / Tailwind | Native | JS theme object; canvas does not use CSS variables directly | Theme params; separate theming system |
| CSP (14.7) | Nothing injected; virtualisation uses `style` attributes (allowed) | Static CSS file, canvas | Theming API injects `<style>`; needs `styleNonce` passed to the client |
| React 19 | Yes (`react >= 18`) | Peer range stops at React 18 (last release 2024) | Yes |
| Range selection, clipboard, fill handle | Ours if needed | Built-in | Enterprise only (paid) |
| Bundle (gzip, estimate — measured when the grid is installed, stage 4; other UI libraries in 2.4) | Small: core + only the features we enable, plus a few kB for Virtual | Medium (+ peer deps lodash, marked, react-responsive-carousel) | Large: several hundred kB for the community bundle |
| Licence | MIT | MIT | MIT (Community); Enterprise is commercial |

**Decision: TanStack Table v9 + TanStack Virtual, own cells.** The editor is a core component reused by every model (SPEC bulk editor): column definitions are built from the effective schema (DIRECTRICES 1.6), and each cell's display and editor come from the field type registry, so a custom field appears in the grid with no extra code. Glide is rejected for its React 18 peer range, canvas accessibility and separate theming; AG Grid for bundle size, its own styling system and the nonce it needs on the client. Also considered: `react-data-grid` 7 (MIT, DOM, built-in editing) — still beta in 11/2026.

Note for v9: the hook is `useTable` and features are opt-in through the `features` option; enable only row selection, sorting, column sizing and column pinning.

### 3.2 Grid structure

- Container: `role="grid"`, `aria-rowcount` = total rows of the current filter (not loaded rows), `aria-colcount`, `aria-multiselectable="true"`, accessible name from the page title.
- Header row sticky (`top: 0`), height 36 px, `text-xs` 500 `--muted-foreground`, sentence case, single line with ellipsis; full label in `title` and `aria-label`. Editable columns show a 12 px `Pencil` icon after the label; read-only columns do not.
- Pinned left columns: selection checkbox (40 px) and the record identity (SKU 120 px + name 240 px on desktop; name only, 140 px, on < 768 px). Pinned columns get a 1 px `--border` right edge and a shadow when scrolled.
- Row height: compact 32 px (default in the grid), comfortable 40 px. Fixed height, so virtualisation is exact. Overscan 10 rows.
- Columns are not virtualised (≤ 8 editable + ≤ 4 read-only).
- Cell padding 8 px horizontal; numbers, money and percentages right-aligned with `tabular-nums`; text left-aligned, one line, ellipsis, full value in the focus tooltip.
- Grid lines: 1 px `--border` between rows and columns; zebra striping off.
- Loading: rows arrive in pages of 200 (the data service's page limit; stage 4b) through a server action as the user scrolls; unloaded rows render as skeleton rows of the same height. The total count is known from the first page.
- Selection: by hand (checkbox, Shift+click range, Space) or "Select all N matching the filter". Selecting by filter freezes the ids on the server (a selection id + count), never in the client.

### 3.3 Editable columns (products, SPEC)

Maximum 8 editable columns, enforced by the grid component (a 9th editable column definition throws in development and fails a unit test).

| Column | Field type | Editor | Display |
|---|---|---|---|
| Sale price | money | NumberField, 2 decimals, locale separators | `Intl.NumberFormat(locale, {style: "currency", currency})` |
| Cost | money | same | same |
| Tax rate | single choice (from Settings: 21, 10, 4, 0 %) | Select | `21 %` (locale percent) |
| Category | single choice (record list) | Combobox | category name |
| Minimum stock | number | NumberField, product unit precision | locale number |
| Active | yes/no | Checkbox, toggled with Space or Enter | checkbox |
| Custom field 1, 2 (user picks) | any custom type | registry editor for the type | registry cell |

Read-only columns shown for context: SKU, name, current stock (stock changes only through stock moves, DIRECTRICES 3.5).

### 3.4 Keyboard map (grid)

Navigation mode (a cell has focus, roving tabindex — only one cell is in the tab order):

| Keys | Action |
|---|---|
| Arrow keys | Move one cell |
| Tab / Shift+Tab | Next / previous editable cell in the row, then wraps to the next row |
| Home / End | First / last cell in the row |
| Ctrl+Home / Ctrl+End | First / last cell of the grid |
| Page Up / Page Down | Move one viewport |
| Enter or F2 | Edit the cell |
| Any printable character | Start editing, replacing the value with that character |
| Space | Toggle yes/no cell; on the selection column, toggle row selection |
| Shift+Space | Toggle selection of the current row |
| Delete / Backspace | Clear the cell (only if the field is not required) — creates a pending change |
| Ctrl+Z | Revert the last pending change (client side only, nothing was written) |
| Ctrl+C / Ctrl+V | Copy / paste a single cell value (pasted text is parsed by the field type, invalid → cell error) |
| Ctrl+Enter | Open the preview of all pending changes |
| Escape | Leave the grid focus trap to the toolbar |

Edit mode:

| Keys | Action |
|---|---|
| Enter | Commit to pending and move down one row |
| Tab / Shift+Tab | Commit and move right / left |
| Escape | Cancel the edit, keep the previous value |
| Alt+ArrowDown | Open the Select/Combobox list |

Focus: the active cell has a 2 px inset `--ring` outline (`outline-offset: -2px`). Edit mode adds a `--card` background and the editor fills the cell. A live region (`aria-live="polite"`) announces "Pending change: {field} {before} → {after}" from i18n.

### 3.5 Pending changes

- Store: client map `rowId → field → {before, after}`. `before` is the value loaded from the server; it is only for display — the server recomputes before-values at preview time.
- Changed cell: background `--grid-pending`, 2 px left bar in `--warning`, and a 6 px dot in the top-right corner (so the state is not colour-only). Focus tooltip: "Before: {value}". `aria-description` says the same.
- Editing a cell back to its original value removes the pending change.
- Invalid value (parsed by the field type's Zod schema on the client, again on the server): background `--danger-soft`, 1 px inset `--danger` border, `aria-invalid="true"`, message in the tooltip and in the pending bar. Invalid cells block "Review and apply".
- Pending bar (sticky at the bottom of the grid, height 52 px, `--card`, top border, `shadow-md`): "{changes} changes in {records} records" · "Discard" (ghost, asks for confirmation if > 0) · "Review and apply" (primary, shortcut hint `Ctrl+Enter`), plus help text "Unsaved: reloading the page discards these changes". Hidden when there are no pending changes.
- While changes are pending, the page holds a pending lock. The app's navigation (sidebar and drawer links, breadcrumbs, back links, the editor's "History" link), the editor's address-changing controls (search, filters, page size, columns) and the palette's navigation commands are disabled: `--muted-foreground` text, `cursor: progress`, `aria-disabled="true"`, out of the tab order, and the title "Aplica o descarta los cambios antes de salir" / "Apply or discard your changes before leaving"; a click does nothing. The way out is "Review and apply" or "Discard" in the pending bar, always reachable. Every cue goes the moment the changes are applied or discarded.
- The browser's Back: when the first change is made, one sentinel history entry for the same address is pushed; Back only pops it, the sentinel is put back and the confirm opens ("Tienes cambios sin aplicar. Aplica o descarta antes de salir": "Seguir editando" / "Descartar y salir"; while an apply runs "Descartar" is unavailable). Applying or discarding removes the sentinel quietly, leaving no extra entry. Signing out asks the same. A reload, a typed address or closing the tab shows the browser's `beforeunload` prompt.
- Pending changes are not persisted; reload loses them (stated in the pending bar help text while changes exist).

### 3.6 Bulk operation toolbar

Above the grid: filter bar (same filter components as list pages) · selection summary "{n} selected of {total}" · **Bulk action** menu: Set value, Increase/decrease by amount, Increase/decrease by percent, Round prices (e.g. to .99), Copy one field to another, Find and replace (text) · Columns (choose the 2 custom fields) · Density · History.

A bulk action opens a dialog with the operation form (field, operation, value), then goes to the same preview dialog as pending cell edits (3.7). Bulk actions apply to the selection; pending cell edits and a bulk action cannot be previewed together — the dialog asks to review or discard pending edits first.

### 3.7 Preview dialog (before → after, exact count)

Server-generated (DIRECTRICES 13.1): the client sends the pending changes or the operation + selection id; the server returns the preview with current before-values, the exact record count and a confirmation token with an expiry.

```
┌─ Review changes ───────────────────────────────────────────────────── ✕ ┐
│ 37 records · 52 changes                     Expires in 10 min           │
│ ⚠ 2 of these 37 changed since you loaded them — "before" is current.    │
│ ✕ 1 record skipped, not counted: TAZ-020 (price below 0).               │
├─────────────────────────────────────────────────────────────────────────┤
│ Record               Field         Before         →  After       Delta  │
│ CAM-001 Camiseta…    Sale price    12,00 €        →  12,99 €    +0,99 € │
│ CAM-001 Camiseta…    Tax rate      10 %           →  21 %               │
│ TAZ-014 Taza…        Active        No             →  Yes                │
│ …  (virtualised, all records, not a sample)                             │
├─────────────────────────────────────────────────────────────────────────┤
│ Type 37 to confirm  [____]          [Cancel]  [Apply to 37 records]     │
└─────────────────────────────────────────────────────────────────────────┘
```

- Size: desktop `max-width: 960px`, `max-height: 85vh`; < 768 px it is a full-height Drawer from the bottom and the table becomes a list of records, each with its field changes stacked.
- Before in `--muted-foreground`; after in `--foreground` 500 weight; numeric delta column for money/number fields (`+0,99 €`, `+8,25 %`), `tabular-nums`.
- Records changed by someone else since loading are **included** in the apply count with their current before-values; they are flagged in a `--warning-soft` callout (count and names) and their rows carry a `TriangleAlert` marker.
- Invalid or skipped records are **excluded** from the apply count; their number and names are shown separately in a `--danger-soft` callout with the reason per record.
- Count confirmation: the count is always shown in the apply button label ("Apply to 37 records"). When the count is **greater than 50**, the user must also type the number; the button stays disabled until the typed number equals the count. The typed count and the token go to the server, which rejects any mismatch (same rule as MCP `apply`).
- Expired token: the button turns into "Refresh preview".
- Apply runs in batches of 200 (DIRECTRICES 13.3) in one server call: the dialog shows "Applying in batches of 200…" while it runs (stage 4b: no per-batch progress, the engine applies every batch before answering); on partial failure it shows the partial result report (applied / failed with reasons, not attempted) and an "Undo what was applied" action.
- After success: dialog closes, pending changes clear, the grid reloads the affected rows, toast "Changes applied to 37 records" with actions "Undo" (opens the undo preview, 13.3) and "View history".

## 4. Content Security Policy compatibility (DIRECTRICES 14.7)

Our policy (`core/security/headers.ts`): scripts only with the per-request nonce (`'strict-dynamic'`); in production `<style>` elements only with the nonce; `style="…"` attributes allowed (`style-src-attr 'unsafe-inline'`); fonts and images from `'self'` (+ `data:`/`blob:` images); `connect-src 'self'`.

### 4.1 Library audit

| Library | Runtime `<style>` / `<script>` / eval | Status |
|---|---|---|
| Tailwind CSS 4.3 | None (build-time CSS file) | OK |
| `next/font/local` | None (build-time `@font-face` in the CSS bundle, preload `<link>`) | OK — fonts served from `/_next/static/media`, covered by `font-src 'self'` |
| Base UI 1.9 | `<style>` in `ScrollArea.Viewport` and in `Select` popups when `alignItemWithTrigger` is on (the default) to hide native scrollbars; opt-in inline scripts (`renderBeforeHydration` on e.g. `Tabs.Indicator`, `Slider.Thumb`) | OK with `CSPProvider disableStyleElements` + `.base-ui-disable-scrollbar` in globals.css (4.2); `renderBeforeHydration` is not used |
| Floating UI (via Base UI) | `style` attributes for positioning | OK (`style-src-attr`) |
| TanStack Table 9.3.1 (+ table-core 9.3.1, react-store 0.11.4, store 0.11.3) / TanStack Virtual 3.14.26 (+ virtual-core 3.19.11) | None: no `<style>`, `<script>`, `eval` or `new Function` in their builds (checked in 4b); only the `style` attributes we render (row height, transform, column template) | OK — prod CSP test scrolls, edits and previews in the grid (`e2e/bulk-editor-csp.spec.ts`, 4b) |
| lucide-react | Inline `<svg>` elements | OK |
| next-intl 4.16 (+ use-intl, intl-messageformat) | None: messages reach client components as props of `NextIntlClientProvider`; ICU messages are parsed, not evaluated | OK (2.2b, prod CSP test) |
| cn 0.5, class-variance-authority 0.7 | String helpers, no DOM access | OK |
| tw-animate-css 1.4 | Static CSS imported at build time | OK |
| zod 4 (in the browser) | Probes `new Function` on first object parse (JIT); the blocked probe is reported as a CSP violation | OK with `jitless` in the browser (`core/lib/zod.ts`); found by the prod CSP test in 2.2b |
| @supabase/ssr, supabase-js | Server only; never in a client bundle | OK (`e2e/client-bundle.spec.ts`) |
| pdf-lib 1.17.1 (+ @pdf-lib/standard-fonts, @pdf-lib/upng, pako, tslib) | Server only: renders business PDFs in the documents route (`core/pdf`, stage 5b); never in a client bundle, no DOM access. The PDF is served as an attachment with the sandboxed file policy (`default-src 'none'; sandbox`), not the page CSP. About 1 MB unpacked, server bundle only | OK (`e2e/sales.spec.ts` downloads one) |
| react-day-picker 10 (+ date-fns 4, @date-fns/tz) | None (MIT, peer `react >= 16.8`; no runtime style, script, `eval` or `new Function` — checked in 2.7b); `style` attributes only (a visually hidden live region; month animation, which we do not enable, sets `element.style`). We style it with Tailwind and never import its CSS | OK — prod CSP test with the calendar open (`e2e/audit-csp.spec.ts`, 2.7b) |
| @dnd-kit/core 6.3 (+ accessibility 3.1, utilities 3.2) | `style` attributes on drag; hidden live region and instructions as React elements with `style` attributes; no `<style>`, `<script>`, `eval` or `new Function` in its builds (checked in 3b) | OK — prod CSP test drags a card on the pipeline (`e2e/crm-csp.spec.ts`, 3b) |
| @modelcontextprotocol/sdk 1.32.2 (+ ajv, zod-to-json-schema, hono/express and other server deps) | Server only: the MCP gateway at `/api/mcp` (`core/mcp`, stage 7a); never in a client bundle, no DOM access. The route answers JSON (no page, no CSP surface) | OK |
| Sonner | Toaster injects its stylesheet at runtime without a nonce (sonner issue #394; the fix only ships a static CSS copy) | **Rejected** → Base UI Toast |
| cmdk `Command.Dialog` / Radix Dialog | `react-remove-scroll` injects `<style>` with a nonce read from a client global | **Not used** → Base UI Dialog + Autocomplete |
| vaul | Runtime style injection, superseded | **Not used** → Base UI Drawer |
| next-themes | Inline `<script>` before hydration (needs the nonce on the client) | **Not used** → server-rendered `data-theme` (6.6) |
| AG Grid (theming API) | `<style>` with `styleNonce`; string expressions need `'unsafe-eval'` | **Not used** |
| Mantine | `<style>` for CSS variables (`getStyleNonce`) | **Not used** |

### 4.2 Rules

- Root layout: `<CSPProvider disableStyleElements>` around the app. Base UI still puts the class `base-ui-disable-scrollbar` on the affected elements, so `app/globals.css` defines it: `.base-ui-disable-scrollbar { scrollbar-width: none; } .base-ui-disable-scrollbar::-webkit-scrollbar { display: none; }`.
- Do not use `renderBeforeHydration` (e.g. on `Tabs.Indicator`, `Slider.Thumb`): it renders an inline script.
- Do not run `shadcn add command` (it installs cmdk). The command palette is written by hand in `core/ui/command` on Base UI Dialog + Autocomplete. Likewise do not add `sonner` or `drawer` variants that pull vaul.
- The nonce is never passed as a prop to client components. If a future library needs a nonce on the client, the brief must say why and Testing must approve it.
- Any new UI dependency is checked for runtime `<style>`/`<script>`/`eval`/`new Function` before it is added; the result goes into the table above in the same task.
- **Test gap to close in stage 2:** e2e runs against `next dev`, where `style-src` allows `'unsafe-inline'`, so a library injecting `<style>` would not be caught. Stage 2 adds a Playwright project that runs the CSP-violation spec (`e2e/security-headers.spec.ts` pattern) against a production build (`next build && next start` on 127.0.0.1) and opens the shell, a list, a record page, a dialog, a drawer, a select, a toast and the bulk grid.

## 5. Visual direction

**Personality.** A calm, precise ledger: neutral surfaces, one confident indigo accent, colour reserved for state (status, pending, error). Dense where people work (tables, grid), roomy where they read (record header, dialogs). Nothing decorative moves.

**Brand.** Name "WooDoo" as a wordmark in Inter 600 with a simple geometric mark (own SVG, `--primary`). No third-party product names, logos or colours as WooDoo branding.

## 6. Colour

### 6.1 Tokens

Format: OKLCH (CSS value) with the sRGB hex it renders to. All values are inside the sRGB gamut (checked strictly: no RGB channel below 0 or above 1 before rounding). Token names follow shadcn so generated components work unchanged; extra tokens are ours.

| Token | Light | Dark |
|---|---|---|
| `--background` | `oklch(0.985 0.002 265)` #f9fafb | `oklch(0.17 0.012 265)` #0d0f15 |
| `--foreground` | `oklch(0.21 0.02 265)` #141822 | `oklch(0.95 0.005 265)` #edeef2 |
| `--card` | `oklch(1 0 0)` #ffffff | `oklch(0.205 0.014 265)` #14171e |
| `--card-foreground` | = `--foreground` | = `--foreground` |
| `--popover` | `oklch(1 0 0)` #ffffff | `oklch(0.23 0.015 265)` #191d24 |
| `--popover-foreground` | = `--foreground` | = `--foreground` |
| `--sidebar` | `oklch(0.975 0.004 265)` #f5f7fa | `oklch(0.19 0.013 265)` #11141a |
| `--muted` / `--secondary` | `oklch(0.965 0.005 265)` #f2f3f7 | `oklch(0.25 0.015 265)` #1e2229 |
| `--muted-foreground` | `oklch(0.5 0.02 265)` #5e636f | `oklch(0.72 0.015 265)` #a0a5ae |
| `--secondary-foreground` | = `--foreground` | = `--foreground` |
| `--border` | `oklch(0.91 0.008 265)` #dfe1e7 | `oklch(0.3 0.015 265)` #2a2e36 |
| `--input` (field borders) | `oklch(0.64 0.015 265)` #888c96 | `oklch(0.52 0.02 265)` #636975 |
| `--primary` | `oklch(0.5 0.19 277)` #4e4ecc | `oklch(0.7 0.15 277)` #8893fa |
| `--primary-foreground` | `oklch(0.99 0.003 277)` #fbfcfe | `oklch(0.18 0.04 277)` #0d0f23 |
| `--accent` (hover, active nav) | `oklch(0.955 0.02 277)` #eceffe | `oklch(0.27 0.04 277)` #21253a |
| `--accent-foreground` | `oklch(0.38 0.15 277)` #33328f | `oklch(0.88 0.05 277)` #cfd5f9 |
| `--ring` (focus) | `oklch(0.55 0.19 277)` #5a5edd | `oklch(0.7 0.15 277)` #8893fa |
| `--destructive` | `oklch(0.54 0.21 27)` #cd171e | `oklch(0.68 0.19 25)` #f75d59 |
| `--destructive-foreground` | `oklch(0.99 0.003 27)` #fefbfb | `oklch(0.18 0.04 25)` #200a08 |

### 6.2 Semantic colours

Text/icon colour and a soft background for callouts, badges and cell states.

| Token | Light | Dark |
|---|---|---|
| `--success` | `oklch(0.52 0.13 152)` #137d41 | `oklch(0.76 0.15 155)` #52cd86 |
| `--success-soft` | `oklch(0.95 0.04 152)` #dcf7e2 | `oklch(0.28 0.05 155)` #12301e |
| `--warning` | `oklch(0.52 0.11 65)` #935a11 | `oklch(0.82 0.14 80)` #f3b94c |
| `--warning-soft` | `oklch(0.96 0.04 85)` #fef0d4 | `oklch(0.29 0.05 75)` #3a270b |
| `--danger` | `oklch(0.54 0.21 27)` #cd171e | `oklch(0.72 0.17 25)` #fd736d |
| `--danger-soft` | `oklch(0.95 0.02 27)` #fceae7 | `oklch(0.28 0.06 25)` #421c19 |
| `--info` | `oklch(0.51 0.115 245)` #1c6ba3 | `oklch(0.75 0.12 240)` #5fb8f2 |
| `--info-soft` | `oklch(0.95 0.02 245)` #e4f0fb | `oklch(0.28 0.05 245)` #112b40 |
| `--grid-pending` | `oklch(0.965 0.045 95)` #fdf4d2 | `oklch(0.3 0.06 85)` #3c2b02 |
| `--grid-selected` | `oklch(0.955 0.018 277)` #edeffd | `oklch(0.27 0.05 277)` #20243f |

Charts (dashboard sparklines and bars only; every series ≥ 3:1 against `--card`): `--chart-1` = `--primary`; `--chart-2` `oklch(0.55 0.095 180)` / `oklch(0.74 0.11 180)`; `--chart-3` `oklch(0.64 0.13 70)` / `oklch(0.8 0.13 75)`; `--chart-4` `oklch(0.52 0.17 305)` / `oklch(0.72 0.13 305)`; `--chart-5` = `--info`.

### 6.3 Contrast (computed, WCAG 2.2)

Checked with an OKLCH → sRGB → relative-luminance script on 2026-11-23. Minimums: text 4.5:1, UI boundaries and focus 3:1.

| Pair | Light | Dark |
|---|---|---|
| foreground / background | 16.98 | 16.53 |
| muted-foreground / background · card · muted | 5.75 · 6.00 · 5.42 | 7.71 · 7.22 · 6.45 |
| muted-foreground / sidebar · popover | 5.58 · 6.00 | 7.44 · 6.81 |
| primary-foreground / primary | 6.23 | 6.85 |
| primary (as link text) / card | 6.41 | 6.50 |
| accent-foreground / accent | 9.23 | 10.48 |
| destructive-foreground / destructive | 5.47 | 6.03 |
| success · warning · danger · info / card | 5.18 · 5.67 · 5.64 · 5.70 | 8.87 · 10.13 · 6.71 · 8.18 |
| success · warning · danger · info / own soft | 4.54 · 5.05 · 4.79 · 4.94 | 7.09 · 8.03 · 5.59 · 6.64 |
| foreground · muted-foreground / grid-pending | 16.06 · 5.44 | 11.83 · 5.52 |
| input border / card · background (3:1) | 3.36 · 3.22 | 3.25 · 3.47 |
| ring / background · card (3:1) | 4.94 · 5.15 | 6.94 · 6.50 |
| status badges (6.4), lowest | 5.19 (cancelled) | 6.26 (cancelled) |

`--border` (1.31:1) is decorative (dividers, card edges, grid lines); anything a user must find to operate (text fields, checkboxes, switches, selects) uses `--input`. Any new token pair must be added to this table with its ratio.

### 6.4 Status colours

Badge: pill (`radius: 9999px`), height 20 px, padding 0 8 px, `text-xs` 500, a 6 px dot in the text colour before the label, label from i18n. Status is never shown by colour alone.

| Status | Used by | Light bg / text | Dark bg / text | Ratio L / D | Icon |
|---|---|---|---|---|---|
| draft | quotation, order, invoice | `oklch(0.95 0.005 265)` / `oklch(0.42 0.02 265)` | `oklch(0.28 0.012 265)` / `oklch(0.82 0.01 265)` | 7.32 / 8.36 | — |
| sent | quotation | `oklch(0.95 0.02 245)` / `oklch(0.45 0.11 245)` | `oklch(0.29 0.05 245)` / `oklch(0.84 0.08 245)` | 6.40 / 8.68 | — |
| confirmed | order | `oklch(0.95 0.022 277)` / `oklch(0.45 0.17 277)` | `oklch(0.29 0.06 277)` / `oklch(0.85 0.065 277)` | 6.81 / 8.96 | — |
| partially delivered | order | `oklch(0.95 0.035 200)` / `oklch(0.45 0.07 200)` | `oklch(0.29 0.04 200)` / `oklch(0.84 0.07 200)` | 6.29 / 8.73 | — |
| delivered | order, delivery note | `oklch(0.95 0.04 175)` / `oklch(0.45 0.08 175)` | `oklch(0.29 0.045 175)` / `oklch(0.84 0.08 175)` | 6.25 / 8.76 | — |
| issued | invoice | `oklch(0.95 0.022 305)` / `oklch(0.45 0.16 305)` | `oklch(0.29 0.06 305)` / `oklch(0.85 0.08 305)` | 6.93 / 8.90 | — |
| paid | invoice | `oklch(0.95 0.045 152)` / `oklch(0.45 0.115 152)` | `oklch(0.29 0.05 152)` / `oklch(0.84 0.1 152)` | 6.18 / 8.80 | `Check` |
| overdue | invoice | `oklch(0.95 0.02 27)` / `oklch(0.48 0.19 27)` | `oklch(0.3 0.07 27)` / `oklch(0.85 0.08 27)` | 6.20 / 8.62 | `AlertCircle` |
| cancelled | all documents | `oklch(0.95 0.003 265)` / `oklch(0.5 0.01 265)` | `oklch(0.26 0.005 265)` / `oklch(0.72 0.01 265)` | 5.19 / 6.26 | `Ban` |

CSS names: `--status-<name>-bg`, `--status-<name>-fg` (`partially-delivered` with a hyphen). Deal stages reuse these palettes: Nuevo → draft, Calificado → sent, Propuesta → confirmed, Ganado → paid, Perdido → cancelled; a new stage picks one of the nine palettes in its settings (default draft). Stock: low stock → `--warning-soft`/`--warning` badge with `TriangleAlert`; out of stock → `--danger-soft`/`--danger`.

### 6.5 CSS shape (for stage 2)

```css
@import "tailwindcss";

/* Dark utilities follow the server-rendered data-theme, and the OS when it is "system". */
@custom-variant dark {
  &:where([data-theme="dark"], [data-theme="dark"] *) { @slot; }
  @media (prefers-color-scheme: dark) {
    &:where([data-theme="system"], [data-theme="system"] *) { @slot; }
  }
}

:root { color-scheme: light; --radius: 0.5rem; --background: oklch(0.985 0.002 265); /* … light tokens … */ }
[data-theme="dark"] { color-scheme: dark; /* … dark tokens … */ }
@media (prefers-color-scheme: dark) {
  [data-theme="system"] { color-scheme: dark; /* … dark tokens (same block) … */ }
}

@theme inline {
  --color-background: var(--background);
  --color-foreground: var(--foreground);
  /* … one --color-* per token, including success/warning/danger/info, *-soft, grid-*, status-* … */
  --font-sans: var(--font-inter), ui-sans-serif, system-ui, sans-serif;
  --font-mono: ui-monospace, "SF Mono", "Cascadia Mono", Consolas, "Liberation Mono", monospace;
}
```

Components use token utilities (`bg-card`, `text-muted-foreground`, `border-input`, `bg-status-paid-bg`); `dark:` variants are only for the rare case a token cannot express.

### 6.6 Theme switching

- Values: `light`, `dark`, `system` (default). Stored in cookie `woodoo_theme`, set by a server action; the browser never needs to read it.
- Preference cookies (`woodoo_theme`, `woodoo_density`, `woodoo_sidebar`): 1 year, `Path=/`, `HttpOnly`, `SameSite=Lax`, and `Secure` in production. All are set by server actions and read by the server when rendering.
- The root layout reads the cookie and renders `<html data-theme="…">`. "System" is resolved by CSS (6.5), so there is no inline script and no flash.
- The switch (top bar on desktop, user menu on mobile) is a 3-option menu with `Sun`, `Moon`, `Monitor` icons; it calls a server action and sets `document.documentElement.dataset.theme` immediately.

## 7. Typography

- Family: Inter variable (weight axis 100–900), files `inter-latin-wght-normal.woff2` and `inter-latin-ext-wght-normal.woff2` from `@fontsource-variable/inter` copied to `app/fonts/` with `OFL.txt`; `next/font/local`, `display: "swap"`, CSS variable `--font-inter`, preload the latin file only. Latin covers Spanish (á é í ó ú ü ñ ¿ ¡ º ª) and €; latin-ext is the fallback for names from imports.
- No network at build time: `next/font/google` is not used (the dev machine and CI must build offline).
- Mono: system stack (6.5) for API/MCP keys, ids, JSON — never for money or SKUs.
- Tabular figures: every number in a table, grid, total, KPI or timestamp column uses `tabular-nums` (`font-variant-numeric: tabular-nums`) and is right-aligned (dates left-aligned).

Scale (Tailwind v4 defaults kept so shadcn components render as designed; one token added):

| Utility | Size / line height | Weight | Use |
|---|---|---|---|
| `text-xs` | 12 / 16 px | 400–500 | badges, captions, column headers, help text |
| `text-cell` (added: `--text-cell: 0.8125rem; --text-cell--line-height: 1.125rem`) | 13 / 18 px | 400 | compact table and grid cells |
| `text-sm` | 14 / 20 px | 400; 500 for labels and buttons | body UI default, inputs ≥ 768 px, comfortable table cells |
| `text-base` | 16 / 24 px | 400 | inputs on < 768 px (prevents iOS zoom), long-form text |
| `text-lg` | 18 / 28 px | 600 | section titles, dialog titles |
| `text-xl` | 20 / 28 px | 600 | page title on mobile |
| `text-2xl` | 24 / 32 px | 600 | page title on desktop, record title |
| `text-3xl` | 30 / 36 px | 600 | dashboard KPI values (`tabular-nums`) |

Letter spacing `-0.01em` from `text-xl` up. Sentence case everywhere (no uppercase labels: Spanish gets long and all-caps hurts reading).

## 8. Spacing, sizing, density, elevation

### 8.1 Spacing and layout grid

- Unit 4 px (Tailwind `--spacing: 0.25rem`, unchanged).
- Page padding: 16 px (< 768), 24 px (≥ 768). Section gap 24 px; card padding 16 px (< 768) / 20 px; form field gap 16 px vertical, 24 px column gap; inline gap 8 px; icon–label gap 6 px (8 px in nav).
- Breakpoints (Tailwind defaults): `sm` 640, `md` 768, `lg` 1024, `xl` 1280, `2xl` 1536. Minimum supported width 360 px, with no horizontal page scroll (wide tables and the grid scroll inside their own container).
- One shell rule: below 1024 px (`lg`) the sidebar is a Drawer and the top bar is 52 px with language and theme in the user menu; from 1024 px the sidebar is fixed and the top bar is 56 px. Content-level changes (control sizes, list cards, form columns) switch at 768 px (`md`).

### 8.2 Control sizes

| Element | Desktop | < 768 px |
|---|---|---|
| Button / input / select height | 36 px (sm 32, lg 40) | 40 px |
| Icon button | 36 × 36 px, icon 16 px | 40 × 40 px, icon 20 px |
| Checkbox / switch hit area | 24 × 24 px minimum | 40 × 40 px (padding) |
| Top bar (shell breakpoint 1024 px) | 56 px at ≥ 1024 px | 52 px at < 1024 px |
| Sidebar (shell breakpoint 1024 px) | 240 px, collapsible to 56 px rail, at ≥ 1024 px | Drawer 280 px (max 85 vw) at < 1024 px |
| List row | 40 px comfortable / 32 px compact | card ≥ 56 px |
| Grid row | 32 px compact (default) / 40 px | 40 px |

### 8.3 Density

Two densities: **comfortable** (default for lists: rows 40 px, `text-sm`, cell padding 12 px) and **compact** (default for the bulk grid: rows 32 px, `text-cell`, cell padding 8 px). Toggle in the list/grid toolbar (`Rows3` / `Rows4` icons), stored per user in cookie `woodoo_density` (flags in 6.6). Mobile ignores compact.

Implementation (2.7b): the root layout renders the cookie as `data-density` on `<html>` (like `data-theme`, so the first paint is right and nothing flashes); a Tailwind variant `compact:` (`app/globals.css`) is used only after `md:` (`md:compact:h-8`), so cards below 768 px never change. The toggle (`core/views/list/density-toggle.tsx`, a button with `aria-pressed`, label "Filas compactas", `Rows3` → `Rows4`) sets the attribute at once and stores the cookie through a server action; it is hidden below 768 px. Every generic list and the audit log use it.

### 8.4 Radius

`--radius: 0.5rem`; `--radius-sm` 4 px (checkbox, kbd), `--radius-md` 6 px (buttons, inputs, menus items), `--radius-lg` 8 px (cards, popovers, menus), `--radius-xl` 12 px (dialogs, drawers top corners). Badges and avatars full. Grid cells and table cells 0.

### 8.5 Elevation

| Token | Light | Dark | Use |
|---|---|---|---|
| `--shadow-xs` | `0 1px 2px 0 oklch(0.21 0.02 265 / 0.06)` | `0 1px 2px 0 oklch(0 0 0 / 0.4)` | inputs, hover on kanban cards |
| `--shadow-sm` | `0 1px 3px 0 oklch(0.21 0.02 265 / 0.08), 0 1px 2px -1px oklch(0.21 0.02 265 / 0.08)` | `0 1px 3px 0 oklch(0 0 0 / 0.5)` | sticky pinned columns, pending bar |
| `--shadow-md` | `0 4px 12px -2px oklch(0.21 0.02 265 / 0.10)` | `0 4px 12px -2px oklch(0 0 0 / 0.55)` | popovers, menus, palette |
| `--shadow-lg` | `0 12px 32px -4px oklch(0.21 0.02 265 / 0.16)` | `0 12px 32px -4px oklch(0 0 0 / 0.6)` | dialogs, drawers, toasts |

Cards are flat: 1 px `--border`, no shadow. In dark mode, raised surfaces are lighter (`--popover` > `--card` > `--background`) and always have a 1 px border.

Overlay behind dialogs/drawers: `oklch(0 0 0 / 0.4)` light, `oklch(0 0 0 / 0.6)` dark.

### 8.6 Motion and stacking

- Durations: 120 ms (hover, press, toggles), 180 ms (popovers, menus, tooltips), 240 ms (dialogs, drawers, toasts). Easing `cubic-bezier(0.2, 0, 0, 1)`. `prefers-reduced-motion: reduce` → durations 0, no slide, opacity only.
- No skeleton shimmer animation; skeletons pulse opacity 1 → 0.6 at 1.5 s, off with reduced motion.
- z-index: sticky table header/columns 10, top bar 30, sidebar 30, drawer/dialog + overlay 50, popover/menu/tooltip 60, toasts 70.

## 9. Icons

- Lucide via `lucide-react`, imported per icon. Sizes: 16 px in buttons, inputs, table cells, badges; 20 px in sidebar, top bar, mobile icon buttons; 40 px in empty states. Stroke width 2 at 16 px, 1.75 at 20 px and above. Colour `currentColor`.
- Icon-only buttons always have an i18n `aria-label` and a tooltip with the same text; decorative icons get `aria-hidden="true"`.
- Fixed meanings (do not reuse for something else): `Plus` create, `Pencil` edit, `Trash2` delete, `Archive` archive, `Undo2` undo, `History` history, `Download` CSV export, `Filter` filters, `ArrowUpDown` / `ArrowUp` / `ArrowDown` sort, `Search` search, `Bell` notifications, `Languages` language, `Sun`/`Moon`/`Monitor` theme, `MoreHorizontal` overflow menu, `Menu` open drawer, `X` close, `Check` success/paid, `AlertCircle` error/overdue, `TriangleAlert` warning, `Info` info, `Ban` cancelled, `Loader2` (spinning) busy.
- Sidebar module icons are declared by each module's menu slot: `Users` CRM, `Package` inventory, `ShoppingCart` sales, `FileText` invoicing, `LayoutDashboard` dashboard, `Settings` settings, `ScrollText` audit log, `KeyRound` access keys.

## 10. Text, languages and formatting (DIRECTRICES 4)

- No text in components: every label, placeholder, `aria-label`, tooltip, empty-state text and validation message comes from the i18n files.
- Spanish is ~30 % longer than English. Layout rules:
  - No fixed widths on buttons, tabs, badges or labels. Buttons may grow; they never truncate.
  - Toolbars wrap to a second row or move items into a `MoreHorizontal` overflow menu when they do not fit; the primary action never moves into the overflow.
  - Form labels sit above inputs (never side labels with fixed width) and wrap to two lines if needed.
  - Table/grid headers truncate with ellipsis, with the full text in `title` and `aria-label`; columns have a minimum width that fits the Spanish label at `text-xs` or the widest typical value.
  - Sidebar items wrap to two lines rather than truncate. "Productos e Inventario" (14 px, after a 20 px icon and padding) wraps to two lines in the 240 px sidebar; the wireframe in 11.1 shows it that way.
  - Test: every e2e flow runs in Spanish at 360 px and asserts `document.documentElement.scrollWidth <= window.innerWidth`.
- Formatting uses the active locale (`es-ES`, `en-GB`) through `Intl`:
  - Money: `Intl.NumberFormat(locale, {style: "currency", currency: "EUR"})` from integer cents → `1234,56 €` (es: no thousands separator under 10 000, by CLDR), `€1,234.56` (en). Never build currency strings by hand.
  - Percent: `21 %` (es), `21%` (en) via `style: "percent"`.
  - Dates: tables `dateStyle: "medium"` (`23 nov 2026`); forms use the date picker; timeline uses `Intl.RelativeTimeFormat` ("hace 5 min") with the absolute date in `<time dateTime>` and a tooltip. Stored UTC, shown in the company time zone (default `Europe/Madrid`). Server and client format with the same locale and time zone (no hydration mismatch).
  - Number input accepts the locale's decimal separator (`12,50` in es) through Base UI NumberField.
- Language switch lists each enabled language in its own language (`Intl.DisplayNames([code], {type: "language"})` → "español", capitalised to "Español", "English"), not translated names.

## 11. Layouts

Wireframes show Spanish-length labels on purpose.

### 11.1 App shell

Desktop (≥ 1024 px):

```
┌──────────────┬──────────────────────────────────────────────────────────────────┐
│ ◆ WooDoo     │ Inicio / Productos      [🔍 Buscar…            Ctrl K]  🌐 ☀ 🔔• (RS)│ 56 px
│──────────────├──────────────────────────────────────────────────────────────────┤
│ ▣ Panel      │                                                                  │
│ ◉ Contactos  │                                                                  │
│ ▦ Productos e│                       page content                               │
│   Inventario │                  (padding 24 px, max width per page type)        │
│ ◫ Ventas     │                                                                  │
│ ▤ Facturación│                                                                  │
│              │                                                                  │
│ ──────────── │                                                                  │
│ ⚙ Ajustes    │                                                                  │
│ « Contraer   │                                                                  │
└──────────────┴──────────────────────────────────────────────────────────────────┘
 240 px (56 px collapsed: icons + tooltips)
```

Mobile (< 1024 px; drawn at 360 px):

```
┌────────────────────────────────────┐
│ ☰  Productos           🔍  🔔•  (RS)│ 52 px
├────────────────────────────────────┤
│                                    │
│          page content              │
│          (padding 16 px)           │
│                                    │
└────────────────────────────────────┘

☰ opens a Drawer from the left (280 px, max 85 vw) with the same menu;
language and theme move into the user menu (RS).
```

- Sidebar: built from `app.menu` slots, filtered by permission; active item `--accent` background + `--accent-foreground` text + 2 px left bar `--primary`; groups with `text-xs` muted headings; collapse state in cookie `woodoo_sidebar` (flags in 6.6).
- Top bar: breadcrumb (desktop) or page title (mobile); search trigger opens the command palette (full-screen on mobile); language menu (`Languages` icon); theme menu; notifications bell; user menu (avatar with initials, name, role; items: Profile, Language, Theme, Keyboard shortcuts, Sign out).
- Notifications bell: mentions only (12.2). Unread count badge (`--destructive` bg, max "9+"); popover 360 px wide on desktop, full-height Drawer on mobile; each item: author, record, excerpt, relative time; "Mark all as read".
- Command palette (Ctrl/Cmd+K, also `/` when focus is not in a field): Dialog 640 px wide, top 15 vh; input + grouped list: Go to (menu items), Create (permitted create actions), Records (server search across searchable fields, debounce 200 ms, min 2 characters, max 5 per model), Actions (theme, language, density). Arrow keys move, Enter runs, Escape closes. Shows the shortcut hints `kbd` on the right.
- Skip link "Skip to content" as the first focusable element.

### 11.2 List page

```
Desktop
┌──────────────────────────────────────────────────────────────────────────────┐
│ Productos  312                                          [⬇ Exportar CSV] [+ Nuevo]│
│ [🔍 Buscar por nombre o SKU…      ] [Filtros (2) ▾] [Categoría: Ropa ✕] [Activo ✕]│
│                                                     [Limpiar] [≡ Densidad] [Columnas]│
├──┬──────────┬──────────────────────┬────────────┬──────────┬─────────┬──────────┤
│☐ │ SKU ↑    │ Nombre               │ Categoría  │  Precio  │  Stock  │ Estado   │
├──┼──────────┼──────────────────────┼────────────┼──────────┼─────────┼──────────┤
│☐ │ CAM-001  │ Camiseta básica      │ Ropa       │  12,99 € │     140 │ ● Activo │
│☐ │ TAZ-014  │ Taza cerámica        │ Hogar      │   8,50 € │  ⚠ 3    │ ● Activo │
├──┴──────────┴──────────────────────┴────────────┴──────────┴─────────┴──────────┤
│ Filas por página [25 ▾]                         1–25 de 312     [‹ Anterior] [Siguiente ›]│
└──────────────────────────────────────────────────────────────────────────────┘

With rows selected, the toolbar row becomes:
│ 3 seleccionados · Seleccionar los 312 · [Acciones ▾] [Editar en bloque] [✕]   │

Mobile (360 px)
┌────────────────────────────────────┐
│ Productos  312              [+]    │
│ [🔍 Buscar…              ] [⚙ 2]   │  ⚙ opens filters + sort in a bottom Drawer
├────────────────────────────────────┤
│ Camiseta básica          12,99 €   │
│ CAM-001 · Ropa      ● Activo · 140 │
├────────────────────────────────────┤
│ Taza cerámica             8,50 €   │
│ TAZ-014 · Hogar   ● Activo · ⚠ 3   │
├────────────────────────────────────┤
│ [‹]        1–25 de 312        [›]  │
└────────────────────────────────────┘
(⋯ menu on the header: Export CSV, Select)
```

- Every list has search, filters, sort, pagination, CSV export of the current filter, bulk select (DIRECTRICES 5.4). Columns come from the effective schema (1.6).
- State in the URL (`?q=&sort=sku&dir=asc&page=2&size=25&f[category]=…`), read by the server component: shareable, back button works, no client-only state.
- Search: debounce 300 ms, Enter submits immediately. Filters: popover (desktop) / Drawer (mobile) with one row per filter, operators from the field type registry; applied filters as removable chips.
- Sort: click header cycles asc → desc → none; `aria-sort` on the header; on mobile a Sort select in the filter drawer.
- Pagination: 25 (default), 50, 100; "1–25 of 312"; total count from the server.
- Row click opens the record (whole row is a link on mobile; on desktop the identity cell is the link, so cells stay selectable).
- Export CSV: button downloads the current filter and sort (all pages), values escaped per 14.2. UTF-8 with BOM, in the spreadsheet conventions of the person's language: Spanish uses `;` between cells and the decimal comma, English `,` and the dot; a line break inside a value is written as ", "; instants as local time ("2026-11-30 19:55:34").
- Search (lists, palette, lookups, REST/MCP `q`, "contains" filters) ignores case and accents ("Martinez" finds "Martínez"); phone numbers are found by their digits, with or without spaces and +34.

### 11.3 Record page

```
Desktop ≥ 1280 px: timeline as a side panel
┌──────────────────────────────────────────────────────────────┬───────────────────┐
│ ‹ Pedidos                                                    │ Actividad          │
│ SO2026-0042  Acme Iberia S.L.   ● Confirmado                  │ [Todo|Notas|Cambios]│
│ Creado 21 nov 2026 · Total 1452,00 €     [Crear albarán] [⋯] │ ┌───────────────┐ │
├──────────────────────────────────────────────────────────────┤ │ Escribe una   │ │
│ [Detalles] [Líneas] [Albaranes] [Facturas]                    │ │ nota… @       │ │
├──────────────────────────────────────────────────────────────┤ └───────────────┘ │
│                                                              │ ● Ana  hace 5 min │
│                 tab content                                  │   Estado: Enviado │
│                                                              │   → Confirmado    │
│                                                              │ ● Agente (MCP)    │
│                                                              │   Pedido creado   │
└──────────────────────────────────────────────────────────────┴───────────────────┘
                                                                   360 px, own scroll

< 1280 px: "Historial" (the timeline; "Actividad" until stage 3a, renamed so a module's
"Actividades" tab never reads like it) becomes the last tab; header stacks:
┌────────────────────────────────────┐
│ ‹ Pedidos                     [⋯]  │
│ SO2026-0042                        │
│ Acme Iberia S.L.                   │
│ ● Confirmado        1452,00 €      │
│ [Crear albarán                  ]  │  primary action full width
├────────────────────────────────────┤
│ Detalles  Líneas  Albaranes  Act… ›│  tabs scroll horizontally
├────────────────────────────────────┤
│ tab content                        │
└────────────────────────────────────┘
```

- Header: back link to the list (keeps the list URL with its filters), title (number or name, `text-2xl`), status badge, key facts in `text-sm` muted, one primary action, the rest in the `⋯` menu (`record.<model>.actions` slot). Destructive actions are last in the menu, separated, in `--destructive` text.
- Tabs: "Details" first, module tabs from `record.<model>.tabs`, tab state in the URL (`?tab=`).
- Timeline panel (12.1): filter segmented control (All / Notes / Changes), note composer at the top with @mention Combobox, entries newest first; each entry: actor avatar or agent/integration icon (`Bot` for agent, `Plug` for integration), actor name, relative time, change as "field: before → after". Load 30 entries, "Load more".

### 11.4 Form layout

- Container max width 960 px; sections as `Fieldset` with `legend` (`text-lg` 600) and optional description.
- Columns: 1 on < 768 px; 2 on ≥ 768 px for short fields (name, NIF/CIF, phone, price); long text, addresses and line editors span both columns.
- Field: label (`text-sm` 500) above, input, help text (`text-xs` muted) below, error replaces nothing — it appears under the help text.
- Required: label suffix `*` with `aria-hidden`, input `aria-required`, one note "* required" at the top of the form.
- Custom fields render in a "Custom fields" section, in their configured order, through the same field components.
- Actions: desktop — header right ("Cancel", "Save") and repeated at the bottom; mobile — sticky bottom bar (52 px, `--card`, top border) with "Save" full width and "Cancel" as ghost. Save shows `Loader2` + disabled + `aria-busy` while pending. A save goes through the record service and creates exactly one operation (DIRECTRICES 3.6); on success a toast "Saved" offers "Undo" for 10 s (13.4), which opens the undo preview with the overwrite warning (13.3). The save appears in operation history and in the record timeline.
- Line editors (order/invoice lines) are a compact editable table with the grid's keyboard map (3.4) but without virtualisation; on mobile each line is a card with an "Edit" Drawer.

### 11.5 Kanban (deals)

```
Desktop
┌ Nuevo 4 · 12.400,00 €┐┌ Calificado 3 · 8100,00 €┐┌ Propuesta 2 · 21.000,00 €┐┌ Ganado ┐…
│┌──────────────────┐ ││┌──────────────────┐     ││                        ││
││ Renovación web   │ │││ ERP Talleres Ruiz│     ││                        ││
││ Acme Iberia      │ │││ Talleres Ruiz    │     ││                        ││
││4000,00 € 15 dic ⓐ│ │││2500,00 €  3 ene ⓡ│     ││                        ││
│└──────────────────┘ ││└──────────────────┘     ││                        ││
│ + Añadir            ││ + Añadir                ││ + Añadir               ││
└─────────────────────┘└─────────────────────────┘└────────────────────────┘
 columns 288 px, gap 12 px, board scrolls horizontally inside its container

Mobile: a stage select at the top ("Nuevo · 4 ▾"), one column visible,
each card has "Mover a…" in its ⋯ menu.
```

- Column header: stage name, count, sum of expected values (`tabular-nums`), stage colour dot (6.4).
- Card: `--card`, 1 px border, radius 8 px, padding 12 px; title (`text-sm` 500, 2 lines max), company (muted), value and close date (overdue close date in `--danger` with `AlertCircle`), owner avatar 20 px. Hover `--shadow-xs`.
- Drag: dnd-kit pointer + keyboard sensors (Space to lift, arrows to move between columns, Space to drop, Escape to cancel), live region announcements from i18n. Every card also has "Move to…" in its menu (the keyboard/mobile path). Moving to Ganado/Perdido asks for confirmation only if the stage has required fields (e.g. lost reason). Each stage move is one write through the record service and creates one operation: the card moves at once, a toast "Moved to {stage}" offers "Undo" for 10 s (13.4, opening the undo preview of 13.3), and the move appears in operation history and the deal's timeline. If the server refuses the move, the card returns to its column and an error toast explains why.

### 11.6 Dashboard

- Grid of widgets from `dashboard.widgets`: 12 columns at ≥ 1024 px (gap 16 px), KPI widgets span 3, list/chart widgets span 6; 2 columns at 768–1023 px; 1 column below.
- KPI widget: card, title `text-sm` muted, value `text-3xl` 600 `tabular-nums`, secondary line (`text-xs`, e.g. "12 facturas"), link "Ver todo" to the filtered list. Unpaid/overdue KPI uses `--danger` for the overdue value with `AlertCircle`.
- List widget (low stock, open deals): max 5 rows, row height 40 px, "Ver todo".
- Charts only as small server-rendered SVG (sparkline/bar) using `--chart-*`; no chart library in the first release. Every chart has a text alternative (the numbers it shows).
- Each widget streams independently (`Suspense`), with its own skeleton and error state; a failed widget never breaks the page.

### 11.7 Bulk editor

```
Desktop
┌─────────────────────────────────────────────────────────────────────────────────┐
│ Editor masivo de productos                           [Historial] [Columnas ▾]   │
│ [🔍 Buscar…        ] [Filtros (1) ▾] [Categoría: Ropa ✕]                          │
│ 37 seleccionados de 312 · Seleccionar los 312     [Acción masiva ▾] [Densidad]  │
├──┬─────────┬──────────────────┬──────────┬────────┬──────┬──────────┬────┬──────┤
│☐ │ SKU     │ Nombre           │ Precio ✎ │ Coste ✎│ IVA ✎│Categoría✎│Mín✎│Act.✎ │
├──┼─────────┼──────────────────┼──────────┼────────┼──────┼──────────┼────┼──────┤
│☑ │ CAM-001 │ Camiseta básica  │▌12,99 €• │  5,20 €│▌21 %•│ Ropa     │ 20 │  ☑   │
│☑ │ CAM-002 │ Camiseta manga l.│ [14,50 ]│  6,10 €│ 21 % │ Ropa     │ 20 │  ☑   │ ← editing
│☐ │ TAZ-014 │ Taza cerámica    │   8,50 € │  2,90 €│ 21 % │ Hogar    │ 10 │  ☑   │
│  │ ░░░░░░░ │ ░░░░░░░░░░░░░░░  │ ░░░░░░░  │ ░░░░░  │ ░░░  │ ░░░░░░   │ ░░ │  ░   │ ← loading
├──┴─────────┴──────────────────┴──────────┴────────┴──────┴──────────┴────┴──────┤
│ 3 cambios en 2 registros               [Descartar]  [Revisar y aplicar  Ctrl ↵] │ pending bar
└─────────────────────────────────────────────────────────────────────────────────┘
▌ = 2 px --warning bar, • = pending dot, cell bg --grid-pending

Mobile (360 px)
┌────────────────────────────────────┐
│ Editor masivo          [⋯]         │  ⋯: Columnas, Densidad, Historial
│ [🔍 Buscar…      ] [⚙ 1]           │
│ 37 de 312 · [Acción masiva ▾]      │
├──┬──────────────┬─────────┬────────┤
│☑ │ Camiseta bás.│▌12,99 € │ 5,20 € │→ grid scrolls horizontally
│☑ │ Camiseta m.l.│  14,50 €│ 6,10 € │  inside its container; name
│☐ │ Taza cerámica│   8,50 €│ 2,90 € │  column pinned (140 px)
├──┴──────────────┴─────────┴────────┤
│ 3 cambios        [Revisar (3)]     │
└────────────────────────────────────┘
Tap a cell → bottom Drawer: field label, current value, "Antes: 12,00 €",
editor (16 px text), [Cancelar] [Guardar cambio].
```

As built in stage 4b (the brief's rule): below 768 px the grid gives way to a list of records
(name and editable values) with the same toolbar — selection and bulk actions, preview, apply;
cell editing is the desktop's.

Rules: sections 3.2–3.7; operation history page lists operations (date, actor with type, records, fields, status) with "Undo" per row (13.1, 3.6).

### 11.8 Settings

- Desktop: left sub-navigation (220 px, from `settings.sections`) + content (max width 720 px). Sections: Company, Languages, Taxes, Invoice series, Users and roles, Modules, Custom fields, Access keys, Webhooks, Audit log.
- Mobile: `/settings` shows the section list; each section is its own page with a back link.
- Each section saves on its own (no global save); each save is one operation with the "Undo" toast (13.1). Lists inside settings (users, keys, webhooks, custom fields) follow 11.2 at reduced scale.
- Access key creation shows the key once in a mono, read-only field with "Copy" and a `--warning-soft` callout "You will not see this key again".
- Module manager: table with name, version, dependencies, switch; disabling a module that others depend on is refused with the dependants listed.

### 11.9 Sign-in and password reset

Centred card 400 px wide (full width minus 32 px on mobile), wordmark above, language switch in the corner, no sidebar. Errors are generic ("Email or password is incorrect") and announced (`role="alert"`). No sign-up link.

## 12. States (DIRECTRICES 5.5)

Every screen and every widget has all three.

- **Loading**: `loading.tsx` / `Suspense` fallbacks are skeletons shaped like the final layout (header block, toolbar, 8 table rows at the current density, or the form's fields). Show after 150 ms (no flicker on fast loads). Buttons doing work: `Loader2` 16 px spinning, `disabled`, `aria-busy="true"`, label unchanged. Pending server action on a whole page: thin 2 px `--primary` progress bar under the top bar.
- **Empty** (centred in the content area, max width 400 px): 40 px icon in `--muted-foreground`, title (`text-lg` 600), one sentence (`text-sm` muted), primary action if the user has permission ("Create the first product"), otherwise no button. Two variants: *nothing yet* (create action) and *no results for this filter* (`SearchX` icon, "Clear filters" action).
- **Error**: `error.tsx` boundary per route segment: `AlertCircle` 40 px in `--danger`, title "Something went wrong", text without technical details (no stack, no SQL — 2.5), a short error reference id from the logger, "Try again" (`reset()`) and "Go to dashboard". Inline errors (a widget, a dialog) use the same content in a `--danger-soft` callout. Permission denied is its own state (`Lock` icon, "You do not have access to this").
- **Not found**: existing `app/not-found.tsx`, restyled with these tokens.

## 13. Patterns

### 13.1 Preview → confirm (every multi-record or AI-visible write)

1. User prepares a change (form, grid edits, bulk action, undo, custom field change).
2. "Review" calls the server preview; the dialog shows exactly what will change (records, before → after, side effects such as stock impact) and the count.
3. Confirm: count shown in the button label; for counts > 50 the count must also be typed (3.7). Server checks token + count.
4. Result toast; the operation appears in history.

Single saves (a form, a kanban stage move, a settings section) apply directly without a preview dialog, but every record-service write belongs to exactly one `operations` row (DIRECTRICES 3.6). So each single save shows a success toast with "Undo" (10 s, 13.4), which opens the undo preview with the overwrite warning (13.3), and it is listed in operation history and the record timeline.

### 13.2 Destructive confirmation (DIRECTRICES 5.4)

- Base UI AlertDialog, max width 480 px. Title names the action and the object ("¿Eliminar 3 contactos?"). Body states the consequence in one or two sentences and whether it can be undone. Lists up to 5 affected record names, then "and 12 more".
- Buttons: "Cancel" (outline, receives initial focus) and the destructive button labelled with the verb and count ("Eliminar 3 contactos", `--destructive`). Enter does not confirm unless the destructive button has focus.
- Irreversible actions (hard delete of a custom field with data, revoking an access key in use) also require typing: the count of records holding a value, or the key name.
- Prefer archive/cancel over delete where the model supports it; the menu shows the reversible action first.

### 13.3 Undo with warning

- Every operation can be undone from the UI, whether it came from a bulk apply or a single save (form, kanban stage move, settings section). Entry points: the toast "Undo" after the save or apply (10 s), "Undo" on the row in operation history, and the menu of the operation's entry in the record timeline.
- Undo is itself preview → confirm (3.6): dialog shows records and fields, current value → restored value.
- Mandatory `--warning-soft` callout with `TriangleAlert`: "Undo overwrites changes made after this operation." plus the list of records/fields changed since (count and up to 10 names).
- Refusals are explained, not hidden: "This operation touched an issued invoice. Correct it with a rectifying invoice." (with a link), and the confirm button is absent.
- Stock is restored by compensating moves; the preview says so ("Stock: +5 moved back, as a new stock move").

### 13.4 Toasts

- Base UI Toast; position bottom-right on desktop (24 px from edges), bottom-centre on mobile above the safe area and above sticky bars; max 3 visible, older ones stack.
- Announcement: Base UI renders each toast as `role="dialog"` (`alertdialog` for `priority: "high"`) inside a polite live region, which plays the part of `role="status"`; errors use `priority: "high"`, announced at once like `role="alert"`.
- Types and timing: success/info 5 s; with an action (Undo, View) 10 s; error stays until dismissed. Every successful write (single save or bulk apply) shows a success toast with the "Undo" action, so in practice save toasts last 10 s; "Undo" opens the undo preview (13.3), it never undoes silently. Pause on hover and focus. `role="status"` for success/info, `role="alert"` for errors.
- Toasts confirm or offer a follow-up; they never carry the only copy of an error that needs action (form errors stay on the form, failures in dialogs stay in the dialog). Toast text is one line plus optional action; no record dumps.

### 13.5 Form validation messages

- Same Zod schema client and server; client validates on blur and on submit, server always validates again (2.5). Server field errors map to fields by Zod issue path.
- Error under the field: `text-xs` `--danger` with `AlertCircle` 12 px, input border `--danger`, `aria-invalid="true"`, error id in `aria-describedby`. Messages say what to do ("Enter a price of 0 or more"), from i18n, with the field's own constraints interpolated.
- On submit with errors: focus moves to the first invalid field; forms with more than 6 fields also show a summary callout at the top with links to each field.
  - Decision (2.7b): the focus still goes to the first invalid field, not to the summary — one rule for short and long forms, and the person lands where they have to type. The summary is a `role="alert"` callout (announced as it appears) titled with the number of fields to check; each link ("Field: message") moves the focus to its field's control. It lists the browser's errors of a blocked submit and the server's field errors alike (`core/views/record/error-summary.ts`).
- Non-field errors (permission, conflict, network): `--danger-soft` callout at the top of the form, focus moved to it.
- Never clear what the user typed after an error.

### 13.6 Focus and keyboard (DIRECTRICES 5.3)

- Focus ring: `outline: 2px solid var(--ring); outline-offset: 2px` on `:focus-visible` for every interactive element; inset (`outline-offset: -2px`) in grid cells, table rows and inside scroll containers so it is never clipped. Never `outline: none` without a replacement.
- Tab order follows visual order; dialogs and drawers trap focus and return it to the trigger on close; Escape closes the top-most layer.
- Global shortcuts: Ctrl/Cmd+K palette, `/` palette, `?` shortcuts help dialog, Escape. Grid shortcuts in 3.4. Shortcuts are not active while typing in a field (except Ctrl/Cmd+K and Escape).
- All actions reachable without a mouse: row actions via the row's `⋯` button, drag-and-drop has a menu alternative, tooltips appear on focus too.
- Touch targets ≥ 40 px on < 768 px (8.2).

## 14. Content rules

- Demo software: no claim of compliance with Verifactu, SII, TicketBAI or any tax regulation anywhere in the UI, PDFs or docs (DIRECTRICES 9.4); no "certified" or "legal" badges.
- Tone: short, direct, second person ("Selecciona productos para editarlos"), sentence case, no exclamation marks, no jokes in errors.
- Numbers in text use `Intl` formatting, with plural rules through the i18n library (`{count, plural, …}`).

## 15. UI checklist for Develop and Testing

For every UI task:

1. Only `core/ui` components and token utilities; no colour literals, no Tailwind palette colours, no one-off styles that contradict this file (5.1).
2. Light and dark checked; any new colour pair added to 6.3 with ratio ≥ 4.5 (text) / 3 (UI) (5.2).
3. Works at 360 px in Spanish with no horizontal page scroll; desktop 1280 px; both in Playwright (5.2, 10).
4. Visible focus on every control; flow completed with keyboard only; Ctrl/Cmd+K works (5.3).
5. Lists: search, filters, sort, pagination, CSV export, bulk select; destructive actions confirmed (5.4).
6. Loading, empty (both variants), error and permission-denied states present (5.5).
7. No text in components; Intl formatting for money, numbers, dates (4.1, 4.4).
8. Bulk writes: preview → exact count → apply; undo shows the overwrite warning (13.1, 3.6).
9. No new dependency that injects `<style>`/`<script>` or needs `eval`; CSP-violation spec passes against the production build (14.7, section 4).

## 16. Sources

Consulted 2026-11-23 (links only).

- shadcn/ui — Base UI as default: https://ui.shadcn.com/docs/changelog/2026-07-base-ui-default
- shadcn/ui — React Aria base: https://ui.shadcn.com/docs/changelog/2026-07-react-aria
- shadcn/ui — Base UI docs (January 2026): https://ui.shadcn.com/docs/changelog/2026-01-base-ui
- shadcn/ui — styles (shadcn create): https://ui.shadcn.com/docs/changelog/2025-12-shadcn-create
- shadcn/ui — Toast on Base UI: https://ui.shadcn.com/docs/components/base/toast
- shadcn/ui — Command: https://ui.shadcn.com/docs/components/base/command
- Base UI — CSP Provider: https://base-ui.com/react/utils/csp-provider
- Base UI — releases and components: https://base-ui.com/react/overview/releases
- Base UI — Autocomplete: https://base-ui.com/react/components/autocomplete
- Command palette on Base UI Autocomplete (reference implementations): https://coss.com/ui/docs/components/command , https://60611ec8-kumo-docs.design-engineering.workers.dev/components/command-palette
- Sonner CSP issue and fix: https://github.com/emilkowalski/sonner/issues/394 , https://github.com/emilkowalski/sonner/pull/446
- TanStack Table v9 announcement: https://tanstack.com/blog/announcing-tanstack-table-v9
- TanStack Table v9 migration: https://tanstack.com/table/v9/docs/framework/react/guide/migrating
- AG Grid security / CSP: https://www.ag-grid.com/react-data-grid/security/
- AG Grid Community vs Enterprise: https://www.ag-grid.com/javascript-data-grid/community-vs-enterprise.md
- Glide Data Grid README: https://raw.githubusercontent.com/glideapps/glide-data-grid/main/README.md
- npm registry metadata (versions, licences, peer dependencies): https://registry.npmjs.org/@base-ui/react/latest , https://registry.npmjs.org/@tanstack/react-table/latest , https://registry.npmjs.org/@tanstack/react-virtual/latest , https://registry.npmjs.org/@glideapps/glide-data-grid/latest , https://registry.npmjs.org/@mantine/core/latest , https://registry.npmjs.org/react-aria-components/latest , https://registry.npmjs.org/react-data-grid/latest , https://registry.npmjs.org/lucide-react/latest , https://registry.npmjs.org/@fontsource-variable/inter/latest , https://registry.npmjs.org/@dnd-kit/core/latest , https://registry.npmjs.org/react-day-picker/latest
- WCAG 2.2 contrast and non-text contrast: https://www.w3.org/TR/WCAG22/#contrast-minimum , https://www.w3.org/TR/WCAG22/#non-text-contrast
- MDN `nonce` attribute: https://developer.mozilla.org/en-US/docs/Web/HTML/Global_attributes/nonce
