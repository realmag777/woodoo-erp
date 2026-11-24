// Where to go after sign-in (`/login?next=…`). Only a same-origin relative path is accepted, so
// the parameter cannot send anyone to another site (open redirect, DIRECTRICES 14.3). Plain
// module: used by the server action and its tests.

const base = "http://woodoo.invalid";

/** Pages that make no sense as a destination after signing in. */
const authPages = ["/login", "/forgot-password", "/reset-password"];

const MAX_LENGTH = 2048;

/**
 * Returns `value` as a safe path (`/path?query#hash`) or `fallback`. Refused: anything that is
 * not a string starting with a single "/", protocol-relative ("//host"), backslashes ("/\host",
 * which browsers treat as "//host"), control characters, over-long values, and the auth pages.
 */
export function safeNextPath(value: unknown, fallback = "/"): string {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_LENGTH) return fallback;
  if (!isSafeRelative(value)) return fallback;

  let url: URL;
  try {
    url = new URL(value, base);
  } catch {
    return fallback;
  }
  if (url.origin !== base) return fallback;
  if (authPages.some((page) => url.pathname === page || url.pathname.startsWith(`${page}/`))) {
    return fallback;
  }
  const result = `${url.pathname}${url.search}${url.hash}`;
  // Normalising dot segments can create a new "//" ("/.//evil.test" → "//evil.test"), which a
  // browser would follow to another host: the output gets the same checks as the input.
  return isSafeRelative(result) ? result : fallback;
}

function isSafeRelative(path: string): boolean {
  return path.startsWith("/") && !path.startsWith("//") && !/[\\\u0000-\u001f\u007f]/.test(path);
}

/** The sign-in URL that comes back to `path` afterwards. */
export function loginPathFor(path: string | null | undefined): string {
  const next = safeNextPath(path, "");
  return next && next !== "/" ? `/login?next=${encodeURIComponent(next)}` : "/login";
}
