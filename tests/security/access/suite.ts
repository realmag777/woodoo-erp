// The generated access-control suite (DIRECTRICES 14.1): for every registered model, every role
// and every action — list, get, create, update, delete, CSV export — the expectation comes from
// the model definition (its default levels, admin always `delete`, and which operations it
// offers); the outcome is observed through the services, directly in the database under RLS
// with the role's claims, and through the HTTP surface (CSV route, form server action). Adding a
// model adds its cases. Hand-written parts are only the seeding of models whose rows cannot be
// inserted generically (core.user needs an auth user; a module state, a module id; a role
// permission, a declared subject; an order, whose number the database assigns; an order line or
// an invoice line, whose tax rate is one of the company's; an invoice, whose reference the
// database assigns) and the update of models whose title is not free text. A
// required relation gets a record of its target, seeded the same generic way (a person for
// `core.user`: the admin test user, who reads every model).
import { randomUUID } from "node:crypto";

import { withActor, type Actor, type Tx } from "@/core/db";
import type { Engine } from "@/core/engine";
import { ident, join, sql } from "@/core/fields/sql";
import type { ResolvedField } from "@/core/fields/types";
import { runQuery } from "@/core/models/query";
import { canCreate, canDelete, canUpdate, idColumnOf } from "@/core/models/registry";
import type { ModelDefinition } from "@/core/models/types";
import { coreCapabilityDefaults, roles, type PermissionLevel, type Role } from "@/core/permissions";
import { asSystem, createTestUser, type TestUser } from "@/tests/helpers/db";
import { noteSharedChange } from "@/tests/helpers/shared-state";

export const actions = ["list", "get", "create", "update", "delete", "export"] as const;
export type Action = (typeof actions)[number];
export type Surface = "service" | "database" | "http" | "mcp" | "rest";

export interface Outcome {
  readonly model: string;
  readonly role: Role;
  readonly surface: Surface;
  readonly action: Action;
  readonly expected: boolean;
  readonly actual: boolean;
  /** What the case checks when the action alone does not say (e.g. the soft delete). */
  readonly detail?: string;
}

const rank: Record<PermissionLevel, number> = { none: 0, read: 1, write: 2, delete: 3 };

/** The default level of `role` on a model, as the permission sync writes it. */
export function defaultLevel(definition: ModelDefinition, role: Role): PermissionLevel {
  return role === "admin" ? "delete" : (definition.permissions?.[role] ?? "none");
}

/** What `role` may do on the model, from the definition alone. */
export function expectedAccess(definition: ModelDefinition, role: Role): Record<Action, boolean> {
  const level = rank[defaultLevel(definition, role)];
  return {
    list: level >= rank.read,
    get: level >= rank.read,
    export: level >= rank.read,
    create: level >= rank.write && canCreate(definition),
    // A model written only through its own service refuses the generic paths, admin included;
    // an append-only model (stock moves) is never updated by anyone.
    update: level >= rank.write && !definition.serviceWrites && canUpdate(definition),
    delete: level >= rank.delete && !definition.serviceWrites && canDelete(definition),
  };
}

/**
 * Roles that delete only the rows they made, a rule of the module's database guard the definition
 * cannot express (DIRECTRICES 14.1, hand-written): the sales team deletes its own draft invoices
 * (round 2). Their "delete" case runs on a row they created; the shared target row, made by the
 * suite, is refused to them in the database.
 */
export const ownRowsOnly: Readonly<Record<string, readonly Role[]>> = {
  "invoicing.invoice": ["sales"],
};

/**
 * What the database alone allows under RLS (no app-level operation flags). A soft delete — a
 * change of `deleted_at` inside an open operation — needs the delete level (the soft-delete guard
 * of every module table, app.enable_soft_delete_guard).
 */
export function expectedDatabase(definition: ModelDefinition, role: Role) {
  const level = rank[defaultLevel(definition, role)];
  return {
    read: level >= rank.read,
    create: level >= rank.write,
    // Append-only: no update policy and no update grant at all.
    update: level >= rank.write && canUpdate(definition),
    softDelete: level >= rank.delete && !(ownRowsOnly[definition.subject] ?? []).includes(role),
  };
}

// --- Sample data from the field types ----------------------------------------------------------

