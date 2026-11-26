// Which database counts as the local Supabase stack: the guard every script and test setup that
// writes as a system job (seeds, the test global setups' restores and clean-ups) runs before it
// connects, so a wrong DATABASE_URL never reaches a real database. Loopback only; inside the Linux
// test container (LOCAL_SUPABASE_HOST set, vitest.config.mts) also host.docker.internal, where the
// container reaches the host's stack. Pure functions, unit-tested in tests/scripts/local-target.test.ts.

/** Loopback host names of a local Supabase. */
export const localHosts: ReadonlySet<string> = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);

/** The host a container reaches the machine's stack on (only with LOCAL_SUPABASE_HOST set). */
export const containerHost = "host.docker.internal";

/** Whether `hostname` is the local stack (see the file comment). */
export function isLocalHost(
  hostname: string,
  localSupabaseHost: string | undefined = process.env.LOCAL_SUPABASE_HOST,
): boolean {
  if (localHosts.has(hostname)) return true;
  return !!localSupabaseHost && hostname === containerHost;
}

/**
 * Throws unless `url` is a database URL on the local stack — before anything connects to it.
 * `name` says which setting it is in the message (never the URL itself: it holds a password).
 */
export function assertLocalDatabase(
  url: string | undefined,
  name = "DATABASE_URL",
  localSupabaseHost: string | undefined = process.env.LOCAL_SUPABASE_HOST,
): string {
  if (!url || !URL.canParse(url)) {
    throw new Error(`${name} is not set or not a URL: run \`npm run env:local\``);
  }
  const { hostname } = new URL(url);
  if (!isLocalHost(hostname, localSupabaseHost)) {
    throw new Error(
      `Refusing to run against ${hostname}: ${name} must point to the local Supabase stack (127.0.0.1).`,
    );
  }
  return url;
}
