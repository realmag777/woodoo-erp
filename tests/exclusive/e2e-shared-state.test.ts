// A crashed run of a spec that changes shared state (e2e/crm-modules.spec.ts) must not leave the
// next run broken, and the repair must touch nothing else (e2e/helpers/crm.ts): the spec notes
// each change in a journal before making it; the e2e global setup puts back exactly what the
// journal lists, only where the state is still what the spec set. Here the state is broken as a
// crash would leave it, next to changes an admin made on purpose, and the restore is checked.
// Exclusive project: turning a module off concerns every other test.
import { existsSync } from "node:fs";

import { afterAll, describe, expect, it } from "vitest";

import {
  closeCrmDb,
  disableModuleForSpec,
  forgetSharedChanges,
  lowerLevelForSpec,
  restoreSharedState,
  SHARED_STATE_FILE,
} from "@/e2e/helpers/crm";
import { asSystem, closeFixtureDb, skipDb } from "@/tests/helpers/db";
import { noteSharedChange } from "@/tests/helpers/shared-state";

async function level(role: string, subject: string): Promise<string | undefined> {
  const [row] = await asSystem(
    (tx) => tx<{ level: string }[]>`
      select level from app.core_role_permissions where role = ${role} and subject = ${subject}
    `,
  );
  return row?.level;
}

async function crmEnabled(): Promise<boolean | undefined> {
  const [row] = await asSystem(
    (tx) => tx<{ enabled: boolean }[]>`
      select enabled from app.core_module_state where module_id = 'crm'
    `,
  );
  return row?.enabled;
}

async function set(role: string, subject: string, value: string): Promise<void> {
  await asSystem(
    (tx) => tx`
      update app.core_role_permissions set level = ${value} where role = ${role} and subject = ${subject}
    `,
  );
}

describe.skipIf(skipDb)("e2e shared state after a crashed run", () => {
  // This file's own changes outside the e2e journal (the module an "admin" turns off) are noted
  // in the unit-test journal (tests/helpers/shared-state.ts); the levels it sets are default rows,
  // which the global setup's permission sync puts back.
  const forget: (() => void)[] = [];

  afterAll(async () => {
    forgetSharedChanges();
    await asSystem(
      (tx) => tx`update app.core_module_state set enabled = true where module_id = 'crm'`,
    );
    await set("sales", "crm.stage", "read");
    await set("warehouse", "crm.contact", "read");
    for (const step of forget) step();
    await closeCrmDb();
    await closeFixtureDb();
  });

  it("puts back what the journal lists, and only that", async () => {
    // A run that died mid-spec: the module off and a level lowered, both journalled.
    await disableModuleForSpec("crm");
    await lowerLevelForSpec("warehouse", "crm.contact", "none");
    // An admin's own change meanwhile, never journalled.
    await set("sales", "crm.stage", "none");
    expect(existsSync(SHARED_STATE_FILE)).toBe(true);
    expect([await crmEnabled(), await level("warehouse", "crm.contact")]).toEqual([false, "none"]);

    await restoreSharedState();

    expect(await crmEnabled()).toBe(true);
    expect(await level("warehouse", "crm.contact")).toBe("read");
    expect(await level("sales", "crm.stage")).toBe("none");
    expect(existsSync(SHARED_STATE_FILE)).toBe(false);
  });

  it("leaves alone what changed since the spec set it, and does nothing without a journal", async () => {
    await lowerLevelForSpec("warehouse", "crm.contact", "none");
    // An admin set another level since: the journal's entry no longer applies.
    await set("warehouse", "crm.contact", "write");
    await restoreSharedState();
    expect(await level("warehouse", "crm.contact")).toBe("write");

    // A module an admin turned off, with no journal: stays off.
    await set("warehouse", "crm.contact", "read");
    forget.push(noteSharedChange({ kind: "module", module: "crm" }));
    await asSystem(
      (tx) => tx`update app.core_module_state set enabled = false where module_id = 'crm'`,
    );
    await restoreSharedState();
    expect(await crmEnabled()).toBe(false);
  });
});
