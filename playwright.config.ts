import { defineConfig, devices } from "@playwright/test";

import { guestSpanish } from "./e2e/helpers/guest-language";

// The tests' own dev server: 3300 is where people (and the demo preview) use the app, so a test
// run never reuses or needs that server, and never changes what is open there.
const devPort = 3310;
const devURL = `http://127.0.0.1:${devPort}`;
// Production build for the CSP checks: `next dev` allows inline styles, a build does not
// (docs/design.md section 4.2), so only a build catches a library that injects <style>.
const prodURL = "http://127.0.0.1:3301";

const desktop = { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 } };
const mobile = {
  ...devices["Desktop Chrome"],
  viewport: { width: 360, height: 740 },
  isMobile: true,
  hasTouch: true,
  deviceScaleFactor: 2,
};
const tablet = {
  ...devices["Desktop Chrome"],
  viewport: { width: 800, height: 1024 },
  hasTouch: true,
};

// The timeline spec creates a second admin for its run (only admins may be mentioned on a user's
// record), while other specs expect the demo admin to be the only one: it runs in its own
// projects, after every other project and one screen size at a time.
const timelineSpec = "timeline.spec.ts";
// Turning the crm module off and on, and lowering a role's level, change what every other spec
// sees: this spec runs last, alone, on the desktop.
const crmModulesSpec = "crm-modules.spec.ts";
// The same for the inventory module (stage 4a): after the crm one, alone, on the desktop.
const inventoryModulesSpec = "inventory-modules.spec.ts";
// The phone and tablet layout pass: it opens the drawer, which exists below 1024 px only.
const layoutSmokeSpec = "layout-smoke.spec.ts";
// Phone-sized photos as product image and logo: against the build only (the "prod" project, a
// desktop browser), where the Server Action body limit ended in the error page.
const imageUploadsSpec = "image-uploads.spec.ts";

const devServer = {
  command: `npx --no-install next dev -H 127.0.0.1 -p ${devPort}`,
  url: devURL,
  reuseExistingServer: true,
  timeout: 300_000, // first dev compile can be slow
};

const prodServer = {
  // Always a fresh build, so the run tests the current code.
  command: "npm run build && npx --no-install next start -H 127.0.0.1 -p 3301",
  url: prodURL,
  reuseExistingServer: false,
  timeout: 600_000,
};

export default defineConfig({
  testDir: "./e2e",
  testIgnore: ["helpers/**", "global-setup.ts"],
  // Role permissions back to the defaults before any project (a run that died may have left an
  // override): e2e/global-setup.ts.
  globalSetup: "./e2e/global-setup.ts",
  fullyParallel: true,
  // Two browsers at a time: more made page setup time out on a loaded machine. E2E_WORKERS overrides.
  workers: Number(process.env.E2E_WORKERS) || 2,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? "github" : [["list"], ["html", { open: "never" }]],
  // A cold `next dev` compiles each route and server action on first use; with three projects
  // running at once that can take longer than the default 5 s per assertion.
  expect: { timeout: 10_000 },
  use: {
    baseURL: devURL,
    headless: true,
    trace: "retain-on-failure",
    // A guest who chose Spanish: the shared Settings default cannot change what a test sees.
    storageState: guestSpanish,
  },
  projects: [
    {
      name: "desktop",
      testIgnore: [
        "helpers/**",
        "global-setup.ts",
        timelineSpec,
        crmModulesSpec,
        inventoryModulesSpec,
        layoutSmokeSpec,
        imageUploadsSpec,
      ],
      use: desktop,
    },
    // Phone and tablet: a layout-and-smoke pass of every main screen (layout-smoke.spec.ts), plus
    // the few flows that exist only on narrow or touch screens, tagged @mobile / @tablet in their
    // specs (process rule R9). Full flows run on the desktop.
    {
      name: "mobile",
      testIgnore: [
        "helpers/**",
        "global-setup.ts",
        timelineSpec,
        crmModulesSpec,
        inventoryModulesSpec,
      ],
      grep: /@mobile/,
      use: mobile,
    },
    {
      // Drawer mode of the shell (below 1024 px) on a tablet-sized screen (docs/design.md 8.1).
      name: "tablet",
      testIgnore: [
        "helpers/**",
        "global-setup.ts",
        timelineSpec,
        crmModulesSpec,
        inventoryModulesSpec,
      ],
      grep: /@tablet/,
      use: tablet,
    },
    {
      name: "prod",
      testMatch: [
        "security-headers.spec.ts",
        "client-bundle.spec.ts",
        "users-csp.spec.ts",
        "settings-csp.spec.ts",
        "shell-csp.spec.ts",
        "audit-csp.spec.ts",
        "timeline-csp.spec.ts",
        "crm-csp.spec.ts",
        "inventory-csp.spec.ts",
        "bulk-editor-csp.spec.ts",
        "sales-csp.spec.ts",
        "invoicing-csp.spec.ts",
        "rest-docs-csp.spec.ts",
        // The board's moves, focus and undo against a build too: their timing differs from dev.
        "crm-pipeline.spec.ts",
        // Forms against a build too: saving, the refresh after it and where the focus ends up
        // depend on timing that differs from next dev.
        "forms.spec.ts",
        imageUploadsSpec,
        // A database guard's refusal through REST: the build is where it once became a 500.
        "rest-errors.spec.ts",
      ],
      use: { ...desktop, baseURL: prodURL },
    },
    // Side panel (desktop), the "Actividad" tab and drawer bell (mobile, tablet): docs/design.md 11.3.
    {
      name: "timeline-desktop",
      testMatch: [timelineSpec],
      dependencies: ["desktop", "mobile", "tablet", "prod"],
      use: desktop,
    },
    {
      name: "timeline-mobile",
      testMatch: [timelineSpec],
      dependencies: ["timeline-desktop"],
      use: mobile,
    },
    {
      name: "timeline-tablet",
      testMatch: [timelineSpec],
      dependencies: ["timeline-mobile"],
      use: tablet,
    },
    {
      name: "crm-modules",
      testMatch: [crmModulesSpec],
      dependencies: ["timeline-tablet"],
      use: desktop,
    },
    {
      name: "inventory-modules",
      testMatch: [inventoryModulesSpec],
      dependencies: ["crm-modules"],
      use: desktop,
    },
  ],
  // Both servers start for every run, whatever projects are selected (a Playwright limit).
  // E2E_SKIP_PROD=1 leaves out the production build, for quick local runs of desktop/mobile.
  webServer: process.env.E2E_SKIP_PROD === "1" ? [devServer] : [devServer, prodServer],
});
