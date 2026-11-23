import { defineConfig, devices } from "@playwright/test";

const devURL = "http://127.0.0.1:3300";
// Production build for the CSP checks: `next dev` allows inline styles, a build does not
// (docs/design.md section 4.2), so only a build catches a library that injects <style>.
const prodURL = "http://127.0.0.1:3301";

const desktop = { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 } };

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  // Two browsers at a time: more made page setup time out on a loaded machine. E2E_WORKERS overrides.
  workers: Number(process.env.E2E_WORKERS) || 2,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? "github" : [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: devURL,
    headless: true,
    trace: "retain-on-failure",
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
      name: "prod",
      testMatch: "security-headers.spec.ts",
      use: { ...desktop, baseURL: prodURL },
    },
  ],
  // Both servers start for every run, whatever projects are selected (a Playwright limit).
  webServer: [
    {
      command: "npm run dev",
      url: devURL,
      reuseExistingServer: true,
      timeout: 300_000, // first dev compile can be slow
    },
    {
      // Always a fresh build, so the run tests the current code.
      command: "npm run build && npx --no-install next start -H 127.0.0.1 -p 3301",
      url: prodURL,
      reuseExistingServer: false,
      timeout: 600_000,
    },
  ],
});
