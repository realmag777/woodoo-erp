// Module crm (Contactos / CRM, SPEC): contacts (companies and people), pipeline stages, deals and
// activities. Everything plugs into the core through this manifest (DIRECTRICES 1.2, 1.8): the
// models (pages, filters, CSV, palette search, timeline and the generated access suite come from
// them), the menu, palette commands, record tabs, the Settings section of the pipeline stages,
// the domain events and the public API. The manifest is also read by the proxy (record paths), so
// whatever needs the database or React loads on first use.
import { defineModule } from "@/core/modules";

import { crmApi } from "./api";
import { crmEvents } from "./hooks";
import en from "./i18n/en.json";
import es from "./i18n/es.json";
import { crmModels } from "./models";

const events = () => import("./events");
const tabs = () => import("./ui/tabs");
const icon = (component: "Users" | "Handshake" | "CalendarCheck") => ({
  lazy: async () => ({ default: (await import("lucide-react"))[component] }),
});

export const crm = defineModule({
  id: "crm",
  name: "crm.module.name",
  version: "1.0.0",
  messages: { es, en },
  models: crmModels,
  hooks: ["palette.commands", "record.crm.contact.saved", "record.crm.deal.saved", ...crmEvents],
  slots: ["app.menu", "settings.sections", "record.crm.contact.tabs", "record.crm.deal.tabs"],
  webhookEvents: [...crmEvents],
  permissions: {
    // Managing the pipeline's stages (Settings > Pipeline stages), with write on crm.stage.
    capabilities: ["crm_pipeline"],
    defaults: { manager: { crm_pipeline: "write" } },
  },
  api: crmApi,
  register(ctx) {
    ctx.on("record.crm.contact.saved", async (saved, context) =>
      (await events()).onContactSaved(saved, context, ctx.emit),
    );
    ctx.on("record.crm.deal.saved", async (saved, context) =>
      (await events()).onDealSaved(saved, context, ctx.emit),
    );

    const menu = [
      { href: "/crm/contacts", label: "crm.menu.contacts", subject: "crm.contact", icon: "Users" },
      { href: "/crm/deals", label: "crm.menu.deals", subject: "crm.deal", icon: "Handshake" },
      {
        href: "/crm/activities",
        label: "crm.menu.activities",
        subject: "crm.activity",
        icon: "CalendarCheck",
      },
    ] as const;
    menu.forEach((item, index) =>
      ctx.registerSlot("app.menu", icon(item.icon), {
        priority: 20 + index,
        permission: { subject: item.subject, level: "read" },
        i18nKeys: [item.label],
        link: { href: item.href, label: item.label },
      }),
    );

    ctx.addFilter("palette.commands", (commands) => [
      ...commands,
      {
        id: "crm.new-contact",
        group: "actions",
        label: "crm.palette.newContact",
        permission: { subject: "crm.contact", level: "write" },
        run: { kind: "navigate", href: "/crm/contacts/new" },
      },
      {
        id: "crm.new-deal",
        group: "actions",
        label: "crm.palette.newDeal",
        permission: { subject: "crm.deal", level: "write" },
        run: { kind: "navigate", href: "/crm/deals/new" },
      },
      {
        id: "crm.new-activity",
        group: "actions",
        label: "crm.palette.newActivity",
        permission: { subject: "crm.activity", level: "write" },
        run: { kind: "navigate", href: "/crm/activities/new" },
      },
    ]);

    ctx.registerSlot(
      "record.crm.contact.tabs",
      { lazy: async () => ({ default: (await tabs()).ContactDealsTab }) },
      {
        priority: 10,
        permission: { subject: "crm.deal", level: "read" },
        i18nKeys: ["crm.tabs.deals"],
        tab: { id: "deals", label: "crm.tabs.deals" },
      },
    );
    ctx.registerSlot(
      "record.crm.contact.tabs",
      { lazy: async () => ({ default: (await tabs()).ContactActivitiesTab }) },
      {
        priority: 20,
        permission: { subject: "crm.activity", level: "read" },
        i18nKeys: ["crm.tabs.activities"],
        tab: { id: "activities", label: "crm.tabs.activities" },
      },
    );
    ctx.registerSlot(
      "record.crm.deal.tabs",
      { lazy: async () => ({ default: (await tabs()).DealActivitiesTab }) },
      {
        priority: 10,
        permission: { subject: "crm.activity", level: "read" },
        i18nKeys: ["crm.tabs.activities"],
        tab: { id: "activities", label: "crm.tabs.activities" },
      },
    );

    // Pipeline stages: write on the model and the capability (the pages check both again).
    ctx.registerSlot(
      "settings.sections",
      { lazy: () => import("./ui/settings-entry") },
      {
        priority: 65,
        permission: { subject: "crm_pipeline", level: "write" },
        i18nKeys: ["crm.settings.stages.title", "crm.settings.stages.description"],
      },
    );
  },
});
