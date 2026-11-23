// Writes .env.local from `supabase status` of the local stack (DIRECTRICES 2.1).
// Usage: npm run env:local   (local Supabase must be running: npm run db:start)
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

// Tenant id of the local Supavisor started by the Supabase CLI.
const POOLER_TENANT = "pooler-dev";

function supabaseStatus() {
  // Run the project-local CLI with this Node binary: no shell, same on Windows and Linux.
  const cli = fileURLToPath(new URL("../node_modules/supabase/dist/supabase.js", import.meta.url));
  const output = execFileSync(process.execPath, [cli, "status", "-o", "json"], {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  // The CLI may print notices before the JSON object.
  return JSON.parse(output.slice(output.indexOf("{")));
}

function required(status, ...names) {
  for (const name of names) {
    if (status[name]) return status[name];
  }
  throw new Error(`supabase status has none of: ${names.join(", ")}. Is the local stack running?`);
}

// The pooler is not listed by `supabase status`; it runs on [db.pooler].port with the
// tenant-qualified user name, in transaction mode (DIRECTRICES 2.7).
function poolerUrl(directUrl) {
  const config = readFileSync(new URL("../supabase/config.toml", import.meta.url), "utf8");
  const section = config.split(/^\[db\.pooler\]\s*$/m)[1]?.split(/^\[/m)[0] ?? "";
  if (!/^enabled\s*=\s*true/m.test(section)) {
    throw new Error("[db.pooler] is not enabled in supabase/config.toml");
  }
  const port = section.match(/^port\s*=\s*(\d+)/m)?.[1];
  if (!port) throw new Error("[db.pooler] port not found in supabase/config.toml");
  const url = new URL(directUrl);
  url.port = port;
  url.username = `${url.username}.${POOLER_TENANT}`;
  return url.toString();
}

const status = supabaseStatus();
const directUrl = required(status, "DB_URL");

const values = {
  SUPABASE_URL: required(status, "API_URL"),
  SUPABASE_PUBLISHABLE_KEY: required(status, "PUBLISHABLE_KEY", "ANON_KEY"),
  SUPABASE_SECRET_KEY: required(status, "SECRET_KEY", "SERVICE_ROLE_KEY"),
  DATABASE_URL: poolerUrl(directUrl),
  DATABASE_DIRECT_URL: directUrl,
};

const lines = [
  "# Written by `npm run env:local` from `supabase status`. Do not commit.",
  ...Object.entries(values).map(([key, value]) => `${key}=${value}`),
  "",
];
writeFileSync(new URL("../.env.local", import.meta.url), lines.join("\n"));
console.log(`.env.local written: ${Object.keys(values).join(", ")}`);
