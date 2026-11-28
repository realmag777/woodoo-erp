// Minimal seed of the crm module for its own tests and for trying it out (DIRECTRICES 8.3): three
// companies, three people, five deals across the stages and four activities assigned to demo
// users. Spanish data (fictional: `.test` e-mail domains, +34 600 000 1xx numbers), amounts in EUR
// (integer cents). The full demo (stage 9) follows it:
// ./demo-seed.mts, run at the end of `seed`.
// Idempotent: fixed ids, `on conflict do nothing`. Run by `npm run db:seed-modules` inside its
// system transaction (scripts/db/module-seeds.mts); the pipeline stages come from the migration.
import type { Tx } from "@/core/db";

import { seedDemo } from "./demo-seed.mts";

/** What the seed script hands over: the demo users' ids by e-mail. */
export interface SeedContext {
  readonly users: ReadonlyMap<string, string>;
}

const id = (n: number) => `6a1f1000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const stage = (n: number) => `6a1f0000-0000-4000-8000-${String(n).padStart(12, "0")}`;

export const seedIds = {
  levante: id(1),
  ruiz: id(2),
  marAzul: id(3),
  ana: id(11),
  jorge: id(12),
  marta: id(13),
  dealReforma: id(21),
  dealHerramientas: id(22),
  dealCocina: id(23),
  dealMantenimiento: id(24),
  dealPintura: id(25),
} as const;

export async function seed(tx: Tx, { users }: SeedContext): Promise<void> {
  const sales = users.get("ventas@woodoo.test") ?? null;
  const manager = users.get("manager@woodoo.test") ?? null;
  const admin = users.get("admin@woodoo.test") ?? null;

  const companies = [
    [
      seedIds.levante,
      "Construcciones Levante S.L.",
      "B46123451",
      "Calle de Colón 12",
      "46004",
      "Valencia",
      "Valencia",
      ["info@construccioneslevante.test"],
      ["+34 600 000 101"],
      ["constructora"],
    ],
    [
      seedIds.ruiz,
      "Talleres Ruiz S.L.",
      "B03123452",
      "Polígono Las Atalayas, nave 7",
      "03114",
      "Alicante",
      "Alicante",
      ["taller@talleresruiz.test"],
      ["+34 600 000 102"],
      ["taller", "recurrente"],
    ],
    [
      seedIds.marAzul,
      "Hotel Mar Azul S.L.",
      "B46234563",
      "Paseo Marítimo 45",
      "46730",
      "Gandía",
      "Valencia",
      ["compras@hotelmarazul.test"],
      ["+34 600 000 103"],
      ["hostelería"],
    ],
  ] as const;
  for (const [
    contactId,
    name,
    taxId,
    street,
    postal,
    city,
    province,
    emails,
    phones,
    tags,
  ] of companies) {
    await tx`
      insert into app.crm_contacts
        (id, kind, name, tax_id, street, postal_code, city, province, country, emails, phones, tags, owner_id)
      values (${contactId}::uuid, 'company', ${name}, ${taxId}, ${street}, ${postal}, ${city},
        ${province}, 'España', ${[...emails]}, ${[...phones]}, ${[...tags]}, ${sales}::uuid)
      on conflict (id) do nothing
    `;
  }

  const people = [
    [
      seedIds.ana,
      "Ana Martínez",
      seedIds.levante,
      "48123456G",
      ["ana.martinez@construccioneslevante.test"],
      ["+34 600 000 104"],
    ],
    [
      seedIds.jorge,
      "Jorge Sánchez",
      seedIds.ruiz,
      null,
      ["jorge@talleresruiz.test"],
      ["+34 600 000 105"],
    ],
    [
      seedIds.marta,
      "Marta López",
      seedIds.marAzul,
      "20345678Q",
      ["marta.lopez@hotelmarazul.test"],
      [],
    ],
  ] as const;
  for (const [contactId, name, company, taxId, emails, phones] of people) {
    await tx`
      insert into app.crm_contacts (id, kind, name, company_id, tax_id, emails, phones, owner_id)
      values (${contactId}::uuid, 'person', ${name}, ${company}::uuid, ${taxId}, ${[...emails]},
        ${[...phones]}, ${sales}::uuid)
      on conflict (id) do nothing
    `;
  }

  // Stages of the migration: 1 Nuevo, 2 Calificado, 3 Propuesta, 4 Ganado, 5 Perdido.
  const deals = [
    [
      seedIds.dealReforma,
      "Reforma de oficinas",
      seedIds.levante,
      stage(1),
      1_240_000,
      30,
      null,
      sales,
    ],
    [
      seedIds.dealHerramientas,
      "Suministro de herramientas 2027",
      seedIds.ruiz,
      stage(2),
      810_000,
      50,
      null,
      sales,
    ],
    [
      seedIds.dealCocina,
      "Equipamiento de cocina",
      seedIds.marAzul,
      stage(3),
      2_100_000,
      70,
      null,
      manager,
    ],
    [
      seedIds.dealMantenimiento,
      "Mantenimiento anual",
      seedIds.ruiz,
      stage(4),
      450_000,
      100,
      null,
      sales,
    ],
    [
      seedIds.dealPintura,
      "Pedido de pintura",
      seedIds.levante,
      stage(5),
      230_000,
      0,
      "Precio más alto que la competencia",
      manager,
    ],
  ] as const;
  for (const [dealId, title, contact, stageId, value, probability, lostReason, owner] of deals) {
    await tx`
      insert into app.crm_deals
        (id, title, contact_id, stage_id, expected_value, expected_close, probability, lost_reason, owner_id)
      values (${dealId}::uuid, ${title}, ${contact}::uuid, ${stageId}::uuid, ${value},
        (now() + interval '30 days')::date, ${probability}, ${lostReason}, ${owner}::uuid)
      on conflict (id) do nothing
    `;
  }

  // Due dates relative to the first seed: one overdue, one today, two upcoming.
  const activities = [
    [
      id(31),
      "call",
      "Llamar a Ana para revisar el presupuesto",
      "-1 day",
      sales,
      seedIds.ana,
      seedIds.dealReforma,
    ],
    [
      id(32),
      "meeting",
      "Visita a las instalaciones de Talleres Ruiz",
      "0 days",
      sales,
      seedIds.ruiz,
      seedIds.dealHerramientas,
    ],
    [
      id(33),
      "task",
      "Preparar la propuesta de la cocina",
      "3 days",
      manager,
      seedIds.marAzul,
      seedIds.dealCocina,
    ],
    [
      id(34),
      "reminder",
      "Renovar el contrato de mantenimiento",
      "20 days",
      admin,
      seedIds.ruiz,
      seedIds.dealMantenimiento,
    ],
  ] as const;
  for (const [activityId, kind, title, offset, assignee, contact, deal] of activities) {
    if (!assignee) continue;
    await tx`
      insert into app.crm_activities (id, kind, title, due_at, assigned_to, contact_id, deal_id)
      values (${activityId}::uuid, ${kind}, ${title},
        date_trunc('day', now()) + ${offset}::interval + interval '10 hours',
        ${assignee}::uuid, ${contact}::uuid, ${deal}::uuid)
      on conflict (id) do nothing
    `;
  }

  await seedDemo(tx, { users });
}
