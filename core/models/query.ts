// Runs a compiled fragment inside the caller's transaction (as the actor, under RLS). The text
// holds only code-defined SQL and identifiers; every value is a bound parameter (14.2).
import type { Tx } from "../db";
import { compile, type Fragment } from "../fields/sql";

export async function runQuery<Row extends Record<string, unknown>>(
  tx: Tx,
  fragment: Fragment,
): Promise<Row[]> {
  const { text, values } = compile(fragment);
  // postgres.js `unsafe` with a parameter list binds the values ($1…); nothing is spliced.
  const rows = await tx.unsafe(text, values as (string | number | boolean | null)[]);
  return rows as unknown as Row[];
}
