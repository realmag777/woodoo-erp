import { NextResponse, type NextRequest } from "next/server";

import { REQUEST_PATH_HEADER, refreshSession } from "@/core/auth/proxy-session";
import { contentSecurityPolicy, createNonce, runtimeMode } from "@/core/security/headers";

// Runs before every page and server action:
// - a fresh CSP nonce per request (DIRECTRICES 14.7): Next.js reads it from the request's CSP
//   header and puts it on its own scripts; the browser gets the same policy;
// - the Supabase session refresh (14.3): an expiring access token is renewed here, since pages
//   cannot write cookies. Authentication itself is checked by requireUser() in each page and
//   action, never here alone.
export async function proxy(request: NextRequest) {
  const csp = contentSecurityPolicy(createNonce(), runtimeMode(process.env.NODE_ENV));
  const session = await refreshSession(request);

  // Built after the refresh: request.cookies.set() also updated the request's Cookie header.
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("Content-Security-Policy", csp);
  requestHeaders.set(REQUEST_PATH_HEADER, `${request.nextUrl.pathname}${request.nextUrl.search}`);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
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