function sampleValue(field: ResolvedField, tag: string): unknown {
  switch (field.type) {
    case "text":
    case "longtext":
      return `Muestra ${tag}`.slice(0, field.max ?? 100);
    case "email":
      return `muestra-${tag}@woodoo.test`;
    case "phone":
      return "+34 600 000 000";
    case "number":
    case "percent":
      return field.min ?? 1;
    case "money":
      return field.min ?? 100;
    case "date":
      return "2026-01-01";
    case "datetime":
      return "2026-01-01T00:00:00Z";
    case "boolean":
      return true;
    case "choice":
      return field.options[0]?.value ?? null;
    case "multichoice":
      return field.options[0] ? [field.options[0].value] : [];
    case "tags":
      return ["a"];
    case "relation":
      return relationSamples.get(field.target) ?? null;
  }
}

/**
 * Removes what the suite wrote into module tables (their rows stay otherwise, unlike the fixture
 * model's table): rows whose title the suite gave — "Muestra …" (seeded and created), "Cambio …"
 * (service update), "Formulario …" (form update). Models that point at others go first. A system
 * job, like the seeding.
 */
export async function removeModuleRows(
  engine: Engine,
  definitions: readonly ModelDefinition[],
): Promise<void> {
  const modelsOfModules = definitions.filter(
    (definition) => !definition.subject.startsWith("core.") && definition.table.startsWith("app."),
  );
  const pointsAt = (from: ModelDefinition, to: ModelDefinition) =>
    from !== to &&
    engine.models
      .builtinFields(from.subject)
      .some((field) => field.type === "relation" && field.target === to.subject);
  // Dependents first: a model that points at another is removed before it.
  const ordered = [...modelsOfModules].sort((a, b) =>
    pointsAt(a, b) ? -1 : pointsAt(b, a) ? 1 : 0,
  );
  const remaining = [...ordered];
  for (let pass = 0; pass < ordered.length && remaining.length > 0; pass++) {
    for (const definition of [...remaining]) {
      const titleField = engine.models
        .builtinFields(definition.subject)
        .find((field) => field.key === definition.titleField) as ResolvedField;
      const title = ident(columnOf(titleField));
      try {
        await asSystem((tx) =>
          runQuery(
            tx as unknown as Tx,
            sql`delete from ${ident(definition.table)}
              where ${title} like 'Muestra %' or ${title} like 'Cambio %'
                or ${title} like 'Formulario %'`,
          ),
        );
        remaining.splice(remaining.indexOf(definition), 1);
      } catch {
        // Still referenced by a model not removed yet: the next pass.
      }
    }
  }
}

/** A record of each target of a required relation (see prepareRelationSamples), by subject. */
const relationSamples = new Map<string, string>();

/**
 * Seeds one record of every model a required relation points at (recursively, for targets with
 * required relations of their own), so sample values of every model are valid. People
 * (`core.user`) are `person`, an active admin.
 */
export async function prepareRelationSamples(
  engine: Engine,
  definitions: readonly ModelDefinition[],
  person: string,
): Promise<void> {
  relationSamples.set("core.user", person);
  const ensure = async (subject: string, path: readonly string[]): Promise<void> => {
    if (relationSamples.has(subject) || path.includes(subject)) return;
    const target = engine.models.get(subject);
    if (!target) return;
    for (const field of engine.models.builtinFields(subject)) {
      if (field.type === "relation" && field.required)
        await ensure(field.target, [...path, subject]);
    }
    // A model whose rows need more than an insert gets its sample from its seeder too.
    const seeder = seeders[subject];
    relationSamples.set(
      subject,
      seeder ? (await seeder()).id : await seedGeneric(engine, target, `rel-${subject}`),
    );
  };
  for (const definition of definitions) {
    for (const field of engine.models.builtinFields(definition.subject)) {
      if (field.type === "relation" && field.required) await ensure(field.target, []);
    }
  }
}

/** Valid values for a new record: every required writable field plus the title. */
export function sampleValues(engine: Engine, definition: ModelDefinition, tag: string) {
  const fields = engine.models.builtinFields(definition.subject);
  return Object.fromEntries(
    fields
      .filter((field) => field.writable && (field.required || field.key === definition.titleField))
      .map((field) => [field.key, sampleValue(field, tag)]),
  );
}

export interface ModelFixture {
  readonly definition: ModelDefinition;
  /** A record every reader may look for (the IDOR target). */
  readonly targetId: string;
  /** Per role, a record that role may try to delete. */
  readonly deletable: Readonly<Record<Role, string>>;
  /** Users created for core.user rows, removed by the caller. */
  readonly users: readonly TestUser[];
  /** Puts back what the suite changed in a row it did not create (the settings row). */
  readonly restore?: () => Promise<void>;
}

