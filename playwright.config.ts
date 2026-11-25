import { defineConfig, devices } from "@playwright/test";

import { guestSpanish } from "./e2e/helpers/guest-language";

const devURL = "http://127.0.0.1:3300";
// Production build for the CSP checks: `next dev` allows inline styles, a build does not
// (docs/design.md section 4.2), so only a build catches a library that injects <style>.
const prodURL = "http://127.0.0.1:3301";

const desktop = { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 } };

const devServer = {
  command: "npm run dev",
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
  testIgnore: "helpers/**",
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
    { name: "desktop", use: desktop },
    {
      name: "mobile",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 360, height: 740 },
        isMobile: true,
        hasTouch: true,
        deviceScaleFactor: 2,
      },
    },
    {
      // Drawer mode of the shell (below 1024 px) on a tablet-sized screen (docs/design.md 8.1),
      // and the audit page and forms in it.
      name: "tablet",
      testMatch: ["shell.spec.ts", "audit.spec.ts", "forms.spec.ts"],
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 800, height: 1024 },
        hasTouch: true,
      },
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
      ],
      use: { ...desktop, baseURL: prodURL },
    },
  ],
  // Both servers start for every run, whatever projects are selected (a Playwright limit).
  // E2E_SKIP_PROD=1 leaves out the production build, for quick local runs of desktop/mobile.
  webServer: process.env.E2E_SKIP_PROD === "1" ? [devServer] : [devServer, prodServer],
});
