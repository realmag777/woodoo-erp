import { NextResponse, type NextRequest } from "next/server";

import {
  isPublicPath,
  normalisedPath,
  NOT_FOUND_PATH,
  proxyAnswer,
} from "@/core/auth/proxy-routes";
import { REQUEST_PATH_HEADER, refreshSession } from "@/core/auth/proxy-session";
import { readModuleStates } from "@/core/db/proxy-reads";
import { coreModels } from "@/core/models/core";
import { effectiveEnabled } from "@/core/modules/enabled";
import { resolveModuleRoute } from "@/core/modules/routes";
import { contentSecurityPolicy, createNonce, runtimeMode } from "@/core/security/headers";
import { modules } from "@/modules";

// Base paths of the core models' record pages (`<recordPath>/<uuid>`).
const recordPaths = coreModels
  .map((model) => model.recordPath)
  .filter((path): path is string => typeof path === "string");

// Module states, read as `anon` with the same short cache as the app's registry (10 s), so a
// module turned off answers 404 here within seconds in every process. A failed read lets the
// request through (the proxy bundle has no server logger): the page itself checks again —
// getEngine refreshes the registry — and answers with its not-found state.
const STATES_CACHE_MS = 10_000;
let states: { readonly at: number; readonly enabled: ReadonlySet<string> } | undefined;

async function enabledModules(): Promise<ReadonlySet<string> | null> {
  if (states && Date.now() - states.at < STATES_CACHE_MS) return states.enabled;
  try {
    states = { at: Date.now(), enabled: effectiveEnabled(modules, await readModuleStates()) };
    return states.enabled;
  } catch {
    return null;
  }
}

/** The module serving a GET path, as the route table needs it. */
function moduleOf(pathname: string): string | null {
  return resolveModuleRoute(modules, pathname)?.module ?? null;
}

// Runs before every page and server action:
// - a fresh CSP nonce per request (DIRECTRICES 14.7): Next.js reads it from the request's CSP
//   header and puts it on its own scripts; the browser gets the same policy;
// - the Supabase session refresh (14.3): an expiring access token is renewed here, since pages
//   cannot write cookies. Authentication itself is checked by requireUser() in each page and
//   action, never here alone;
// - early answers with a real status (core/auth/proxy-routes.ts): a guest on a protected page
//   gets a 307 to /login; an unknown address, a malformed record URL and every page of a
//   disabled module a 404.
export async function proxy(request: NextRequest) {
  const csp = contentSecurityPolicy(createNonce(), runtimeMode(process.env.NODE_ENV));
  const session = await refreshSession(request);

  // Built after the refresh: request.cookies.set() also updated the request's Cookie header.
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("Content-Security-Policy", csp);
  requestHeaders.set(REQUEST_PATH_HEADER, `${request.nextUrl.pathname}${request.nextUrl.search}`);

  const { pathname, search } = request.nextUrl;
  let enabled: ReadonlySet<string> | null = null;
  if (request.method === "GET" && session.signedIn && !isPublicPath(pathname)) {
    const path = normalisedPath(pathname);
    if (path !== null && moduleOf(path.replace(/\/+$/, "") || "/") !== null) {
      enabled = await enabledModules();
    }
  }
  const answer =
    request.method === "GET"
      ? proxyAnswer({ pathname, search }, session.signedIn, {
          recordPaths,
          moduleOf,
          isEnabled: (module) => enabled?.has(module) ?? true,
        })
      : { kind: "next" as const };
  const response =
    answer.kind === "login"
      ? NextResponse.redirect(new URL(answer.location, request.url), 307)
      : answer.kind === "not_found"
        ? NextResponse.rewrite(new URL(NOT_FOUND_PATH, request.url), {
            request: { headers: requestHeaders },
          })
        : NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", csp);
  for (const { name, value, options } of session.cookies)
    response.cookies.set(name, value, options);
  // Responses that set session cookies must not be cached anywhere (@supabase/ssr headers).
  for (const [name, value] of Object.entries(session.headers)) response.headers.set(name, value);
  return response;
}

export const config = {
  // Every page and route; build assets get the static headers from next.config.ts only.
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
