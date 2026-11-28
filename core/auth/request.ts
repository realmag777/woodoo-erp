// Facts about the incoming request that the auth actions need: is it from our own pages
// (CSRF, DIRECTRICES 14.3), the client IP for rate limits, our origin for e-mail links.
import { isIP } from "node:net";

type HeaderReader = Pick<Headers, "get">;

function firstValue(value: string | null): string | null {
  const first = value?.split(",")[0]?.trim();
  return first ? first : null;
}

/** The host the browser asked for. Same rule as Next.js: X-Forwarded-Host, then Host. */
export function requestHost(headers: HeaderReader): string | null {
  return firstValue(headers.get("x-forwarded-host")) ?? firstValue(headers.get("host"));
}

/**
 * True when the request carries an Origin header naming this same host over http(s). Browsers
 * send Origin with every POST (server actions included); a missing Origin is refused.
 */
export function isSameOrigin(headers: HeaderReader): boolean {
  const origin = headers.get("origin");
  const host = requestHost(headers);
  if (!origin || !host || !URL.canParse(origin)) return false;
  const url = new URL(origin);
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  return url.host.toLowerCase() === host.toLowerCase();
}

/** `https://host` of this request, from a verified Origin header; null when not same-origin. */
export function requestOrigin(headers: HeaderReader): string | null {
  if (!isSameOrigin(headers)) return null;
  return new URL(headers.get("origin") as string).origin;
}

/**
 * The client IP for rate limits: the first X-Forwarded-For entry, else X-Real-IP, else
 * "unknown". The platform in front of the app must overwrite X-Forwarded-For (Vercel does;
 * `next start` alone keeps a client-sent value), see docs/progress.md.
 */
export function clientIp(headers: HeaderReader): string {
  const candidate =
    firstValue(headers.get("x-forwarded-for")) ?? firstValue(headers.get("x-real-ip"));
  if (!candidate) return "unknown";
  const ip = candidate.toLowerCase().replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/, "");
  return isIP(ip) ? ip : "unknown";
}

/** The bearer token of an API request (`Authorization: Bearer …`), or null. */
export function bearerToken(request: Pick<Request, "headers">): string | null {
  const match = /^Bearer\s+(\S{1,200})$/i.exec(request.headers.get("authorization")?.trim() ?? "");
  return match?.[1] ?? null;
}
