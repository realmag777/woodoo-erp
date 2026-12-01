"use server";

// Server actions of the auth pages. Each one: checks the request comes from our own pages
// (CSRF, DIRECTRICES 14.3), then runs its flow from core/auth/flows.ts (Zod validation, rate
// limits, Supabase Auth). These are the only actions callable without a session: they are how
// a session starts or ends.
import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { logger } from "@/core/logger";
import { rateLimit } from "@/core/rate-limit";

import {
  forgotPasswordFlow,
  resetPasswordFlow,
  signInFlow,
  signOutFlow,
  type AuthFormState,
  type FlowDeps,
  type FlowOutcome,
  type RequestFacts,
} from "./flows";
import { createGateway } from "./gateway";
import { clientIp, isSameOrigin, requestOrigin } from "./request";
import { lookupSession } from "./session-store";

const log = logger.child({ area: "auth" });

const refused: AuthFormState = { status: "error", formError: "requestRefused" };

async function requestFacts(): Promise<(RequestFacts & { sameOrigin: true }) | null> {
  const h = await headers();
  if (!isSameOrigin(h)) {
    log.warn("auth request refused", { reason: "cross-origin" });
    return null;
  }
  return { sameOrigin: true, ip: clientIp(h), origin: requestOrigin(h) };
}

async function liveDeps(): Promise<FlowDeps> {
  return {
    auth: await createGateway(),
    hit: ({ bucket, limit }) => rateLimit(bucket, limit.max, limit.windowSeconds),
    lookupSession,
    now: Date.now,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    random: Math.random,
    log,
  };
}

/** Only the named text fields of the form; files and unknown fields are ignored. */
function fields(formData: FormData, names: readonly string[]): Record<string, string> {
  const result: Record<string, string> = {};
  for (const name of names) {
    const value = formData.get(name);
    if (typeof value === "string") result[name] = value;
  }
  return result;
}

function finish(outcome: FlowOutcome): AuthFormState {
  if (outcome.kind === "redirect") redirect(outcome.to);
  return outcome.state;
}

export async function signInAction(previous: AuthFormState, formData: FormData) {
  const facts = await requestFacts();
  if (!facts) return refused;
  const input = fields(formData, ["email", "password", "next"]);
  const state = finish(await signInFlow(input, facts, await liveDeps()));
  // Counts the answers (the client sends the last state back: only a small whole number is kept).
  const before = previous?.attempt;
  const counted = typeof before === "number" && Number.isSafeInteger(before) && before >= 0;
  return { ...state, attempt: (counted ? before : 0) + 1 };
}

export async function forgotPasswordAction(_previous: AuthFormState, formData: FormData) {
  const facts = await requestFacts();
  if (!facts) return refused;
  const input = fields(formData, ["email"]);
  return finish(await forgotPasswordFlow(input, facts, await liveDeps()));
}

export async function resetPasswordAction(_previous: AuthFormState, formData: FormData) {
  const facts = await requestFacts();
  if (!facts) return refused;
  const input = fields(formData, ["tokenHash", "kind", "password", "confirm"]);
  return finish(await resetPasswordFlow(input, facts, await liveDeps()));
}

/** Sign-out is a POST (a form button), never a link: a GET could be triggered by any page. */
export async function signOutAction(): Promise<void> {
  const facts = await requestFacts();
  if (!facts) redirect("/");
  finish(await signOutFlow({ auth: await createGateway(), log }));
}
