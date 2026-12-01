// Module crm (Contactos / CRM, SPEC): contacts (companies and people), pipeline stages, deals and
// activities. Everything plugs into the core through this manifest (DIRECTRICES 1.2, 1.8): the
// models (pages, filters, CSV, palette search, timeline and the generated access suite come from
// them), its own pages (the pipeline board, My activities), the menu, palette commands, record
// tabs, the dashboard widgets, the Settings section of the pipeline stages, the domain events and
// the public API. The manifest is also read by the proxy (record paths), so
// whatever needs the database or React loads on first use.
import { defineModule } from "@/core/modules";

import { crmApi } from "./api";
import { crmEvents } from "./hooks";
import en from "./i18n/en.json";
import es from "./i18n/es.json";
import { crmModels } from "./models";

const events = () => import("./events");
const tabs = () => import("./ui/tabs");
const widgets = () => import("./ui/widgets");
const icon = (component: "Users" | "SquareKanban" | "CalendarCheck") => ({
  lazy: async () => ({ default: (await import("lucide-react"))[component] }),
});

export const crm = defineModule({
  id: "crm",
  name: "crm.module.name",
  version: "1.0.0",
  messages: { es, en },
  models: crmModels,
  // Pages of its own (served by the app's generic module routes; 404 while the module is off).
  pages: [
    {
      path: "/crm/pipeline",
      title: "crm.pipeline.title",
      permission: { subject: "crm.deal", level: "read" },
      component: () => import("./ui/pipeline-page"),
    },
    {
      path: "/crm/activities/mine",
      title: "crm.mine.title",
      permission: { subject: "crm.activity", level: "read" },
      component: () => import("./ui/my-activities-page"),
    },
  ],
  hooks: ["palette.commands", "record.crm.contact.saved", "record.crm.deal.saved", ...crmEvents],
  slots: [
    "app.menu",
    "dashboard.widgets",
    "settings.sections",
    "record.crm.contact.actions",
    "record.crm.contact.tabs",
    "record.crm.deal.tabs",
    "record.crm.activity.actions",
    "list.crm.activity.columns",
  ],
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
      // The board; the deals' list is a link on it.
      {
        href: "/crm/pipeline",
        label: "crm.menu.pipeline",
        subject: "crm.deal",
        icon: "SquareKanban",
      },
      // The person's own activities; the list of all is a link there.
      {
        href: "/crm/activities/mine",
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

    ctx.registerSlot(
      "dashboard.widgets",
      { lazy: async () => ({ default: (await widgets()).OpenDealsWidget }) },
      { priority: 12, permission: { subject: "crm.deal", level: "read" }, span: 3 },
    );
    ctx.registerSlot(
      "dashboard.widgets",
      { lazy: async () => ({ default: (await widgets()).MyOverdueWidget }) },
      { priority: 21, permission: { subject: "crm.activity", level: "read" }, span: 6 },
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
    // Call or write to the contact from its page (C16).
    ctx.registerSlot(
      "record.crm.contact.actions",
      { lazy: () => import("./ui/contact-links") },
      { priority: 10, permission: { subject: "crm.contact", level: "read" } },
    );
    // On an activity: overdue mark, its contact and the contact's phone (round 2, L05).
    ctx.registerSlot(
      "record.crm.activity.actions",
      { lazy: () => import("./ui/activity-links") },
      {
        priority: 10,
        permission: { subject: "crm.activity", level: "read" },
        i18nKeys: ["crm.activity.overdue", "crm.links.call"],
      },
    );
    // "Vencida" on activity rows: the list of all and the Activities tabs (round 2, L05/L06).
    ctx.registerSlot(
      "list.crm.activity.columns",
      { lazy: () => import("./ui/activity-overdue") },
      {
        priority: 10,
        permission: { subject: "crm.activity", level: "read" },
        i18nKeys: ["crm.activity.overdue", "crm.activity.overdueColumn"],
      },
    );
    // A company's people (C06): on companies only.
    ctx.registerSlot(
      "record.crm.contact.tabs",
      { lazy: async () => ({ default: (await tabs()).CompanyPeopleTab }) },
      {
        priority: 5,
        permission: { subject: "crm.contact", level: "read" },
        i18nKeys: ["crm.tabs.people"],
        tab: { id: "people", label: "crm.tabs.people", when: { field: "kind", equals: "company" } },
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
