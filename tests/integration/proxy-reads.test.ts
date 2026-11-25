// The module states proxy.ts reads before a page renders (core/db/proxy-reads.ts): every installed
// module's stored flag, as `anon`, on the proxy's own client.
import { afterAll, describe, expect, it } from "vitest";

import { closeProxyReads, readModuleStates } from "@/core/db/proxy-reads";
import { effectiveEnabled } from "@/core/modules/enabled";
import { modules } from "@/modules";
import { skipDb } from "@/tests/helpers/db";

describe.skipIf(skipDb)("proxy reads", () => {
  afterAll(closeProxyReads);

  it("reads the stored module states, which give the enabled modules", async () => {
    const stored = await readModuleStates();
    for (const manifest of modules) expect(typeof stored[manifest.id]).toBe("boolean");
    expect([...effectiveEnabled(modules, { ...stored, crm: true })]).toContain("crm");
    expect([...effectiveEnabled(modules, { ...stored, crm: false })]).not.toContain("crm");
  });
});