/** Seeds records of a model as a system job (generic insert of sample values). */
async function seedGeneric(
  engine: Engine,
  definition: ModelDefinition,
  tag: string,
): Promise<string> {
  const values = sampleValues(engine, definition, tag);
  const keys = Object.keys(values);
  const byKey = new Map(engine.models.builtinFields(definition.subject).map((f) => [f.key, f]));
  const row = await asSystem(async (tx) => {
    const [inserted] = await runQuery<{ id: string }>(
      tx as unknown as Tx,
      sql`insert into ${ident(definition.table)} (${join(
        keys.map((key) => sql`${ident(columnOf(byKey.get(key) as ResolvedField))}`),
        ", ",
      )})
        values (${join(
          keys.map((key) => writeParam(byKey.get(key) as ResolvedField, values[key])),
          ", ",
        )})
        returning ${ident(idColumnOf(definition))}::text as id`,
    );
    return inserted;
  });
  return (row as { id: string }).id;
}

function columnOf(field: ResolvedField): string {
  return field.storage.kind === "column" ? field.storage.column : field.key;
}

function writeParam(field: ResolvedField, value: unknown) {
  if (Array.isArray(value)) {
    return sql`array(select jsonb_array_elements_text(${JSON.stringify(value)}::text::jsonb))`;
  }
  return sql`${value as string | number | boolean | null}`;
}

interface Seeded {
  readonly id: string;
  readonly user?: TestUser;
  readonly restore?: () => Promise<void>;
}

/** A tag for the rows the suite seeds into core tables, removed by `restore`. */
const seedTag = `zz_acc_${randomUUID().replace(/-/g, "").slice(0, 8)}`;
let seedCount = 0;
const nextSeedName = () => `${seedTag}_${++seedCount}`;

/**
 * The update the suite asks of a model: its title for most; for models whose title is an
 * identity that never changes (a module id, a permission's subject), a field people do change.
 */
const updatePatches: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  "core.module_state": { enabled: false },
  "core.role_permission": { level: "read" },
  // The title of an order is its number, assigned by the database and never changed.
  "sales.order": { notes: "Cambio" },
  "sales.delivery": { notes: "Cambio" },
  // An invoice's reference is assigned by the database (its number once issued).
  "invoicing.invoice": { notes: "Cambio" },
};

/** The orders of the suite: every one is for the sample customer (seeded or created). */
async function removeSampleOrders(): Promise<void> {
  const customer = relationSamples.get("crm.contact");
  if (!customer) return;
  await asSystem(async (tx) => {
    await tx`delete from app.sales_delivery_lines where delivery_id in
      (select d.id from app.sales_deliveries d join app.sales_orders o on o.id = d.order_id
        where o.customer_id = ${customer}::uuid)`;
    await tx`delete from app.sales_deliveries where order_id in
      (select id from app.sales_orders where customer_id = ${customer}::uuid)`;
    await tx`delete from app.sales_order_lines where order_id in
      (select id from app.sales_orders where customer_id = ${customer}::uuid)`;
    await tx`delete from app.sales_orders where customer_id = ${customer}::uuid`;
  });
}

/** The invoices of the suite: every one is for the sample customer (seeded or created). */
async function removeSampleInvoices(): Promise<void> {
  const customer = relationSamples.get("crm.contact");
  if (!customer) return;
  await asSystem(async (tx) => {
    await tx`delete from app.invoicing_payments where invoice_id in
      (select id from app.invoicing_invoices where customer_id = ${customer}::uuid)`;
    await tx`delete from app.invoicing_invoice_lines where invoice_id in
      (select id from app.invoicing_invoices where customer_id = ${customer}::uuid)`;
    await tx`delete from app.invoicing_invoices where customer_id = ${customer}::uuid`;
  });
}

export function updatePatch(definition: ModelDefinition, role: Role): Record<string, unknown> {
  return {
    ...(updatePatches[definition.subject] ?? { [definition.titleField]: `Cambio ${role}` }),
  };
}

/** Whether the form submission changes the title (false: it sends `updatePatch` instead). */
export function formChangesTitle(definition: ModelDefinition): boolean {
  return !(definition.subject in updatePatches);
}

