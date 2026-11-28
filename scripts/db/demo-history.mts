// The demo's history of operations (stage 9), made the way people and their AI make them: through
// the engine, as the demo users and as two access keys of theirs, so the audit log, the record
// timelines, the bulk history and the dashboard's "Recent operations" show every kind of actor.
//   1. Lucía (admin) adds the custom field "Canal de captación" to contacts;
//   2. three notes with @mentions (each mentioned person gets a notification);
//   3. Carmen (sales) moves a deal to the next stage;
//   4. Lucía's AI client (MCP key "Claude de Lucía", actor `agent`) fills the field in for twelve
//      customers in one bulk change;
//   5. the AI raises the paint prices by 5 % in bulk, and Javier (manager) undoes it;
//   6. the online shop (REST key "Tienda online" of Carmen, actor `integration`) creates a customer.
// The newest ones (the dashboard shows five) are the agent's, the undo and the integration's.
// Both keys are revoked at the end: nobody knows their secret (never stored, never printed), and
// the history keeps their names. Run by scripts/db/module-seeds.mts after the module seeds. Once
// only: when the custom field exists the history is there (a run that died half-way is redone with
// `npm run db:reset`). Spanish text; the people are the demo users.
import type { Actor } from "@/core/db";
import type { Engine } from "@/core/engine";
import { createKey, revokeKey } from "@/core/keys/service";
import { logger } from "@/core/logger";

/** The demo users as the seed knows them: e-mail → id and display name. */
export type DemoPeople = ReadonlyMap<string, { readonly id: string; readonly name: string }>;

const FIELD_KEY = "canal";
/** A record of the crm seed (contacts and deals share the id pattern). */
const crm = (n: number) => `6a1f1000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const stage = (n: number) => `6a1f0000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const PAINT_CATEGORY = "7b2f0000-0000-4000-8000-000000000005";
const NUTS = "7b3f0000-0000-4000-8000-000000000024";

/** The channel per customer (contact number of the crm seed). */
const channels: readonly (readonly [number, string])[] = [
  [1, "recomendacion"],
  [2, "feria"],
  [3, "web"],
  [4, "recomendacion"],
  [5, "feria"],
  [6, "tienda"],
  [7, "web"],
  [9, "tienda"],
  [10, "web"],
  [11, "tienda"],
  [17, "tienda"],
  [18, "tienda"],
];

const human = (userId: string): Actor => ({ kind: "human", userId });

/** Previews and applies a change set; the operation id. */
async function change(
  engine: Engine,
  actor: Actor,
  input: Parameters<Engine["changes"]["preview"]>[1],
): Promise<string> {
  const preview = await engine.changes.preview(actor, input);
  if (!preview.token) throw new Error(`demo history: nothing to apply on ${input.subject}`);
  const result = await engine.changes.apply(actor, preview.token, preview.count);
  if (result.status !== "applied")
    throw new Error(`demo history: ${input.subject} ${result.status}`);
  return result.operationId;
}

