// Sign-in helpers for e2e tests. Demo users and their password come from the seed config
// (supabase/seed-users.json), never from literals in tests.
import { createHash, randomBytes } from "node:crypto";

import { expect, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import postgres from "postgres";

import {
  authLimits,
  resetConfirmBuckets,
  resetRequestBuckets,
  signInBuckets,
} from "../../core/auth/limits";
import es from "../../messages/es.json";
import seed from "../../supabase/seed-users.json";

import { requireEnv } from "./env";

export const demoPassword = seed.password;
export const demoUsers = seed.users;
export type DemoUser = (typeof demoUsers)[number];

export function demoUser(role: DemoUser["role"]): DemoUser {
  const user = demoUsers.find((u) => u.role === role);
  if (!user) throw new Error(`no demo user with role ${role}`);
  return user;
}

let sql: postgres.Sql | undefined;
function db(): postgres.Sql {
  sql ??= postgres(requireEnv("DATABASE_URL"), { prepare: false, max: 2, onnotice: () => {} });
  return sql;
}

export async function closeHelpers(): Promise<void> {
  await sql?.end({ timeout: 5 });
  sql = undefined;
}

// What the server sees as the client IP of a local browser (core/auth/request.ts clientIp).
const localIps = ["127.0.0.1", "::1", "unknown"];
const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

/**
 * Forgets the rate-limit counts of the local machine for these e-mails. The whole e2e suite
 * signs in from one IP, far more often than one person would; each test starts from zero for
 * the buckets it uses (core/rate-limit stores sha256 of the bucket names).
 */
export async function clearAuthLimits(...emails: string[]): Promise<void> {
  const buckets = localIps.flatMap((ip) => [
    ...(emails.length > 0 ? emails : [""]).flatMap((email) => [
      ...signInBuckets(email.toLowerCase(), ip),
      ...resetRequestBuckets(email.toLowerCase(), ip),
    ]),
    ...resetConfirmBuckets(ip),
  ]);
  const hashes = [...new Set(buckets.map(({ bucket }) => sha256(bucket)))];
  await db()`delete from app.core_rate_limits where bucket in ${db()(hashes)}`;
}

/**
 * Puts the sign-in limit of one e-mail from this machine at its maximum (authLimits.signInEmailIp):
 * the current and the previous window of the sliding limiter are both full, so the next attempt
 * is refused whatever the clock says. Clear it again with clearAuthLimits(email).
 */
export async function exhaustSignInLimit(email: string): Promise<void> {
  const limit = authLimits.signInEmailIp;
  // The e-mail + IP bucket of signInBuckets, for every address a local browser comes from.
  const hashes = localIps.map((ip) =>
    sha256((signInBuckets(email.toLowerCase(), ip)[0] as { bucket: string }).bucket),
  );
  await db()`
    insert into app.core_rate_limits (bucket, window_start, count)
    select h.bucket, w.start, ${limit.max}
    from unnest(${db().array(hashes)}::text[]) as h(bucket),
      lateral (
        select to_timestamp(floor(extract(epoch from clock_timestamp()) / ${limit.windowSeconds})
          * ${limit.windowSeconds}) - make_interval(secs => ${limit.windowSeconds} * k) as start
        from generate_series(0, 1) as k
      ) as w
    on conflict (bucket, window_start) do update set count = excluded.count
  `;
}

export const loginTexts = es.auth.login;

const regexSpecial = /[.*+?^${}()|[\]\\]/g;

/**
 * A form control by its visible label. Required fields show "*" after the label text (hidden
 * from screen readers, docs/design.md 11.4), so the match allows it.
 */
export function field(page: Page, label: string) {
  const escaped = label.replace(regexSpecial, (char) => `\\${char}`);
  // Visible only: after a client navigation Next.js may keep the previous page hidden in the DOM.
  return page.getByLabel(new RegExp(`^${escaped}\\s*\\*?$`)).filter({ visible: true });
}

/** Fills and submits the sign-in form (Spanish UI), without waiting for the outcome. */
export async function submitLogin(page: Page, email: string, password: string): Promise<void> {
  await field(page, loginTexts.email).fill(email);
  await field(page, loginTexts.password).fill(password);
  await page.getByRole("button", { name: loginTexts.submit }).click();
}

/** Signs in through /login and waits for the protected home page. */
export async function signIn(
  page: Page,
  user: Pick<DemoUser, "email" | "displayName">,
  path = "/login",
  password = demoPassword,
): Promise<void> {
  await clearAuthLimits(user.email);
  await page.goto(path);
  await submitLogin(page, user.email, password);
  // A sign-in is a round trip to Supabase Auth plus the session check; on a busy machine (all
  // projects at once, a cold production server) it can take longer than the default 5 s.
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: es.auth.home.greeting.replace("{name}", user.displayName),
    }),
  ).toBeVisible({ timeout: 15_000 });
}

/** The user menu's button in the shell's top bar ("Menú de <name>"). */
export function userMenuButton(page: Page) {
  const prefix = es.shell.user.open.replace("{name}", "");
  return page.getByRole("button", { name: new RegExp(`^${prefix}`) });
}

/** Signs out through the user menu of the shell and waits for the sign-in page. */
export async function signOut(page: Page): Promise<void> {
  await userMenuButton(page).click();
  await page.getByRole("menuitem", { name: es.shell.user.signOut }).click();
  await expect(page).toHaveURL(/\/login$/);
}

/** The language stored in a person's profile. */
export async function profileLocale(userId: string): Promise<string | undefined> {
  const [row] = await db()<{ locale: string }[]>`
    select locale from app.core_profiles where user_id = ${userId}
  `;
  return row?.locale;
}

/** A password that meets the policy, different on every call. */
export function freshPassword(): string {
  return `Clave-${randomBytes(6).toString("hex")}-9a`;
}

/** Supabase Auth admin client (secret key) for test users that a test may change or delete. */
function adminClient() {
  return createClient(requireEnv("SUPABASE_URL"), requireEnv("SUPABASE_SECRET_KEY"), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export interface TempUser {
  readonly id: string;
  readonly email: string;
  readonly displayName: string;
}

/** A throw-away active user (role readonly unless given) with the given password. */
export async function createTempUser(
  prefix: string,
  password: string,
  role: DemoUser["role"] = "readonly",
): Promise<TempUser> {
  const email = `${prefix}-${randomBytes(4).toString("hex")}@woodoo.test`;
  const displayName = `Prueba ${prefix}`;
  const { data, error } = await adminClient().auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (error || !data.user) throw error ?? new Error("no user created");
  // A system write (actor type `system`): the profile table is audited (DIRECTRICES 3.4).
  await db().begin(async (tx) => {
    await tx`select set_config('app.actor_type', 'system', true)`;
    await tx`
      insert into app.core_profiles (user_id, display_name, role, locale, is_active)
      values (${data.user.id}, ${displayName}, ${role}, 'es', true)
    `;
  });
  return { id: data.user.id, email, displayName };
}

export async function deleteTempUser(user: TempUser | undefined): Promise<void> {
  if (!user) return;
  await adminClient().auth.admin.deleteUser(user.id);
}

/** A reset-page URL with a well-formed token that Supabase Auth never issued. */
export function forgedResetPath(length = 16): string {
  const hash = "ab12".repeat(Math.ceil(length / 4)).slice(0, length);
  return `/reset-password?type=recovery&token_hash=${hash}`;
}
