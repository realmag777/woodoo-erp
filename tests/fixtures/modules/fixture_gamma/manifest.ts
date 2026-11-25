import { defineModule } from "@/core/modules";

// A module added later: only the module list changes (DIRECTRICES 1.8).
function GammaMenuItem() {
  return null;
}

export const fixtureGamma = defineModule({
  id: "fixture_gamma",
  name: "fixture_gamma.module.name",
  version: "3.1.4",
  dependencies: ["fixture_beta"],
  hooks: ["fixture_alpha.greeting"],
  slots: ["app.menu"],
  register(ctx) {
    ctx.addFilter("fixture_alpha.greeting", (value) => `${value} +gamma`, 5);
    ctx.registerSlot("app.menu", GammaMenuItem, {
      priority: 1,
      i18nKeys: ["fixture_gamma.menu.items"],
      link: { href: "/fixture-gamma", label: "fixture_gamma.menu.items" },
    });
  },
});
