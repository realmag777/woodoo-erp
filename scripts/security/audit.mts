// Dependency audit (DIRECTRICES 14.8): `npm audit` over production and dev dependencies.
// High and critical advisories fail unless accepted in docs/security-exceptions.md.
// Usage: node scripts/security/audit.mts (via `npm run security`).
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import {
  AuditInputError,
  blockingAdvisories,
  judgeAudit,
  parseExceptions,
} from "./audit-check.mts";

const repoDir = fileURLToPath(new URL("../..", import.meta.url));
const exceptionsFile = fileURLToPath(new URL("../../docs/security-exceptions.md", import.meta.url));

function runNpmAudit(): string {
  // Under `npm run`, npm_execpath is npm's own CLI script: run it with this Node binary, no shell.
  const npmCli = process.env.npm_execpath;
  const result = npmCli?.match(/\.[cm]?js$/)
    ? spawnSync(process.execPath, [npmCli, "audit", "--json"], { cwd: repoDir, encoding: "utf8" })
    : spawnSync("npm audit --json", { cwd: repoDir, encoding: "utf8", shell: true });
  if (result.error) throw result.error;
  // npm audit exits non-zero whenever it finds anything; the JSON decides.
  return result.stdout;
}

function main(): number {
  const today = new Date().toISOString().slice(0, 10);
  const exceptions = parseExceptions(readFileSync(exceptionsFile, "utf8"), today);
  const advisories = blockingAdvisories(runNpmAudit());
  const { blocking, accepted, staleExceptions } = judgeAudit(advisories, exceptions, today);

  for (const { id, packageName, exception } of accepted) {
    console.log(
      `  accepted: ${id} in ${packageName} until ${exception.reviewBy} — ${exception.reason}`,
    );
  }
  for (const { id, packageName } of staleExceptions) {
    console.warn(`  stale exception: ${id} (${packageName}) no longer reported; remove it.`);
  }
  if (blocking.length > 0) {
    console.error("\nDependency audit FAILED: high or critical advisories:");
    for (const { id, packageName, severity, title, url, problem } of blocking) {
      console.error(`  ${severity} ${id} in ${packageName}: ${title} (${url}) — ${problem}`);
    }
    console.error(
      "\nUpdate the package (npm audit fix), or accept the advisory in docs/security-exceptions.md with a reason and a review date.",
    );
    return 1;
  }
  console.log(
    `Dependency audit passed: no unaccepted high or critical advisories (${accepted.length} accepted).`,
  );
  return 0;
}

try {
  process.exitCode = main();
} catch (error) {
  console.error(
    error instanceof AuditInputError ? `\nDependency audit FAILED: ${error.message}` : error,
  );
  process.exitCode = 1;
}
