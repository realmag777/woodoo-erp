# Fixture modules

Tiny modules used only by tests of the module system (`tests/core/`). They are not in the
module list (`modules/index.ts`) and never load in the app. They follow the same rules and the
same lint boundaries as real modules:

- `fixture_alpha` — no dependencies; declares hooks and events, has a public API.
- `fixture_beta` — depends on alpha; fills every kind of extension point (hooks, events, slots,
  menu, dashboard widget, MCP tool, REST route, webhook event, timeline entries).
- `fixture_gamma` — depends on beta; added to a module list in a test to show that a new module
  needs no core edit (DIRECTRICES 1.8).

Callbacks write into arrays passed in hook arguments or event payloads, so tests can see what
ran without shared state.
