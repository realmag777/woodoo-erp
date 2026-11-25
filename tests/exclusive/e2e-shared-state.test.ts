// A crashed run of the serial e2e spec (e2e/crm-modules.spec.ts) must not leave the next run
// broken: the e2e global setup puts back what it changes for everyone (e2e/helpers/crm.ts
// restoreSharedState). Here the state is broken as a crash would leave it — the crm module off,
// warehouse without read on contacts — plus an admin override that must survive, and the restore
// is checked. Exclusive project: turning a module off concerns every other test.
import { afterAll, describe, expect, it } from "vitest";

import { closeCrmDb, loweredLevels, restoreSharedState } from "@/e2e/helpers/crm";
import { asSystem, closeFixtureDb, skipDb } from "@/tests/helpers/db";

async function state() {
  return asSystem(async (tx) => {
    const [module] = await tx<{ enabled: boolean }[]>`
      select enabled from app.core_module_state where module_id = 'crm'
    `;
    const [level] = await tx<{ level: string }[]>`
      select level from app.core_role_permissions
      where role = 'warehouse' and subject = 'crm.contact'
    `;
    const [override] = await tx<{ level: string }[]>`
      select level from app.core_role_permissions where role = 'sales' and subject = 'crm.stage'
    `;
    return { enabled: module?.enabled, warehouse: level?.level, salesStages: override?.level };
  });
}

describe.skipIf(skipDb)("e2e shared state after a crashed run", () => {
  afterAll(async () => {
    await asSystem(
      (tx) => tx`
        update app.core_role_permissions set level = 'read'
        where role = 'sales' and subject = 'crm.stage'
      `,
    );
    await closeCrmDb();
    await closeFixtureDb();
  });

  it("puts back the module and the lowered levels, and only those", async () => {
    expect(loweredLevels).toEqual([{ role: "warehouse", subject: "crm.contact", level: "read" }]);
    await asSystem(async (tx) => {
      await tx`update app.core_module_state set enabled = false where module_id = 'crm'`;
      await tx`
        update app.core_role_permissions set level = 'none'
        where role = 'warehouse' and subject = 'crm.contact'
      `;
      // An admin's own change, which the restore must leave alone.
      await tx`
        update app.core_role_permissions set level = 'none'
        where role = 'sales' and subject = 'crm.stage'
      `;
    });
    expect(await state()).toEqual({ enabled: false, warehouse: "none", salesStages: "none" });

    await restoreSharedState();

    expect(await state()).toEqual({ enabled: true, warehouse: "read", salesStages: "none" });
  });
});