/** Models whose rows need more than an insert (hand-written, DIRECTRICES 14.1). */
const seeders: Readonly<Record<string, (owner?: string) => Promise<Seeded>>> = {
  "core.user": async () => {
    const user = await createTestUser("readonly");
    return { id: user.userId, user };
  },
  // The single settings row exists from the migration: every case uses it, and the company
  // name the update cases change is put back afterwards — noted first in the shared-state journal
  // (tests/helpers/shared-state.ts), so a run killed meanwhile is put right by the next one.
  "core.settings": async () => {
    const [row] = await asSystem(
      (tx) => tx<{ id: string; company_name: string }[]>`
        select id::text, company_name from app.core_settings where singleton
      `,
    );
    const { id, company_name: name } = row as { id: string; company_name: string };
    const forget = noteSharedChange({ kind: "settings", before: { company_name: name } });
    return {
      id,
      restore: async () => {
        await asSystem(
          (tx) => tx`update app.core_settings set company_name = ${name} where id = ${id}`,
        );
        forget();
      },
    };
  },
  // The state row of a module id no real module uses.
  "core.module_state": async () => {
    const [row] = await asSystem(
      (tx) => tx<{ id: string }[]>`
        insert into app.core_module_state (module_id, enabled)
        values (${nextSeedName()}, true)
        returning id::text
      `,
    );
    return {
      id: (row as { id: string }).id,
      restore: async () => {
        await asSystem(
          (tx) => tx`delete from app.core_module_state where module_id like ${`${seedTag}_%`}`,
        );
      },
    };
  },
  // An order gets its number from the database (not a free-text title): seeded for the sample
  // customer, and removed with every order the suite made for it.
  "sales.order": async () => {
    const [row] = await asSystem(
      (tx) => tx<{ id: string }[]>`
        insert into app.sales_orders (customer_id, notes)
        values (${relationSamples.get("crm.contact") ?? null}::uuid, ${`Muestra ${nextSeedName()}`})
        returning id::text
      `,
    );
    return { id: (row as { id: string }).id, restore: removeSampleOrders };
  },
  // A delivery note's order is set by the module's command only (serviceOnly): seeded for the
  // sample order, removed with it.
  "sales.delivery": async () => {
    const [row] = await asSystem(
      (tx) => tx<{ id: string }[]>`
        insert into app.sales_deliveries (order_id, notes)
        values (${relationSamples.get("sales.order") ?? null}::uuid, ${`Muestra ${nextSeedName()}`})
        returning id::text
      `,
    );
    return { id: (row as { id: string }).id, restore: removeSampleOrders };
  },
  // A line's tax rate is one of the company's (a sourced choice has no sample option).
  "sales.order_line": async () => {
    const [row] = await asSystem(
      (tx) => tx<{ id: string }[]>`
        insert into app.sales_order_lines
          (order_id, description, quantity, unit_price, tax_rate_id, tax_rate_bp, amount_net,
           amount_tax)
        values (${relationSamples.get("sales.order") ?? null}::uuid, ${`Muestra ${nextSeedName()}`},
          1, 100, 'iva21', 2100, 100, 21)
        returning id::text
      `,
    );
    return { id: (row as { id: string }).id, restore: removeSampleOrders };
  },
  // A draft invoice for the sample customer (its reference comes from the database), removed with
  // every invoice the suite made for that customer.
  // `owner`: made by that person (auth.uid() stamps created_by), for the roles of ownRowsOnly.
  "invoicing.invoice": async (owner) => {
    const [row] = await asSystem(async (tx) => {
      if (owner) {
        await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: owner })}, true)`;
      }
      return tx<{ id: string }[]>`
        insert into app.invoicing_invoices (customer_id, notes)
        values (${relationSamples.get("crm.contact") ?? null}::uuid, ${`Muestra ${nextSeedName()}`})
        returning id::text
      `;
    });
    return { id: (row as { id: string }).id, restore: removeSampleInvoices };
  },
  // A line's tax rate is one of the company's (a sourced choice has no sample option).
  "invoicing.invoice_line": async () => {
    const [row] = await asSystem(
      (tx) => tx<{ id: string }[]>`
        insert into app.invoicing_invoice_lines
          (invoice_id, description, quantity, unit_price, tax_rate_id, tax_rate_bp, amount_net,
           amount_tax)
        values (${relationSamples.get("invoicing.invoice") ?? null}::uuid,
          ${`Muestra ${nextSeedName()}`}, 1, 100, 'iva21', 2100, 100, 21)
        returning id::text
      `,
    );
    return { id: (row as { id: string }).id, restore: removeSampleInvoices };
  },
  // A payment of the sample invoice (a system write: the guard wants an issued invoice of people).
  "invoicing.payment": async () => {
    const [row] = await asSystem(
      (tx) => tx<{ id: string }[]>`
        insert into app.invoicing_payments (invoice_id, amount, method, reference)
        values (${relationSamples.get("invoicing.invoice") ?? null}::uuid, 100, 'transfer',
          ${`Muestra ${nextSeedName()}`})
        returning id::text
      `,
    );
    return { id: (row as { id: string }).id, restore: removeSampleInvoices };
  },
  // A role permission on a fixture subject, as the permission sync writes them.
  "core.role_permission": async () => {
    const subject = nextSeedName();
    const [row] = await asSystem(async (tx) => {
      await tx`insert into app.core_permission_subjects (subject, kind) values (${subject}, 'model')`;
      return tx<{ id: string }[]>`
        insert into app.core_role_permissions (role, subject, kind, level, source)
        values ('readonly', ${subject}, 'model', 'none', 'default')
        returning id::text
      `;
    });
    return {
      id: (row as { id: string }).id,
      restore: async () => {
        // The role rows go with their subject (cascade).
        await asSystem(
          (tx) => tx`delete from app.core_permission_subjects where subject like ${`${seedTag}_%`}`,
        );
      },
    };
  },
};

export async function prepareModel(
  engine: Engine,
  definition: ModelDefinition,
  /** The user id of each role, for the rows a role deletes only when it made them. */
  owners: Partial<Record<Role, string>> = {},
): Promise<ModelFixture> {
  const users: TestUser[] = [];
  // Every seeding's restore runs (each forgets its own journal note), last seeded first.
  const restores: (() => Promise<void>)[] = [];
  const seed = async (tag: string, owner?: string) => {
    const custom = seeders[definition.subject];
    if (custom) {
      const seeded = await custom(owner);
      if (seeded.user) users.push(seeded.user);
      if (seeded.restore) restores.unshift(seeded.restore);
      return seeded.id;
    }
    return seedGeneric(engine, definition, tag);
  };
  const targetId = await seed("objetivo");
  const deletable = {} as Record<Role, string>;
  const ownOnly = ownRowsOnly[definition.subject] ?? [];
  for (const role of roles) {
    deletable[role] = await seed(
      `borrar-${role}`,
      ownOnly.includes(role) ? owners[role] : undefined,
    );
  }
  const restore = async () => {
    for (const step of restores) await step();
  };
  return { definition, targetId, deletable, users, ...(restores.length > 0 ? { restore } : {}) };
}

// --- Database checks under RLS -------------------------------------------------------------------

class Rollback extends Error {}

/** Runs `fn` as the actor and rolls back whatever it wrote. */
async function attempt(actor: Actor, fn: (tx: Tx) => Promise<unknown>): Promise<unknown> {
  try {
    await withActor(actor, async (tx) => {
      await fn(tx);
      throw new Rollback();
    });
    return null;
  } catch (error) {
    return error instanceof Rollback ? null : error;
  }
}

const rlsRefusal = (error: unknown) =>
  error instanceof Error &&
  "code" in error &&
  (error as { code: string }).code === "42501" &&
  /row-level security|permission denied/.test(error.message);

export interface DatabaseObservation {
  readonly read: boolean;
  readonly create: boolean;
  readonly update: boolean;
  /** A hard DELETE removed the row (never expected: models soft-delete). */
  readonly hardDelete: boolean;
  /** Inside an open operation, a change of `deleted_at` went through (null: no soft delete). */
  readonly softDelete: boolean | null;
}

export async function observeDatabase(
  engine: Engine,
  fixture: ModelFixture,
  actor: Actor,
  role: Role,
): Promise<DatabaseObservation> {
  const { definition, targetId } = fixture;
  const table = ident(definition.table);
  const id = ident(idColumnOf(definition));
  const title = ident(
    columnOf(
      engine.models
        .builtinFields(definition.subject)
        .find((f) => f.key === definition.titleField) as ResolvedField,
    ),
  );

  const visible = await withActor(actor, (tx) =>
    runQuery<{ n: number }>(
      tx,
      sql`select count(*)::int as n from ${table} where ${id} = ${targetId}::uuid`,
    ),
  );

  // An update that RLS lets through reaches the audit trigger, which then wants an operation.
  let updatedRows = 0;
  const updateError = await attempt(actor, async (tx) => {
    const rows = await runQuery(
      tx,
      sql`update ${table} set ${title} = ${title} where ${id} = ${targetId}::uuid returning 1`,
    );
    updatedRows = rows.length;
  });
  const update = updatedRows > 0 || (updateError !== null && !rlsRefusal(updateError));

  // A row the table takes: required columns only the module's own actions write (serviceOnly,
  // a delivery note's order) are given too, so only RLS can refuse the insert.
  const values = {
    ...sampleValues(engine, definition, `rls-${role}`),
    ...Object.fromEntries(
      engine.models
        .builtinFields(definition.subject)
        .filter((field) => field.required && definition.fields[field.key]?.serviceOnly === true)
        .map((field) => [field.key, sampleValue(field, `rls-${role}`)]),
    ),
  };
  const byKey = new Map(engine.models.builtinFields(definition.subject).map((f) => [f.key, f]));
  const keys = Object.keys(values);
  const createError = await attempt(actor, (tx) =>
    runQuery(
      tx,
      sql`insert into ${table} (${join(
        keys.map((key) => sql`${ident(columnOf(byKey.get(key) as ResolvedField))}`),
        ", ",
      )})
        values (${join(
          keys.map((key) => writeParam(byKey.get(key) as ResolvedField, values[key])),
          ", ",
        )})`,
    ),
  );
  const create = !rlsRefusal(createError);

  await attempt(actor, (tx) =>
    runQuery(tx, sql`delete from ${table} where ${id} = ${targetId}::uuid`),
  );
  const [still] = await asSystem((tx) =>
    runQuery<{ n: number }>(
      tx as unknown as Tx,
      sql`select count(*)::int as n from ${table} where ${id} = ${targetId}::uuid`,
    ),
  );

  // A soft delete as the record service would make it: inside an open operation, so only RLS and
  // the soft-delete guard can refuse it (operation_begin itself needs write on the model).
  let softDelete: boolean | null = null;
  if (definition.softDelete) {
    let softRows = 0;
    const softError = await attempt(actor, async (tx) => {
      await runQuery(
        tx,
        sql`select app.operation_begin('save', ${definition.subject}, '{}'::jsonb)`,
      );
      const rows = await runQuery(
        tx,
        sql`update ${table} set deleted_at = now() where ${id} = ${targetId}::uuid returning 1`,
      );
      softRows = rows.length;
    });
    softDelete = softError === null && softRows > 0;
  }

  return {
    read: (visible[0]?.n ?? 0) === 1,
    create,
    update,
    hardDelete: (still?.n ?? 0) === 0,
    softDelete,
  };
}

/** A unique table name for a fixture model. */
export function fixtureTableName(): string {
  return `t_acc_${randomUUID().replace(/-/g, "").slice(0, 10)}`;
}

// --- Custom field definitions (DIRECTRICES 11, 2.6) ----------------------------------------------

/**
 * What `role` may do with the custom fields of a model, from the defaults alone: read the
 * definitions with read on the model; create them with the `custom_fields` capability (admin by
 * default) and write on the model — a field never reaches further than the model itself.
 */
export function expectedCustomFields(definition: ModelDefinition, role: Role) {
  const level = rank[defaultLevel(definition, role)];
  const capability =
    role === "admin" || coreCapabilityDefaults[role].includes("custom_fields" as never);
  return { read: level >= rank.read, create: capability && level >= rank.write };
}

export interface CustomFieldObservation {
  /** The definitions of the model are visible under RLS. */
  readonly read: boolean;
  /** The service accepted a preview of a new field. */
  readonly createService: boolean;
  /** RLS let an insert of a definition through (the audit trigger then wants an operation). */
  readonly createDatabase: boolean;
}

export async function observeCustomFields(
  engine: Engine,
  definition: ModelDefinition,
  actor: Actor,
  role: Role,
): Promise<CustomFieldObservation> {
  const visible = await withActor(actor, (tx) =>
    runQuery<{ n: number }>(
      tx,
      sql`select count(*)::int as n from app.core_custom_fields where subject = ${definition.subject}`,
    ),
  );
  let createService = true;
  try {
    await engine.customFields.previewCreate(actor, {
      subject: definition.subject,
      key: `acc_${role}`,
      type: "text",
      labels: { es: `Acceso ${role}` },
    });
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "forbidden")) throw error;
    createService = false;
  }
  const insertError = await attempt(actor, (tx) =>
    runQuery(
      tx,
      sql`insert into app.core_custom_fields (subject, key, type, labels)
        values (${definition.subject}, ${`acc_sql_${role}`}, 'text', '{"es":"SQL"}'::jsonb)`,
    ),
  );
  return {
    read: (visible[0]?.n ?? 0) > 0,
    createService,
    createDatabase: !rlsRefusal(insertError),
  };
}
