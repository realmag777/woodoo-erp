// Where a webhook may point (DIRECTRICES 14.4): an https URL whose host resolves only to public
// addresses — never localhost, private, link-local (the cloud metadata 169.254.169.254
// included), CGNAT, multicast or reserved ranges, IPv6 loopback, ULA or link-local, nor an IPv4
// one wrapped in IPv6 (mapped, NAT64, IPv4-compatible, and all of 6to4). Checked when a webhook
// is saved and again at every delivery, inside the HTTP agent's own `lookup`: the connection
// goes to the address that was checked, so a DNS answer that changes between the check and the
// connection (rebinding) changes nothing.
//
// Local testing only: WEBHOOK_ALLOW_HOSTS (`host:port` list) lets those exact hosts be reached
// over http or https at any address — honoured only when NODE_ENV is not "production".
import { BlockList, isIP } from "node:net";
import { lookup as dnsLookup, type LookupAddress } from "node:dns";

const blocked = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  blocked.addSubnet(network, prefix, "ipv4");
}
for (const [network, prefix] of [
  // The unspecified address, loopback and the deprecated IPv4-compatible ::a.b.c.d (::/96).
  ["::", 96],
  ["::1", 128],
  // 6to4 (2002::/16) wraps an IPv4 address in the prefix: 2002:7f00:1:: is 127.0.0.1.
  ["2002::", 16],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
  ["2001:db8::", 32],
] as const) {
  blocked.addSubnet(network, prefix, "ipv6");
}

/** IPv4 wrapped in IPv6 (`::ffff:10.0.0.1`, NAT64 `64:ff9b::a00:1`), as IPv4; else null. */
function embeddedIpv4(address: string): string | null {
  const lower = address.toLowerCase();
  const dotted = /^(?:::ffff:|64:ff9b::)(\d+\.\d+\.\d+\.\d+)$/.exec(lower);
  if (dotted) return dotted[1] as string;
  const hex = /^(?:::ffff:|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(lower);
  if (!hex) return null;
  const high = parseInt(hex[1] as string, 16);
  const low = parseInt(hex[2] as string, 16);
  return [high >> 8, high & 255, low >> 8, low & 255].join(".");
}

/** True for an address a webhook may never reach (or one that is not an IP at all). */
export function isBlockedAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return blocked.check(address, "ipv4");
  if (family === 6) {
    const inner = embeddedIpv4(address);
    if (inner) return blocked.check(inner, "ipv4");
    return blocked.check(address, "ipv6");
  }
  return true;
}

export interface WebhookTargetPolicy {
  /** `host:port` entries reachable over http and at any address (local tests only). */
  readonly allowHosts: readonly string[];
}

/** The policy of this process: the allow-list only outside production. */
export function targetPolicy(env: NodeJS.ProcessEnv = process.env): WebhookTargetPolicy {
  if (env.NODE_ENV === "production") return { allowHosts: [] };
  return {
    allowHosts: (env.WEBHOOK_ALLOW_HOSTS ?? "")
      .split(",")
      .map((entry) => entry.trim().toLowerCase())
      .filter((entry) => entry.length > 0),
  };
}

/** `host:port` of a URL (default ports filled in). */
function hostPort(url: URL): string {
  const port = url.port || (url.protocol === "https:" ? "443" : "80");
  return `${url.hostname.toLowerCase()}:${port}`;
}

export function isAllowListed(url: URL, policy: WebhookTargetPolicy): boolean {
  return policy.allowHosts.includes(hostPort(url));
}

export type UrlProblem = "invalid" | "not_https" | "credentials" | "blocked_address";

/** The URL's own problems (before any DNS): parsed, https, no user or password, not a bad IP. */
export function urlProblem(text: string, policy: WebhookTargetPolicy): UrlProblem | null {
  if (text.length > 2000 || !URL.canParse(text)) return "invalid";
  const url = new URL(text);
  const allowed = isAllowListed(url, policy);
  if (url.protocol !== "https:" && !(allowed && url.protocol === "http:")) return "not_https";
  if (url.username || url.password) return "credentials";
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (!allowed && (host === "localhost" || host.endsWith(".localhost"))) return "blocked_address";
  if (!allowed && isIP(host) && isBlockedAddress(host)) return "blocked_address";
  return null;
}

export type Resolver = (host: string) => Promise<readonly LookupAddress[]>;

/** The system resolver: every address of `host`. */
export const systemResolver: Resolver = (host) =>
  new Promise((resolve, reject) =>
    dnsLookup(host, { all: true, verbatim: true }, (error, addresses) =>
      error ? reject(error) : resolve(addresses),
    ),
  );

export class BlockedAddressError extends Error {
  readonly code = "blocked_address";
}

/** The addresses of `host` when all of them are allowed; BlockedAddressError otherwise. */
export async function vettedAddresses(
  host: string,
  allowed: boolean,
  resolver: Resolver,
): Promise<readonly LookupAddress[]> {
  const bare = host.replace(/^\[|\]$/g, "");
  const family = isIP(bare);
  const addresses = family ? [{ address: bare, family }] : await resolver(bare);
  if (addresses.length === 0) throw new BlockedAddressError("no address");
  if (!allowed && addresses.some((entry) => isBlockedAddress(entry.address))) {
    throw new BlockedAddressError("blocked address");
  }
  return addresses;
}

type LookupCallback = (
  error: NodeJS.ErrnoException | null,
  address: string | LookupAddress[],
  family?: number,
) => void;

/**
 * The `lookup` option of http(s).request: resolves, refuses when any address is blocked (unless
 * the host is allow-listed), and hands the socket the checked address.
 */
export function safeLookup(allowed: boolean, resolver: Resolver = systemResolver) {
  return (host: string, options: { all?: boolean }, callback: LookupCallback): void => {
    vettedAddresses(host, allowed, resolver).then(
      (addresses) => {
        if (options.all) callback(null, [...addresses]);
        else callback(null, addresses[0]?.address ?? "", addresses[0]?.family ?? 4);
      },
      (error: NodeJS.ErrnoException) => callback(error, ""),
    );
  };
}
