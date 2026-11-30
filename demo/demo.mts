// The demo commands (demo/README.md): thin wrappers over the existing npm scripts and seeds.
//   npm run demo           Docker → local Supabase → .env.local → reset to the demo → build into
//                          .next-preview → serve on http://127.0.0.1:3300 and print the logins
//   npm run demo:install   the demo company, users and history into the local database, no wipe
//   npm run demo:reset     the local database back to the initial demo state
//   npm run preview        build the current code into .next-preview and serve it on 3300
// The data commands run against the local Supabase stack only (./target.mts). The server runs in
// the foreground: Ctrl+C stops it.
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { connect } from "node:net";
import { fileURLToPath } from "node:url";

import { readDemoUsers } from "../scripts/db/demo-users.mts";

import { demoTargetProblem } from "./target.mts";

const root = fileURLToPath(new URL("..", import.meta.url));
const envFile = fileURLToPath(new URL("../.env.local", import.meta.url));
const supabaseCli = fileURLToPath(
  new URL("../node_modules/supabase/dist/supabase.js", import.meta.url),
);
const nextCli = fileURLToPath(new URL("../node_modules/next/dist/bin/next", import.meta.url));

const HOST = "127.0.0.1";
const PORT = 3300;
const URL_BASE = `http://${HOST}:${PORT}`;
/** The preview's own build folder: `npm run build` (into .next) never touches it. */
const PREVIEW_DIST = ".next-preview";

/** What a role may do, as docs/demo-credentials.md says it. */
const roleRights: Record<string, string> = {
  admin: "everything, incl. users, settings, modules and audit",
  manager: "business data, audit log, custom fields, bulk edits and undo",
  sales: "contacts, pipeline, quotes, orders, invoices",
  warehouse: "products, stock, delivery notes, bulk edits",
  readonly: "reads everything it may see, changes nothing",
};

class DemoError extends Error {}

function step(text: string): void {
  console.log(`\n> ${text}`);
}

/** Runs a command with this terminal; throws with `what` when it fails. */
function run(command: string, args: readonly string[], what: string): void {
  const result = spawnSync(command, args, { cwd: root, stdio: "inherit", env: process.env });
  if (result.status !== 0)
    throw new DemoError(`${what} failed (exit code ${result.status ?? "none"}).`);
}

/** `npm run <script>` with the npm that started this command (no shell, same on every OS). */
function npmRun(script: string): void {
  const npm = process.env.npm_execpath;
  if (npm && existsSync(npm)) run(process.execPath, [npm, "run", script], `npm run ${script}`);
  else {
    const result = spawnSync("npm", ["run", script], { cwd: root, stdio: "inherit", shell: true });
    if (result.status !== 0) throw new DemoError(`npm run ${script} failed.`);
  }
}

function quiet(command: string, args: readonly string[]): boolean {
  const result = spawnSync(command, args, {
    cwd: root,
    stdio: "ignore",
    timeout: 60_000,
    windowsHide: true,
  });
  return result.status === 0;
}

function checkDocker(): void {
  step("Checking that Docker answers");
  if (!quiet("docker", ["version", "--format", "{{.Server.Version}}"])) {
    throw new DemoError(
      "Docker does not answer. Start Docker Desktop (or the Docker service), wait until it is " +
        "running, and run the command again.",
    );
  }
}

function ensureSupabase(): void {
  step("Local Supabase");
  if (quiet(process.execPath, [supabaseCli, "status"])) {
    console.log("Already running.");
    return;
  }
  console.log("Starting it (the first run downloads the Docker images and takes a few minutes).");
  npmRun("db:start");
}

/** Writes .env.local when missing, loads it (shell values win, as in the npm scripts), checks it. */
function ensureLocalEnv(): void {
  if (!existsSync(envFile)) {
    step("Writing .env.local from the local stack");
    npmRun("env:local");
  }
  process.loadEnvFile(envFile);
  const problem = demoTargetProblem(process.env);
  if (problem) throw new DemoError(problem);
}

