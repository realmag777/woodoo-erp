// HTTP security headers (DIRECTRICES 14.7). One source for next.config.ts (static headers on
// every response) and proxy.ts (per-request CSP nonce).

export type RuntimeMode = "development" | "production" | "test";

export interface HeaderEntry {
  key: string;
  value: string;
}

export function runtimeMode(nodeEnv: string | undefined): RuntimeMode {
  return nodeEnv === "production" || nodeEnv === "test" ? nodeEnv : "development";
}

// 128 random bits, base64: unguessable and different for every request.
export function createNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes));
}

/**
 * The policy of routes that serve uploaded files (the company logo, record images): nothing may
 * load or run, the response is sandboxed. proxy.ts gives it to these routes instead of the page
 * policy (a later header would otherwise replace the route's own), and the routes send it too.
 */
export const FILE_RESPONSE_POLICY = "default-src 'none'; sandbox";

/** Routes that serve files — uploaded ones and generated documents (see FILE_RESPONSE_POLICY). */
export function servesUploadedFiles(pathname: string): boolean {
  return (
    pathname === "/api/settings/logo" ||
    pathname.startsWith("/api/images/") ||
    pathname.startsWith("/api/documents/")
  );
}

export function contentSecurityPolicy(nonce: string, mode: RuntimeMode): string {
  const dev = mode === "development";
  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    // Dev only: React uses eval() to rebuild server error stacks in the browser.
    "script-src": [
      "'self'",
      `'nonce-${nonce}'`,
      "'strict-dynamic'",
      ...(dev ? ["'unsafe-eval'"] : []),
    ],
    // Dev only: Next.js HMR injects <style> tags without a nonce. In production only
    // nonce'd <style> elements apply. style="" attributes stay allowed: React and UI
    // libraries render them, and they cannot run script.
    "style-src": ["'self'", dev ? "'unsafe-inline'" : `'nonce-${nonce}'`],
    "style-src-attr": ["'unsafe-inline'"],
    "img-src": ["'self'", "blob:", "data:"],
    "font-src": ["'self'"],
    // 'self' also covers same-origin ws: for the dev HMR socket.
    "connect-src": ["'self'"],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "frame-ancestors": ["'none'"],
    "form-action": ["'self'"],
  };
  return Object.entries(directives)
    .map(([name, sources]) => `${name} ${sources.join(" ")}`)
    .join("; ");
}

// Headers that do not depend on the request; applied to every path, static files included.
export function staticSecurityHeaders(mode: RuntimeMode): HeaderEntry[] {
  const headers: HeaderEntry[] = [
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    { key: "X-Frame-Options", value: "DENY" },
    { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  ];
  if (mode === "production") {
    headers.push({
      key: "Strict-Transport-Security",
      value: "max-age=63072000; includeSubDomains",
    });
  }
  return headers;
}
