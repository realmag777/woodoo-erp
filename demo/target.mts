// The guard of the demo commands: they write the demo company, its users and its history, and
// `demo:reset` wipes the database first, so they run against the local Supabase stack only — never
// a cloud project, whatever ALLOW_DEMO_SEED says. A cloud demo is docs/deploy.md step 5
// (`npm run deploy:seed-demo`). Pure function, unit-tested in tests/scripts/demo-target.test.ts.
import { localHosts } from "../scripts/db/local-target.mts";

/** The settings the seeds read (shell first, then .env.local), checked when set or required. */
const checked = ["SUPABASE_URL", "DATABASE_URL", "DATABASE_DIRECT_URL"] as const;
const required = new Set<string>(["SUPABASE_URL", "DATABASE_URL"]);

/** Why the demo may not run against `env`, or null when every target is the local stack. */
export function demoTargetProblem(
  env: Readonly<Record<string, string | undefined>>,
): string | null {
  for (const name of checked) {
    const value = env[name]?.trim();
    if (!value) {
      if (required.has(name)) return `${name} is not set: run \`npm run env:local\` first.`;
      continue;
    }
    // Never the URL itself in a message: it holds a password.
    if (!URL.canParse(value)) return `${name} is not a URL: run \`npm run env:local\` again.`;
    const { hostname } = new URL(value);
    if (!localHosts.has(hostname)) {
      return (
        `Refusing to touch ${hostname}: ${name} is not the local Supabase stack (127.0.0.1). ` +
        "The demo commands never write to a cloud database. To load the demo company into a cloud " +
        "project on purpose, follow docs/deploy.md step 5 (npm run deploy:seed-demo)."
      );
    }
  }
  return null;
}