export async function seedDemoHistory(engine: Engine, people: DemoPeople): Promise<void> {
  const person = (email: string) => {
    const found = people.get(email);
    if (!found) throw new Error(`demo history: no demo user ${email}`);
    return found;
  };
  const lucia = person("admin@woodoo.test");
  const javier = person("manager@woodoo.test");
  const carmen = person("ventas@woodoo.test");
  const pablo = person("almacen@woodoo.test");
  const admin = human(lucia.id);

  const existing = await engine.customFields.list(admin, "crm.contact");
  if (existing.some((field) => field.key === FIELD_KEY)) {
    logger.info("demo history already seeded");
    return;
  }

  // 1. The custom field, by hand in Settings.
  const field = await engine.customFields.previewCreate(admin, {
    subject: "crm.contact",
    key: FIELD_KEY,
    type: "choice",
    labels: { es: "Canal de captación", en: "Acquisition channel" },
    help: {
      es: "Cómo nos conoció el cliente.",
      en: "How the customer found us.",
    },
    options: [
      { value: "tienda", labels: { es: "Tienda", en: "Shop" } },
      { value: "web", labels: { es: "Web", en: "Website" } },
      { value: "recomendacion", labels: { es: "Recomendación", en: "Referral" } },
      { value: "feria", labels: { es: "Feria", en: "Trade fair" } },
    ],
    showInList: true,
  });
  if (!field.token) throw new Error("demo history: the custom field preview has no token");
  await engine.customFields.apply(admin, field.token, field.count);

  // 2. Notes with @mentions.
  const notes = [
    {
      author: javier,
      subject: "crm.deal",
      recordId: crm(48),
      body: `@${carmen.name} el cliente pide un 5 % de descuento por volumen. ¿Lo valoramos antes de enviar la propuesta?`,
      mentions: [carmen],
    },
    {
      author: carmen,
      subject: "crm.contact",
      recordId: crm(1),
      body: `@${lucia.name} la factura de octubre sigue sin pagar. He llamado a Ana y dicen que la pagan la semana que viene.`,
      mentions: [lucia],
    },
    {
      author: lucia,
      subject: "inventory.product",
      recordId: NUTS,
      body: `@${pablo.name} quedan pocas tuercas M8; pide otra caja al proveedor antes del viernes, por favor.`,
      mentions: [pablo],
    },
  ];
  for (const note of notes) {
    await engine.timeline.createNote(human(note.author.id), {
      subject: note.subject,
      recordId: note.recordId,
      body: note.body,
      mentions: note.mentions.map((mentioned) => ({ id: mentioned.id, name: mentioned.name })),
    });
  }

  // 3. Carmen moves a deal on the board: Nuevo → Calificado.
  await engine.records.save(human(carmen.id), "crm.deal", {
    id: crm(41),
    values: { stage: stage(2), probability: 40 },
  });

  // 4. Lucía's AI client fills it in, in one bulk change.
  const mcp = await createKey(admin, "mcp", "Claude de Lucía", {
    models: { "crm.contact": "write", "inventory.product": "write" },
    capabilities: { bulk: true },
  });
  const agent: Actor = {
    kind: "agent",
    userId: lucia.id,
    keyId: mcp.key.id,
    keyName: mcp.key.name,
  };
  await change(engine, agent, {
    subject: "crm.contact",
    kind: "bulk",
    summary: { key: "views.bulk.summary", fields: [FIELD_KEY] },
    items: channels.map(([n, value]) => ({
      op: "update",
      id: crm(n),
      patch: { [FIELD_KEY]: value },
    })),
  });

  // 5. The AI raises the paint prices by 5 %; Javier undoes it.
  const paint = await engine.data.matching(
    agent,
    "inventory.product",
    { query: { filters: [{ field: "category", operator: "in", values: [PAINT_CATEGORY] }] } },
    100,
  );
  const raise = await change(engine, agent, {
    subject: "inventory.product",
    kind: "bulk",
    summary: { key: "views.bulk.summary", fields: ["sale_price"] },
    unchangedOnly: true,
    items: paint.rows.map((row) => ({
      op: "update",
      id: row.id,
      patch: { sale_price: Math.round(Number(row.values.sale_price) * 1.05) },
    })),
  });
  const undo = await engine.changes.previewUndo(human(javier.id), raise);
  if (!undo.token) throw new Error("demo history: the undo preview has no token");
  await engine.changes.apply(human(javier.id), undo.token, undo.count);

  // 6. The online shop creates a customer over REST.
  const rest = await createKey(human(carmen.id), "rest", "Tienda online", {
    models: { "crm.contact": "write" },
  });
  const shop: Actor = {
    kind: "integration",
    userId: carmen.id,
    keyId: rest.key.id,
    keyName: rest.key.name,
  };
  await engine.records.save(shop, "crm.contact", {
    values: {
      kind: "person",
      name: "Irene Soler Climent",
      emails: ["irene.soler@correo.test"],
      phones: ["+34 600 000 120"],
      street: "Calle de Doctor Sumsi 9",
      postal_code: "46005",
      city: "Valencia",
      province: "Valencia",
      country: "España",
      tags: ["web"],
      [FIELD_KEY]: "web",
    },
  });

  // Nobody knows the keys' secrets: revoked, their names stay in the history.
  await revokeKey(admin, mcp.key.id);
  await revokeKey(human(carmen.id), rest.key.id);
  logger.info("demo history seeded");
}