/** Whether something already listens on the demo port. */
function portInUse(): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host: HOST, port: PORT });
    socket.setTimeout(2_000);
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("timeout", () => {
      socket.destroy();
      resolve(false);
    });
    socket.once("error", () => resolve(false));
  });
}

async function requireFreePort(): Promise<void> {
  if (!(await portInUse())) return;
  throw new DemoError(
    `Port ${PORT} is in use. If it is an earlier \`npm run demo\` or \`npm run preview\`, stop it ` +
      "(Ctrl+C in its terminal) and run again. To put the data back while it runs, use " +
      "`npm run demo:reset`.",
  );
}

function previewEnv(): NodeJS.ProcessEnv {
  return { ...process.env, NEXT_DIST_DIR: PREVIEW_DIST };
}

function buildPreview(): void {
  step(`Building the app into ${PREVIEW_DIST} (a few minutes)`);
  const result = spawnSync(process.execPath, [nextCli, "build"], {
    cwd: root,
    stdio: "inherit",
    env: previewEnv(),
  });
  if (result.status !== 0) throw new DemoError("The build failed: see its output above.");
}

async function waitForServer(server: ReturnType<typeof spawn>): Promise<void> {
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    if (server.exitCode !== null) throw new DemoError("The server stopped while starting.");
    try {
      const response = await fetch(`${URL_BASE}/login`, { redirect: "manual" });
      if (response.status < 500) return;
    } catch {
      // Not listening yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  throw new DemoError(`The server did not answer on ${URL_BASE} within two minutes.`);
}

function printLogins(): void {
  const demo = readDemoUsers();
  console.log("\nSign in with any of the demo users, one per role:");
  for (const user of demo.users) {
    const rights = roleRights[user.role] ?? "";
    console.log(`  ${user.email.padEnd(22)} ${user.role.padEnd(10)} ${rights}`);
  }
  // The published local demo password (supabase/seed-users.json, docs/demo-credentials.md).
  console.log(`Password for all of them (local demo only): ${demo.password}`);
}

/** Serves .next-preview on 3300 in the foreground until Ctrl+C or the server stops. */
async function serve(afterReady: () => void): Promise<void> {
  step(`Starting WooDoo on ${URL_BASE}`);
  const server = spawn(process.execPath, [nextCli, "start", "-H", HOST, "-p", String(PORT)], {
    cwd: root,
    stdio: "inherit",
    env: previewEnv(),
  });
  const stopped = new Promise<number>((resolve) =>
    server.once("exit", (code) => resolve(code ?? 0)),
  );
  await waitForServer(server);
  console.log(`\nWooDoo is running: ${URL_BASE}  (server process ${server.pid ?? "?"})`);
  afterReady();
  console.log("\nStart over with `npm run demo:reset` (in another terminal). Stop: Ctrl+C.");
  process.exitCode = await stopped;
}

const commands: Record<string, () => Promise<void>> = {
  async run() {
    await requireFreePort();
    checkDocker();
    ensureSupabase();
    ensureLocalEnv();
    step("Resetting the local database to the demo (migrations, users, data, history)");
    npmRun("db:reset");
    buildPreview();
    await serve(printLogins);
  },
  async install() {
    checkDocker();
    ensureSupabase();
    ensureLocalEnv();
    step("Adding the demo company, users and history (nothing is deleted)");
    npmRun("db:seed");
    console.log("\nDemo installed.");
    printLogins();
  },
  async reset() {
    checkDocker();
    ensureSupabase();
    ensureLocalEnv();
    step("Resetting the local database to the demo (migrations, users, data, history)");
    npmRun("db:reset");
    console.log("\nThe demo is back to its initial state.");
    printLogins();
  },
  async preview() {
    await requireFreePort();
    buildPreview();
    await serve(() => undefined);
  },
};

const name = process.argv[2] ?? "";
const command = commands[name];
try {
  if (!command)
    throw new DemoError(`Unknown demo command "${name}": run, install, reset, preview.`);
  await command();
} catch (error) {
  console.error(`\n${error instanceof DemoError ? error.message : String(error)}`);
  process.exitCode = 1;
}
