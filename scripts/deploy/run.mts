// Child processes of the deploy scripts: the project's Supabase CLI and the repo's TypeScript
// scripts, run with this Node binary (no shell, same on Windows and Linux) and this environment.
// Their output goes straight to the terminal; nothing here prints a value of the environment.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));
const supabaseCli = fileURLToPath(
  new URL("../../node_modules/supabase/dist/supabase.js", import.meta.url),
);

function run(args: readonly string[], what: string): void {
  const result = spawnSync(process.execPath, args, {
    cwd: root,
    stdio: "inherit",
    env: process.env,
  });
  if (result.status !== 0) {
    throw new Error(`${what} failed (exit code ${result.status ?? "none"})`);
  }
}

/** The Supabase CLI of node_modules (`supabase <args>`). */
export function supabase(args: readonly string[], what: string): void {
  run([supabaseCli, ...args], what);
}

/** A repo script such as scripts/db/sync-permissions.mts, as its npm script runs it. */
export function repoScript(path: string): void {
  run(["--conditions=react-server", "--import", "tsx", path], path);
}

/** Stops with the variables that are missing or invalid (names only). */
export function requireEnv(problems: readonly { name: string; reason: string }[]): void {
  if (problems.length === 0) return;
  for (const problem of problems) console.error(`${problem.name} ${problem.reason}`);
  throw new Error("Fix the variables above (docs/deploy.md, steps 2 and 3) and run again.");
}
