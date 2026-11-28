// The README screenshots (docs/screenshots/*.png): key screens of the demo company, taken headless
// with Playwright's Chromium as the demo admin. Run against a freshly reset demo with the app
// serving on 127.0.0.1 (`npm run db:reset`, `npm run build && npm run start`, then
// `npm run screenshots`); SCREENSHOTS_URL points elsewhere (default http://127.0.0.1:3300). The
// password comes from the seed file, never from the command line, and is never printed. Viewport
// shots only (not full pages), so each file stays well under 300 KB.
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { chromium, type Page } from "@playwright/test";

const root = join(import.meta.dirname, "..");
const out = join(root, "docs", "screenshots");
const base = process.env.SCREENSHOTS_URL ?? "http://127.0.0.1:3300";
const seed = JSON.parse(readFileSync(join(root, "supabase", "seed-users.json"), "utf8")) as {
  password: string;
};

// Fixed ids of the demo seed (modules/*/seed.mts, modules/*/demo-seed.mts).
const ORDER_TURIA = "5a1f0000-0000-4000-8000-000000000009";
const INVOICE_LEVANTE = "6c1f0000-0000-4000-8000-000000000005";

interface Shot {
  readonly file: string;
  readonly path: string;
  readonly theme?: "light" | "dark";
  readonly mobile?: boolean;
}

const shots: readonly Shot[] = [
  { file: "dashboard-light.png", path: "/" },
  { file: "dashboard-dark.png", path: "/", theme: "dark" },
  { file: "contacts.png", path: "/crm/contacts" },
  { file: "pipeline.png", path: "/crm/pipeline" },
  { file: "bulk-editor.png", path: "/inventory/bulk-editor" },
  { file: "order.png", path: `/sales/orders/${ORDER_TURIA}?tab=lines` },
  { file: "invoice.png", path: `/invoicing/invoices/${INVOICE_LEVANTE}` },
  { file: "mcp-keys.png", path: "/settings/access-keys?type=mcp" },
  { file: "audit-agents.png", path: "/settings/audit?f[actor][in]=agent&f[actor][in]=integration" },
  { file: "mobile-dashboard.png", path: "/", mobile: true },
];

async function signIn(page: Page): Promise<void> {
  await page.goto(`${base}/login`);
  // Required fields show "*" after the label (core/ui forms).
  await page.getByLabel(/^Correo electrónico\s*\*?$/).fill("admin@woodoo.test");
  await page.getByLabel(/^Contraseña\s*\*?$/).fill(seed.password);
  await page.getByRole("button", { name: /^Entrar$/ }).click();
  await page.waitForURL(`${base}/`);
}

const browser = await chromium.launch({ headless: true });
try {
  // One sign-in for every shot (sign-ins are rate limited): its session cookies are reused.
  const first = await browser.newContext();
  await signIn(await first.newPage());
  const session = await first.storageState();
  await first.close();
  for (const shot of shots) {
    const context = await browser.newContext({
      storageState: session,
      viewport: shot.mobile ? { width: 360, height: 740 } : { width: 1280, height: 800 },
      deviceScaleFactor: shot.mobile ? 2 : 1,
      colorScheme: shot.theme ?? "light",
      locale: "es-ES",
    });
    const host = new URL(base).hostname;
    await context.addCookies([
      { name: "woodoo_theme", value: shot.theme ?? "light", domain: host, path: "/" },
      { name: "woodoo_locale", value: "es", domain: host, path: "/" },
    ]);
    const page = await context.newPage();
    await page.goto(`${base}${shot.path}`);
    await page.waitForLoadState("networkidle");
    // Streaming widgets and lists: wait until no skeleton is left.
    await page.waitForFunction(() => document.querySelectorAll("[aria-busy='true']").length === 0, {
      timeout: 15_000,
    });
    const file = join(out, shot.file);
    await page.screenshot({ path: file });
    console.log(`${shot.file}\t${Math.round(statSync(file).size / 1024)} KB`);
    await context.close();
  }
} finally {
  await browser.close();
}
