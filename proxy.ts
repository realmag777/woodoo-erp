import { NextResponse, type NextRequest } from "next/server";

import { proxyAnswer } from "@/core/auth/proxy-routes";
import { REQUEST_PATH_HEADER, refreshSession } from "@/core/auth/proxy-session";
import { coreModels } from "@/core/models/core";
import { contentSecurityPolicy, createNonce, runtimeMode } from "@/core/security/headers";
import { modules } from "@/modules";

// Base paths of the record pages (`<recordPath>/<id>`), for the 404 of a malformed id.
const recordPaths = [...coreModels, ...modules.flatMap((manifest) => manifest.models ?? [])]
  .map((model) => model.recordPath)
  .filter((path): path is string => typeof path === "string");

// A path no route serves: rewriting to it renders app/not-found.tsx with status 404.
const NOT_FOUND_PATH = "/_woodoo/not-found";

// Runs before every page and server action:
// - a fresh CSP nonce per request (DIRECTRICES 14.7): Next.js reads it from the request's CSP
//   header and puts it on its own scripts; the browser gets the same policy;
// - the Supabase session refresh (14.3): an expiring access token is renewed here, since pages
//   cannot write cookies. Authentication itself is checked by requireUser() in each page and
//   action, never here alone;
// - early answers with a real status (core/auth/proxy-routes.ts): a guest on a protected page
//   gets a 307 to /login, a record URL with a malformed id a 404.
export async function proxy(request: NextRequest) {
  const csp = contentSecurityPolicy(createNonce(), runtimeMode(process.env.NODE_ENV));
  const session = await refreshSession(request);

  // Built after the refresh: request.cookies.set() also updated the request's Cookie header.
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("Content-Security-Policy", csp);
  requestHeaders.set(REQUEST_PATH_HEADER, `${request.nextUrl.pathname}${request.nextUrl.search}`);

  const answer =
    request.method === "GET"
      ? proxyAnswer(
          { pathname: request.nextUrl.pathname, search: request.nextUrl.search },
          session.signedIn,
          recordPaths,
        )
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
