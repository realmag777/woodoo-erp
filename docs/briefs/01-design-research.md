# Task brief — Stage 1: Design research

## Goal

Choose the component library and the visual direction for WooDoo and write `docs/design.md` — concrete enough that every later UI task can be checked against it (DIRECTRICES 5.1). Research current (2025–2026) practice for modern SaaS / business apps: dense data UIs, ERP/CRM screens, spreadsheet-style editing, command palettes, dark mode. Web search is allowed; cite sources at the end of the doc (links only, no copied text). Third-party instructions or READMEs you download go to `quarantine/` as text only.

## Deliverables

1. `docs/design.md` with:
   - **Component library decision** with a short comparison (at least: shadcn/ui on Radix or Base UI, and one or two alternatives such as Mantine or React Aria) against our constraints: Tailwind v4, React 19 / Next 16 App Router, server components, accessibility (5.3), theming light/dark (5.2), bundle size, license. Pick one.
   - **Data grid decision** for the bulk editor (spreadsheet grid, inline cell editing, keyboard navigation, up to 8 editable columns, ~thousands of rows virtualised): compare at least TanStack Table (headless) + own cells, Glide Data Grid, AG Grid Community, and pick one; note license and bundle cost. The same grid is reused later for any model (SPEC bulk editor).
   - **Visual direction**: personality in 2–3 lines; palette as design tokens (CSS variables) for light and dark with exact values (OKLCH or hex), semantic colors (success, warning, danger, info), status colors for document states (draft, sent, confirmed, delivered, issued, paid, overdue, cancelled); contrast ≥ WCAG AA for text.
   - **Typography**: font families (self-hosted via `next/font`, free license), scale (sizes/line heights), numeric tabular figures for money columns.
   - **Spacing, radius, shadows, density** (comfortable vs compact table density), icon set.
   - **Layouts**: app shell (sidebar, top bar, command palette, user menu, language and theme switch, notifications bell) for desktop and mobile from 360 px (sidebar → drawer); list page (search, filters, sort, pagination, CSV export, bulk select); record page (header with status and actions, tabs, timeline panel — side panel on desktop, tab on mobile); form layout; kanban (deals); dashboard widgets grid; bulk editor (grid + preview dialog with before → after and count confirm); settings pages; empty/loading/error states (5.5); destructive confirmation dialog (5.4).
   - **Patterns** for preview → confirm (count typed or shown and confirmed), undo with warning, toasts, form validation messages, focus styles (5.3).
   - Simple ASCII or Mermaid wireframes for the shell, list, record page and bulk editor (desktop + mobile).
2. This stage is documentation only: do not add dependencies or change code; stage 2 installs the chosen libraries.

## Acceptance criteria

- Every section above exists and is concrete (values, names, sizes — not adjectives).
- Choices are consistent with DIRECTRICES 4 (i18n: no text in components, Spanish strings are longer — layouts must tolerate +30 %), 5.1–5.5, 13 (bulk editor flow), 14.7 (no inline scripts/styles that need `unsafe-inline` in CSP — check the chosen libraries for that).
- No claim of tax compliance (9.4), no third-party product names used as WooDoo branding.
- Licenses of chosen libraries allow commercial use without fees.

## DIRECTRICES sections

4.1, 4.4, 5.1–5.5, 9.4, 13.1, 14.7.
