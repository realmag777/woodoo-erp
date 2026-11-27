// Turning a module on or off from Settings > Modules in e2e specs. Each server bundle reads module
// states with a short cache (10 s, core/modules/postgres-state.ts): right after another spec
// changed a module, the page may still show the old state. The helper reloads until the switch
// shows the state to change from, then changes it.
import { expect, type Page } from "@playwright/test";

import es from "../../messages/es.json";

const s = es.settings.modules;

export async function toggleModule(page: Page, name: string, enabled: boolean): Promise<void> {
  const control = page.getByRole("switch", { name: s.switch.replace("{name}", name) });
  await expect(async () => {
    await page.goto("/settings/modules");
    await expect(control).toHaveAttribute("aria-checked", enabled ? "false" : "true", {
      timeout: 2_000,
    });
  }).toPass({ timeout: 45_000, intervals: [1_000, 2_000, 3_000] });
  await control.click();
  if (!enabled) {
    const dialog = page.getByRole("dialog", { name: s.disableTitle.replace("{name}", name) });
    await dialog.getByRole("button", { name: s.disableConfirm.replace("{name}", name) }).click();
  }
  await expect(
    page.getByRole("dialog").filter({ hasText: enabled ? s.enabledDone : s.disabledDone }),
  ).toBeVisible();
  await expect(control).toHaveAttribute("aria-checked", enabled ? "true" : "false");
}
