import { describe, expect, it } from "vitest";

// Talks to the LOCAL Supabase stack (DIRECTRICES 8.3). Values come from .env.local,
// written by `npm run env:local`. Set SKIP_SUPABASE_TESTS=1 only where the local
// stack cannot be reached at all; it never skips silently.
const skip = process.env.SKIP_SUPABASE_TESTS === "1";

function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set: run \`npm run env:local\``);
  return value;
}

describe.skipIf(skip)("local Supabase", () => {
  it("auth service reports healthy", async () => {
    const response = await fetch(`${env("SUPABASE_URL")}/auth/v1/health`, {
      headers: { apikey: env("SUPABASE_PUBLISHABLE_KEY") },
    });

    expect(response.status).toBe(200);
  });

  it("refuses the auth admin API to the publishable key", async () => {
    const response = await fetch(`${env("SUPABASE_URL")}/auth/v1/admin/users`, {
      headers: { apikey: env("SUPABASE_PUBLISHABLE_KEY") },
    });

    expect(response.status).toBe(403);
  });
});
