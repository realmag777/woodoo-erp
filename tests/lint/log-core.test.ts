// Only core/logger.ts and proxy.ts may import core/log-core.ts (carried over from 3b): everything
// else logs through the server-only logger. Each snippet is linted with the repository's real
// ESLint config as if it were the given file.
import path from "node:path";

import { ESLint } from "eslint";
import { beforeAll, describe, expect, it } from "vitest";

const root = process.cwd();
let eslint: ESLint;

beforeAll(async () => {
  eslint = new ESLint({ cwd: root });
  await eslint.lintText("export {};\n", { filePath: path.join(root, "core/warmup.ts") });
}, 120_000);

async function restricted(filePath: string, code: string): Promise<string[]> {
  const [result] = await eslint.lintText(`${code}\nexport {};\n`, {
    filePath: path.join(root, filePath),
  });
  return (result?.messages ?? [])
    .filter((message) => message.ruleId === "no-restricted-imports")
    .map((message) => message.message);
}

describe("core/log-core imports", () => {
  it.each([
    ["core/records/probe.ts", 'import { logger } from "../log-core";'],
    ["core/db/probe.ts", 'import { logger } from "@/core/log-core";'],
    ["modules/crm/probe.ts", 'import { logger } from "@/core/log-core";'],
    ["app/_server/probe.ts", 'import type { Logger } from "@/core/log-core";'],
    ["tests/probe.test.ts", 'import { redact } from "@/core/log-core";'],
  ])("are refused in %s", async (file, code) => {
    expect(await restricted(file, code)).toEqual([
      expect.stringContaining("only core/logger.ts and proxy.ts"),
    ]);
  });

  it.each([
    ["core/logger.ts", 'export { logger } from "./log-core";'],
    ["proxy.ts", 'import { logger } from "@/core/log-core";'],
    ["core/records/probe.ts", 'import { logger } from "../logger";'],
  ])("are allowed in %s", async (file, code) => {
    expect(await restricted(file, code)).toEqual([]);
  });

  it("keep the database rule where they are allowed", async () => {
    expect(await restricted("proxy.ts", 'import postgres from "postgres";')).toHaveLength(1);
  });
});
