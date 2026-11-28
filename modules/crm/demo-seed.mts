// The full demo of the crm module (stage 9), run after the minimal seed (./seed.mts), whose names,
// ids and numbers the tests rely on: fourteen more customers of Ferretería Albaida (twenty in
// all, companies and people), eleven more deals (sixteen, in every stage) and activities for every
// demo user who works with activities — the warehouse role does not read them, so it gets none.
// All fictional: the tax ids only pass the checksum, every e-mail domain is `.test` (reserved) and
// every phone number is +34 600 000 1xx. Idempotent: fixed ids, `on conflict do nothing`; due and close dates are relative to
// the first seed.
import type { Tx } from "@/core/db";

/** What the seed script hands over: the demo users' ids by e-mail. */
interface SeedContext {
  readonly users: ReadonlyMap<string, string>;
}

const id = (n: number) => `6a1f1000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const stage = (n: number) => `6a1f0000-0000-4000-8000-${String(n).padStart(12, "0")}`;

export const demoIds = {
  turia: id(4),
  belda: id(5),
  palmeras: id(6),
  huerta: id(7),
  sagunto: id(8),
  raco: id(9),
  costaBlanca: id(10),
  santaBarbara: id(14),
  laura: id(15),
  sergio: id(16),
  rosa: id(17),
  vicente: id(18),
  pilar: id(19),
  andres: id(20),
  dealCarpinteria: id(41),
  dealComunidad: id(42),
  dealVivero: id(43),
  dealSagunto: id(44),
  dealRaco: id(45),
  dealInmobiliaria: id(46),
  dealColegio: id(47),
  dealTuria: id(48),
  dealRosa: id(49),
  dealVicente: id(50),
  dealAndres: id(51),
} as const;

/** Construcciones Levante S.L. of the minimal seed. */
const LEVANTE = id(1);

interface ContactSeed {
  readonly id: string;
  readonly kind: "company" | "person";
  readonly name: string;
  readonly company?: string;
  readonly taxId: string | null;
  readonly address?: readonly [street: string, postal: string, city: string, province: string];
  readonly emails: readonly string[];
  readonly phones: readonly string[];
  readonly tags: readonly string[];
}

// Companies first: people point at them.
const contacts: readonly ContactSeed[] = [
  {
    id: demoIds.turia,
    kind: "company",
    name: "Reformas Turia S.L.",
    taxId: "B46345674",
    address: ["Calle de Cuba 18", "46006", "Valencia", "Valencia"],
    emails: ["obras@reformasturia.test"],
    phones: ["+34 600 000 106"],
    tags: ["reformas", "recurrente"],
  },
  {
    id: demoIds.belda,
    kind: "company",
    name: "Carpintería Hermanos Belda S.L.",
    taxId: "B46456786",
    address: ["Polígono Tisneres, calle 3, nave 12", "46600", "Alzira", "Valencia"],
    emails: ["pedidos@carpinteriabelda.test"],
    phones: ["+34 600 000 107"],
    tags: ["carpintería"],
  },
  {
    id: demoIds.palmeras,
    kind: "company",
    name: "Comunidad de Propietarios Residencial Las Palmeras",
    taxId: "H46567897",
    address: ["Avenida al Vedat 101", "46900", "Torrent", "Valencia"],
    emails: ["administracion@residenciallaspalmeras.test"],
    phones: ["+34 600 000 108"],
    tags: ["comunidad"],
  },
  {
    id: demoIds.huerta,
    kind: "company",
    name: "Viveros La Huerta S.L.",
    taxId: "B46678900",
    address: ["Camino de Moncada 40", "46980", "Paterna", "Valencia"],
    emails: ["hola@viveroslahuerta.test"],
    phones: ["+34 600 000 109"],
    tags: ["jardinería"],
  },
  {
    id: demoIds.sagunto,
    kind: "company",
    name: "Instalaciones Eléctricas Sagunto S.L.",
    taxId: "B46789012",
    address: ["Avenida del Mediterráneo 77", "46520", "Puerto de Sagunto", "Valencia"],
    emails: ["oficina@ielsagunto.test"],
    phones: ["+34 600 000 110"],
    tags: ["instalador"],
  },
  {
    id: demoIds.raco,
    kind: "company",
    name: "Bar Restaurante El Racó S.L.",
    taxId: "B46890125",
    address: ["Plaza del Mercado 3", "46800", "Xàtiva", "Valencia"],
    emails: ["elraco@elracoxativa.test"],
    phones: ["+34 600 000 111"],
    tags: ["hostelería"],
  },
  {
    id: demoIds.costaBlanca,
    kind: "company",
    name: "Inmobiliaria Costa Blanca S.L.",
    taxId: "B03901238",
    address: ["Avenida de Europa 210", "03503", "Benidorm", "Alicante"],
    emails: ["mantenimiento@inmocostablanca.test"],
    phones: ["+34 600 000 112"],
    tags: ["inmobiliaria"],
  },
  {
    id: demoIds.santaBarbara,
    kind: "company",
    name: "Colegio Santa Bárbara, Coop. V.",
    taxId: "F12012340",
    address: ["Calle Mayor 54", "12001", "Castellón de la Plana", "Castellón"],
    emails: ["secretaria@colegiosantabarbara.test"],
    phones: ["+34 600 000 113"],
    tags: ["educación"],
  },
  {
    id: demoIds.laura,
    kind: "person",
    name: "Laura Pérez Gil",
    company: demoIds.turia,
    taxId: null,
    emails: ["laura.perez@reformasturia.test"],
    phones: ["+34 600 000 114"],
    tags: [],
  },
  {
    id: demoIds.sergio,
    kind: "person",
    name: "Sergio Navarro Ibáñez",
    company: demoIds.belda,
    taxId: null,
    emails: ["sergio@carpinteriabelda.test"],
    phones: ["+34 600 000 115"],
    tags: [],
  },
  {
    id: demoIds.rosa,
    kind: "person",
    name: "Rosa Martí Ferrer",
    taxId: "73456789X",
    address: ["Calle de Sueca 25, 3.º", "46006", "Valencia", "Valencia"],
    emails: ["rosa.marti@correo.test"],
    phones: ["+34 600 000 116"],
    tags: ["particular"],
  },
  {
    id: demoIds.vicente,
    kind: "person",
    name: "Vicente Llorens Puig",
    taxId: "29567890X",
    address: ["Calle Ramón y Cajal 8", "46900", "Torrent", "Valencia"],
    emails: ["vllorens@correo.test"],
    phones: ["+34 600 000 117"],
    tags: ["particular", "recurrente"],
  },
  {
    id: demoIds.pilar,
    kind: "person",
    name: "Pilar Castro Vidal",
    company: demoIds.huerta,
    taxId: null,
    emails: ["pilar@viveroslahuerta.test"],
    phones: ["+34 600 000 118"],
    tags: [],
  },
  {
    id: demoIds.andres,
    kind: "person",
    name: "Andrés Sanz Mora",
    taxId: "19678901D",
    address: ["Avenida del Sur 14", "46920", "Mislata", "Valencia"],
    emails: ["andres.sanz@correo.test"],
    phones: ["+34 600 000 119"],
    tags: ["particular"],
  },
];

// Stages of the migration: 1 Nuevo, 2 Calificado, 3 Propuesta, 4 Ganado, 5 Perdido.
// [id, title, contact, stage, expected value (cents), probability (%), days to the expected close]
const deals = [
  [demoIds.dealCarpinteria, "Herrajes para cocinas a medida", demoIds.belda, 1, 380_000, 20, 45],
  [demoIds.dealComunidad, "Pintura de zonas comunes", demoIds.palmeras, 1, 1_650_000, 25, 60],
  [demoIds.dealVivero, "Riego por goteo para invernaderos", demoIds.huerta, 1, 540_000, 20, 40],
  [demoIds.dealSagunto, "Canaletas y cajas para obra nueva", demoIds.sagunto, 2, 960_000, 40, 35],
  [demoIds.dealRaco, "Mobiliario de terraza", demoIds.raco, 2, 420_000, 50, 25],
  [
    demoIds.dealInmobiliaria,
    "Mantenimiento de apartamentos",
    demoIds.costaBlanca,
    2,
    1_200_000,
    45,
    30,
  ],
  [
    demoIds.dealColegio,
    "Material del taller de tecnología",
    demoIds.santaBarbara,
    3,
    310_000,
    70,
    15,
  ],
  [demoIds.dealTuria, "Suministro para reforma integral", demoIds.turia, 3, 2_750_000, 65, 20],
  [demoIds.dealRosa, "Reforma del baño", demoIds.rosa, 4, 185_000, 100, -5],
  [demoIds.dealVicente, "Cerramiento de jardín", demoIds.vicente, 4, 236_000, 100, -12],
  [demoIds.dealAndres, "Armarios empotrados", demoIds.andres, 5, 290_000, 0, -8],
] as const;

export async function seedDemo(tx: Tx, { users }: SeedContext): Promise<void> {
  const sales = users.get("ventas@woodoo.test") ?? null;
  const manager = users.get("manager@woodoo.test") ?? null;
  const admin = users.get("admin@woodoo.test") ?? null;
  const readonly = users.get("lectura@woodoo.test") ?? null;

  for (const contact of contacts) {
    const [street, postal, city, province] = contact.address ?? [null, null, null, null];
    await tx`
      insert into app.crm_contacts
        (id, kind, name, company_id, tax_id, street, postal_code, city, province, country, emails,
         phones, tags, owner_id)
      values (${contact.id}::uuid, ${contact.kind}, ${contact.name},
        ${contact.company ?? null}::uuid, ${contact.taxId}, ${street}, ${postal}, ${city},
        ${province}, ${contact.address ? "España" : null}, ${[...contact.emails]},
        ${[...contact.phones]}, ${[...contact.tags]}, ${sales}::uuid)
      on conflict (id) do nothing
    `;
  }

  for (const [index, [dealId, title, contact, stageNo, value, probability, days]] of [
    ...deals.entries(),
  ]) {
    const owner = [sales, manager, sales, admin][index % 4] ?? null;
    await tx`
      insert into app.crm_deals
        (id, title, contact_id, stage_id, expected_value, expected_close, probability, lost_reason,
         owner_id)
      values (${dealId}::uuid, ${title}, ${contact}::uuid, ${stage(stageNo)}::uuid, ${value},
        (now() + make_interval(days => ${days}))::date, ${probability},
        ${stageNo === 5 ? "El cliente aplaza la obra al año que viene" : null}, ${owner}::uuid)
      on conflict (id) do nothing
    `;
  }

  // Due at 10:00, days from the first seed: an overdue one for everyone who has activities, so
  // "My overdue activities" is not empty on a fresh demo.
  const activities = [
    [
      61,
      "call",
      "Llamar a Sergio por los herrajes",
      -3,
      sales,
      demoIds.sergio,
      demoIds.dealCarpinteria,
    ],
    [
      62,
      "task",
      "Enviar el catálogo de riego a Viveros La Huerta",
      2,
      sales,
      demoIds.pilar,
      demoIds.dealVivero,
    ],
    [
      63,
      "meeting",
      "Reunión con la administración de Las Palmeras",
      5,
      sales,
      demoIds.palmeras,
      demoIds.dealComunidad,
    ],
    [
      64,
      "task",
      "Revisar los márgenes de la reforma integral",
      -2,
      manager,
      demoIds.turia,
      demoIds.dealTuria,
    ],
    [
      65,
      "call",
      "Confirmar plazos con Instalaciones Sagunto",
      1,
      manager,
      demoIds.sagunto,
      demoIds.dealSagunto,
    ],
    [
      66,
      "reminder",
      "Reclamar la factura vencida de Construcciones Levante",
      -4,
      admin,
      LEVANTE,
      null,
    ],
    [
      67,
      "meeting",
      "Presentar la propuesta al Colegio Santa Bárbara",
      7,
      admin,
      demoIds.santaBarbara,
      demoIds.dealColegio,
    ],
    [68, "task", "Comprobar los datos fiscales de los clientes nuevos", -1, readonly, null, null],
    [69, "reminder", "Repasar el informe mensual de ventas", 6, readonly, null, null],
  ] as const;
  for (const [n, kind, title, days, assignee, contact, deal] of activities) {
    if (!assignee) continue;
    await tx`
      insert into app.crm_activities (id, kind, title, due_at, assigned_to, contact_id, deal_id)
      values (${id(n)}::uuid, ${kind}, ${title},
        date_trunc('day', now()) + make_interval(days => ${days}) + interval '10 hours',
        ${assignee}::uuid, ${contact}::uuid, ${deal}::uuid)
      on conflict (id) do nothing
    `;
  }
}
