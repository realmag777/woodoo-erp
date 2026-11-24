// Lint rules of stage 2.2b, run with the repository's real ESLint config as if each snippet were
// the given file:
// - colours only through design tokens (docs/design.md 2.2): no Tailwind palette classes;
// - Supabase only in core/auth and the seed script (DIRECTRICES 14.3: no client in the browser).
import path from "node:path";

import { ESLint } from "eslint";
import { beforeAll, describe, expect, it } from "vitest";

const root = process.cwd();
let eslint: ESLint;

beforeAll(async () => {
  eslint = new ESLint({ cwd: root });
  await eslint.lintText("export {};\n", { filePath: path.join(root, "core/warmup.ts") });
}, 120_000);

async function errors(file: string, code: string, rule: string): Promise<number> {
  const [result] = await eslint.lintText(`${code}\nexport {};\n`, {
    filePath: path.join(root, file),
  });
  return (result?.messages ?? []).filter((m) => m.ruleId === rule).length;
}

describe("design tokens only", () => {
  it.each([
    'const c = "flex bg-blue-500 p-2";',
    'const c = "text-white";',
    'const c = "hover:bg-red-600";',
    'const c = "ring-indigo-300/50";',
    "const c = `p-2 ${x} border-gray-200`;",
    'const c = "!text-black";',
  ])("refuses %s", async (code) => {
    expect(
      await errors("core/ui/probe.tsx", `const x = "";\n${code}`, "no-restricted-syntax"),
    ).toBe(1);
  });

  it.each([
    'const c = "bg-card text-muted-foreground border-input";',
    'const c = "text-danger bg-danger-soft ring-ring/50";',
    'const c = "bg-status-paid-bg text-status-paid-fg";',
    'const c = "text-sm text-cell font-medium";',
    'const label = "Blue team";',
  ])("allows %s", async (code) => {
    expect(await errors("core/ui/probe.tsx", code, "no-restricted-syntax")).toBe(0);
  });
});

describe("Supabase only in core/auth, Base UI only in core/ui", () => {
  it.each([
    ["app/probe.tsx", 'import { createBrowserClient } from "@supabase/ssr";'],
    ["core/permissions/probe.ts", 'import { createClient } from "@supabase/supabase-js";'],
    ["modules/zz_a/probe.ts", 'import type { User } from "@supabase/auth-js";'],
  ])("refuses %s: %s", async (file, code) => {
    expect(await errors(file, code, "no-restricted-imports")).toBe(1);
  });

  it.each([
    ["core/auth/probe.ts", 'import { createServerClient } from "@supabase/ssr";'],
    ["scripts/seed-users.mts", 'import { createClient } from "@supabase/supabase-js";'],
  ])("allows %s: %s", async (file, code) => {
    expect(await errors(file, code, "no-restricted-imports")).toBe(0);
  });

  it.each([
    ["modules/zz_a/probe.tsx", 'import { Button } from "@base-ui/react/button";'],
    ["modules/zz_a/probe.tsx", 'import postgres from "postgres";'],
    ["modules/zz_a/probe.tsx", 'import { createClient } from "@supabase/supabase-js";'],
  ])("refuses in a module %s: %s", async (file, code) => {
    expect(await errors(file, code, "no-restricted-imports")).toBe(1);
  });

  it("lets core/ui use Base UI and modules use core/ui", async () => {
    expect(
      await errors(
        "core/ui/probe.tsx",
        'import { Button } from "@base-ui/react/button";',
        "no-restricted-imports",
      ),
    ).toBe(0);
    expect(
      await errors(
        "modules/zz_a/probe.tsx",
        'import { Button } from "@/core/ui/button";',
        "no-restricted-imports",
      ),
    ).toBe(0);
  });

  it("still refuses the raw database client in core/auth", async () => {
    expect(
      await errors(
        "core/auth/probe.ts",
        'import postgres from "postgres";',
        "no-restricted-imports",
      ),
    ).toBe(1);
  });
});
