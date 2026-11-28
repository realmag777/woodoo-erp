// The environment a production deployment needs (docs/deploy.md): every variable the production
// build reads, whether it is required, and the shape its value must have. Pure functions, unit-
// tested in tests/scripts/deploy-env.test.ts; `npm run deploy:check-env` and
// `npm run deploy:migrate` run them. Reasons name the variable only, never its value.
import { logLevels } from "@/core/logger";

import { localHosts } from "../db/local-target.mts";

export interface DeployVariable {
  readonly name: string;
  readonly required: boolean;
  /** What the value must look like; returns the reason when it does not. */
  readonly check?: (
    value: string,
    env: Readonly<Record<string, string | undefined>>,
  ) => string | null;
}

export interface EnvProblem {
  readonly name: string;
  readonly reason: string;
}

export interface EnvReport {
  /** Missing or invalid: the deployment would not work. */
  readonly problems: readonly EnvProblem[];
  /** Set but not meant for production. */
  readonly warnings: readonly EnvProblem[];
}

const MIN_SECRET_LENGTH = 32;
const NOT_SET = "is not set";

/** The variables worth reporting for `env`: the required ones and the optional ones set. */
export function reportedNames(
  env: Readonly<Record<string, string | undefined>>,
  names?: readonly string[],
): string[] {
  return deployVariables
    .filter((variable) => !names || names.includes(variable.name))
    .filter((variable) => variable.required || env[variable.name]?.trim())
    .map((variable) => variable.name);
}

function parsed(value: string): URL | null {
  return URL.canParse(value) ? new URL(value) : null;
}

function notLocal(url: URL): string | null {
  return localHosts.has(url.hostname) ? "points to this machine, not to the cloud project" : null;
}

function httpsUrl(value: string): string | null {
  const url = parsed(value);
  if (!url || url.protocol !== "https:") return "must be an https:// URL";
  if (url.pathname !== "/" || url.search) return "must be the project URL without a path";
  return notLocal(url);
}

function postgresUrl(value: string, wantPooler: boolean): string | null {
  const url = parsed(value);
  if (!url || (url.protocol !== "postgres:" && url.protocol !== "postgresql:")) {
    return "must be a postgresql:// connection string";
  }
  if (!url.username || !url.password) return "must contain the user and the database password";
  const local = notLocal(url);
  if (local) return local;
  if (wantPooler && url.port !== "6543") {
    return "must be the pooler in transaction mode (port 6543)";
  }
  if (!wantPooler && url.port === "6543") {
    return "must be the direct or session-mode connection (port 5432), not the transaction pooler";
  }
  return null;
}

function apiKey(prefix: string) {
  return (value: string): string | null =>
    value.startsWith(prefix) || /^eyJ[\w-]+\.[\w-]+\.[\w-]+$/.test(value)
      ? null
      : `must be the ${prefix}… key (or a legacy JWT key) from the Supabase dashboard`;
}

function longRandom(value: string): string | null {
  return value.length >= MIN_SECRET_LENGTH && !/\s/.test(value)
    ? null
    : `must be at least ${MIN_SECRET_LENGTH} random characters without spaces`;
}

/** Every variable the production build reads, in the order of docs/deploy.md. */
export const deployVariables: readonly DeployVariable[] = [
  { name: "SUPABASE_URL", required: true, check: httpsUrl },
  { name: "SUPABASE_PUBLISHABLE_KEY", required: true, check: apiKey("sb_publishable_") },
  {
    name: "SUPABASE_SECRET_KEY",
    required: true,
    check: (value, env) =>
      value === env.SUPABASE_PUBLISHABLE_KEY
        ? "must differ from SUPABASE_PUBLISHABLE_KEY"
        : apiKey("sb_secret_")(value),
  },
  { name: "DATABASE_URL", required: true, check: (value) => postgresUrl(value, true) },
  { name: "DATABASE_DIRECT_URL", required: true, check: (value) => postgresUrl(value, false) },
  { name: "WEBHOOK_SECRET_KEY", required: true, check: longRandom },
  {
    name: "WEBHOOK_DELIVERY_SECRET",
    required: true,
    check: (value, env) =>
      value === env.WEBHOOK_SECRET_KEY ? "must differ from WEBHOOK_SECRET_KEY" : longRandom(value),
  },
  {
    name: "DATABASE_POOL_MAX",
    required: false,
    check: (value) =>
      /^[1-9][0-9]?$/.test(value) ? null : "must be a whole number from 1 to 99 (default 5)",
  },
  {
    name: "LOG_LEVEL",
    required: false,
    check: (value) =>
      (logLevels as readonly string[]).includes(value.trim().toLowerCase())
        ? null
        : `must be one of ${logLevels.join(", ")}`,
  },
];

/** Set in production only by mistake: reported, not refused. */
const notForProduction: readonly EnvProblem[] = [
  {
    name: "WEBHOOK_ALLOW_HOSTS",
    reason: "is ignored in production (local testing only): remove it",
  },
  {
    name: "ALLOW_DEMO_SEED",
    reason: "is only for a one-off demo seed run (docs/deploy.md): do not keep it in Vercel",
  },
];

/** Checks `env` against the variables (all, or only the `names` given). */
export function checkDeployEnv(
  env: Readonly<Record<string, string | undefined>>,
  names?: readonly string[],
): EnvReport {
  const problems: EnvProblem[] = [];
  for (const variable of deployVariables) {
    if (names && !names.includes(variable.name)) continue;
    const value = env[variable.name]?.trim();
    if (!value) {
      if (variable.required) problems.push({ name: variable.name, reason: NOT_SET });
      continue;
    }
    const reason = variable.check?.(value, env) ?? null;
    if (reason) problems.push({ name: variable.name, reason });
  }
  const warnings = names ? [] : notForProduction.filter((entry) => env[entry.name]?.trim());
  return { problems, warnings };
}

/** The report as lines to print (names and reasons only). */
export function reportLines(report: EnvReport, checked: readonly string[]): string[] {
  const failed = new Set(report.problems.map((problem) => problem.name));
  return [
    ...checked.filter((name) => !failed.has(name)).map((name) => `ok       ${name}`),
    ...report.problems.map(
      (problem) =>
        `${problem.reason === NOT_SET ? "MISSING " : "INVALID "} ${problem.name} ${problem.reason}`,
    ),
    ...report.warnings.map((warning) => `warning  ${warning.name} ${warning.reason}`),
  ];
}
