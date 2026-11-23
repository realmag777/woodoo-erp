import { NextResponse, type NextRequest } from "next/server";

import { contentSecurityPolicy, createNonce, runtimeMode } from "@/core/security/headers";

// A fresh CSP nonce for every request (DIRECTRICES 14.7). Next.js reads the nonce from the
// request's CSP header and puts it on its own scripts; the browser gets the same policy.
export function proxy(request: NextRequest) {
  const csp = contentSecurityPolicy(createNonce(), runtimeMode(process.env.NODE_ENV));

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("Content-Security-Policy", csp);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", csp);
  return response;
}

export const config = {
  // Every page and route; build assets get the static headers from next.config.ts only.
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
