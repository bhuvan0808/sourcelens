// Fetches a user-supplied address from the server without opening a way into private networks
// (server-side request forgery). Every hop resolves the host once, refuses the request when any
// address is not public, then connects only to the addresses it checked (a pinned lookup, so DNS
// cannot answer differently between the check and the connection) and checks the connected
// socket's address again. Only http and https on ports 80 and 443, no credentials in the address,
// at most 3 redirects (each one checked like the first), 10 s to connect, 20 s in all, and at most
// IMPORT_LIMITS.maxFetchBytes read. Never log the address or the body (invariant 15).
import { lookup as dnsLookup } from "node:dns/promises";
import http, { type IncomingMessage } from "node:http";
import https from "node:https";
import { isIP, type LookupFunction } from "node:net";
import type { Readable } from "node:stream";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import { IMPORT_LIMITS } from "@sourcelens/shared";

export const USER_AGENT = "SourceLensBot/1.0 (+https://sourcelens-app.vercel.app)";
export const MAX_REDIRECTS = 3;
export const CONNECT_TIMEOUT_MS = 10_000;
export const TOTAL_TIMEOUT_MS = 20_000;

export type SafeFetchReason =
  /** The address is not a public http(s) address on port 80 or 443 without credentials. */
  | "invalid_url"
  /** The host resolves to (or is) a loopback, private, link-local or otherwise non-public address. */
  | "blocked_address"
  /** The host name does not resolve. */
  | "not_found"
  /** Connecting took longer than 10 s, or the whole fetch longer than 20 s. */
  | "timeout"
  /** The connection failed (refused, reset, TLS, malformed response, unknown content encoding). */
  | "unreachable"
  | "too_many_redirects"
  /** More than the byte limit. */
  | "too_large"
  /** The caller's signal fired (the client went away). */
  | "aborted";

/** Which rule refused an address (reason "invalid_url"). */
export type InvalidUrlDetail = "parse" | "scheme" | "credentials" | "port" | "length";

/** A refused or failed fetch. The message carries the reason only, never the address. */
export class SafeFetchError extends Error {
  readonly reason: SafeFetchReason;
  readonly detail: InvalidUrlDetail | undefined;
  constructor(reason: SafeFetchReason, detail?: InvalidUrlDetail) {
    super(`safe_fetch:${reason}${detail ? `:${detail}` : ""}`);
    this.name = "SafeFetchError";
    this.reason = reason;
    this.detail = detail;
  }
}

export interface ResolvedAddress {
  address: string;
  family: 4 | 6;
}

/** Resolves a host name to every address it has. */
export type Resolver = (hostname: string) => Promise<ResolvedAddress[]>;

/** What may be fetched. Production uses defaultFetchPolicy; tests inject their own. */
export interface FetchPolicy {
  resolve: Resolver;
  /** True when connecting to this address is allowed. */
  allowAddress: (address: string) => boolean;
  /** True when this port is allowed. */
  allowPort: (port: number) => boolean;
}

// ---------------------------------------------------------------------------------------------
// Address checks (pure).

/** IPv4 ranges that are never fetched: [first address, prefix length]. */
const BLOCKED_V4: ReadonlyArray<readonly [string, number]> = [
  ["0.0.0.0", 8], // "this network", unspecified
  ["10.0.0.0", 8], // private
  ["100.64.0.0", 10], // carrier-grade NAT
  ["127.0.0.0", 8], // loopback
  ["169.254.0.0", 16], // link-local, cloud metadata
  ["172.16.0.0", 12], // private
  ["192.0.0.0", 24], // IETF protocol assignments
  ["192.0.2.0", 24], // documentation
  ["192.88.99.0", 24], // 6to4 relay anycast
  ["192.168.0.0", 16], // private
  ["198.18.0.0", 15], // benchmarking
  ["198.51.100.0", 24], // documentation
  ["203.0.113.0", 24], // documentation
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved, broadcast
];

/** A dotted-quad IPv4 address as an unsigned 32-bit number, or null. */
function ipv4ToNumber(address: string): number | null {
  const parts = address.split(".");
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const octet = Number(part);
    if (octet > 255) return null;
    value = value * 256 + octet;
  }
  return value;
}

const BLOCKED_V4_RANGES = BLOCKED_V4.map(([base, bits]) => {
  const start = ipv4ToNumber(base) as number;
  return { start, end: start + 2 ** (32 - bits) - 1 };
});

function isPublicIPv4Number(value: number): boolean {
  return !BLOCKED_V4_RANGES.some((r) => value >= r.start && value <= r.end);
}

/** The eight 16-bit groups of an IPv6 address (an IPv4 tail is allowed), or null. */
export function parseIPv6(address: string): number[] | null {
  let text = address;
  const tail: number[] = [];
  if (text.includes(".")) {
    // An IPv4 tail ("::ffff:1.2.3.4") stands for the last two groups.
    const lastColon = text.lastIndexOf(":");
    if (lastColon < 0) return null;
    const v4 = ipv4ToNumber(text.slice(lastColon + 1));
    if (v4 === null) return null;
    tail.push(Math.floor(v4 / 65536), v4 % 65536);
    text = text.slice(0, lastColon + 1);
    if (!text.endsWith("::")) text = text.slice(0, -1);
  }
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const parse = (s: string): number[] | null => {
    if (s === "") return [];
    const groups: number[] = [];
    for (const g of s.split(":")) {
      if (!/^[0-9a-fA-F]{1,4}$/.test(g)) return null;
      groups.push(Number.parseInt(g, 16));
    }
    return groups;
  };
  const head = parse(halves[0] ?? "");
  const rest = halves.length === 2 ? parse(halves[1] ?? "") : [];
  if (!head || !rest) return null;
  const wanted = 8 - tail.length;
  let groups: number[];
  if (halves.length === 2) {
    // "::" stands for at least one group of zeros.
    const missing = wanted - head.length - rest.length;
    if (missing < 1) return null;
    groups = [...head, ...new Array<number>(missing).fill(0), ...rest];
  } else {
    if (head.length !== wanted) return null;
    groups = head;
  }
  return [...groups, ...tail];
}

function isPublicIPv6Groups(g: number[]): boolean {
  const [g0 = 0, g1 = 0, g2 = 0, g3 = 0, g4 = 0, g5 = 0, g6 = 0, g7 = 0] = g;
  const embeddedV4 = g6 * 65536 + g7;
  // IPv4-mapped (::ffff:a.b.c.d): the IPv4 rules decide.
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff) {
    return isPublicIPv4Number(embeddedV4);
  }
  // NAT64 well-known prefix (64:ff9b::/96): the embedded IPv4 address decides.
  if (g0 === 0x64 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
    return isPublicIPv4Number(embeddedV4);
  }
  // Only global unicast (2000::/3). Everything else is refused: ::, ::1, IPv4-compatible,
  // discard-only 100::/64, local NAT64 64:ff9b:1::/48, unique local fc00::/7, link-local
  // fe80::/10, site-local fec0::/10 and multicast ff00::/8.
  if ((g0 & 0xe000) !== 0x2000) return false;
  if (g0 === 0x2001 && g1 < 0x0200) return false; // IETF protocol assignments (Teredo, benchmarking)
  if (g0 === 0x2001 && g1 === 0x0db8) return false; // documentation
  if (g0 === 0x2002) return false; // 6to4, which embeds any IPv4 address
  if (g0 === 0x3fff && g1 < 0x1000) return false; // documentation (3fff::/20)
  return true;
}

/**
 * True only for a public unicast address that may be fetched. Loopback, private, link-local,
 * carrier-grade NAT, multicast, reserved, documentation and unspecified addresses are refused, in
 * IPv4 and IPv6 (including IPv4-mapped and NAT64 addresses, judged by the IPv4 address inside).
 * Anything that is not an IP address, or carries a zone index, is refused.
 */
export function isPublicAddress(address: string): boolean {
  const value = address.trim();
  if (value.includes("%")) return false;
  const kind = isIP(value);
  if (kind === 4) {
    const n = ipv4ToNumber(value);
    return n !== null && isPublicIPv4Number(n);
  }
  if (kind === 6) {
    const groups = parseIPv6(value);
    return groups !== null && isPublicIPv6Groups(groups);
  }
  return false;
}

// ---------------------------------------------------------------------------------------------
// Address and URL rules.

const systemResolver: Resolver = async (hostname) => {
  const found = await dnsLookup(hostname, { all: true, verbatim: true });
  return found.map((a) => ({ address: a.address, family: a.family === 6 ? 6 : 4 }));
};

export const defaultFetchPolicy: FetchPolicy = {
  resolve: systemResolver,
  allowAddress: isPublicAddress,
  allowPort: (port) => port === 80 || port === 443,
};

let policyOverride: FetchPolicy | undefined;

/**
 * Test hook: the policy the import routes use (for example a resolver that points a test host at
 * a local server). Refused in production.
 */
export function setFetchPolicyForTests(policy: FetchPolicy | undefined): void {
  if (process.env.NODE_ENV === "production") throw new Error("Not available in production.");
  policyOverride = policy;
}

function currentPolicy(): FetchPolicy {
  return policyOverride ?? defaultFetchPolicy;
}

/** URL.hostname without the brackets of an IPv6 literal. */
function bareHost(hostname: string): string {
  return hostname.startsWith("[") && hostname.endsWith("]") ? hostname.slice(1, -1) : hostname;
}

/** The port a request to this URL connects to. */
export function effectivePort(url: URL): number {
  if (url.port) return Number(url.port);
  return url.protocol === "https:" ? 443 : 80;
}

/**
 * Parses and checks an address before anything is resolved: http or https, no user name or
 * password, an allowed port, at most IMPORT_LIMITS.maxUrlLength characters. The fragment is
 * dropped (it is never sent). Throws SafeFetchError("invalid_url").
 */
export function checkFetchUrl(
  raw: string | URL,
  policy: Pick<FetchPolicy, "allowPort"> = currentPolicy(),
): URL {
  let url: URL;
  try {
    url = new URL(String(raw));
  } catch {
    throw new SafeFetchError("invalid_url", "parse");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new SafeFetchError("invalid_url", "scheme");
  }
  if (url.username !== "" || url.password !== "") {
    throw new SafeFetchError("invalid_url", "credentials");
  }
  if (bareHost(url.hostname) === "") throw new SafeFetchError("invalid_url", "parse");
  if (!policy.allowPort(effectivePort(url))) throw new SafeFetchError("invalid_url", "port");
  url.hash = "";
  if (url.href.length > IMPORT_LIMITS.maxUrlLength) {
    throw new SafeFetchError("invalid_url", "length");
  }
  return url;
}

// ---------------------------------------------------------------------------------------------
// The fetcher.

export interface SafeFetchOptions {
  /** The caller's signal (client disconnect). */
  signal?: AbortSignal;
  /** Bytes to read at most (after decompression). Default IMPORT_LIMITS.maxFetchBytes. */
  maxBytes?: number;
  /** The Accept header. */
  accept?: string;
  /** Replaces the module policy (tests). */
  policy?: FetchPolicy;
  connectTimeoutMs?: number;
  totalTimeoutMs?: number;
}

export interface SafeFetchResult {
  /** The address that answered, after redirects. */
  finalUrl: string;
  status: number;
  /** The Content-Type header as sent, or null. */
  contentType: string | null;
  /** The body for a 2xx answer; empty for any other status. */
  bytes: Uint8Array;
  redirects: number;
}

type Hop =
  | { kind: "redirect"; location: string }
  | { kind: "final"; status: number; contentType: string | null; bytes: Uint8Array };

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

/** Rejects with `onAbort()` when the signal fires first. */
function raceSignal<T>(promise: Promise<T>, signal: AbortSignal, onAbort: () => Error): Promise<T> {
  if (signal.aborted) return Promise.reject(onAbort());
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(onAbort());
    signal.addEventListener("abort", abort, { once: true });
    promise.then(
      (v) => {
        signal.removeEventListener("abort", abort);
        resolve(v);
      },
      (e: unknown) => {
        signal.removeEventListener("abort", abort);
        reject(e);
      },
    );
  });
}

/** Resolves the host (or takes the literal) and refuses it unless every address is allowed. */
async function resolveChecked(
  host: string,
  policy: FetchPolicy,
  signal: AbortSignal,
  timeoutError: () => SafeFetchError,
): Promise<ResolvedAddress[]> {
  const literal = isIP(host);
  let addresses: ResolvedAddress[];
  if (literal === 4 || literal === 6) {
    addresses = [{ address: host, family: literal }];
  } else {
    try {
      addresses = await raceSignal(policy.resolve(host), signal, timeoutError);
    } catch (err) {
      if (err instanceof SafeFetchError) throw err;
      throw new SafeFetchError("not_found");
    }
  }
  if (addresses.length === 0) throw new SafeFetchError("not_found");
  if (addresses.some((a) => !policy.allowAddress(a.address))) {
    throw new SafeFetchError("blocked_address");
  }
  return addresses;
}

/** A lookup that answers only with addresses already checked: no second DNS query. */
function pinnedLookup(addresses: ResolvedAddress[]): LookupFunction {
  return (_hostname, options, callback) => {
    const f = options.family;
    const family = f === 4 || f === "IPv4" ? 4 : f === 6 || f === "IPv6" ? 6 : 0;
    const list = family === 0 ? addresses : addresses.filter((a) => a.family === family);
    const first = list[0];
    if (!first) {
      const err: NodeJS.ErrnoException = new Error("No checked address for this family.");
      err.code = "ENOTFOUND";
      callback(err, "", 0);
      return;
    }
    if (options.all)
      callback(
        null,
        list.map((a) => ({ address: a.address, family: a.family })),
      );
    else callback(null, first.address, first.family);
  };
}

/** The body stream, decompressed when the server compressed it. The byte limit applies after. */
function decoded(res: IncomingMessage): Readable {
  const encoding = String(res.headers["content-encoding"] ?? "")
    .trim()
    .toLowerCase();
  if (encoding === "" || encoding === "identity") return res;
  const decoder =
    encoding === "gzip" || encoding === "x-gzip"
      ? createGunzip()
      : encoding === "deflate"
        ? createInflate()
        : encoding === "br"
          ? createBrotliDecompress()
          : null;
  if (!decoder) throw new SafeFetchError("unreachable");
  res.on("error", (err) => decoder.destroy(err));
  return res.pipe(decoder);
}

/** Reads the body, stopping (and failing) as soon as it passes maxBytes. */
async function readBody(res: IncomingMessage, maxBytes: number): Promise<Uint8Array> {
  const stream = decoded(res);
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of stream) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    total += buf.length;
    if (total > maxBytes) {
      res.destroy();
      stream.destroy();
      throw new SafeFetchError("too_large");
    }
    chunks.push(buf);
  }
  return new Uint8Array(Buffer.concat(chunks));
}

/** Network errors as reasons. SafeFetchErrors pass through. */
function asFetchError(
  err: unknown,
  callerSignal: AbortSignal | undefined,
  timedOut: () => boolean,
): SafeFetchError {
  if (callerSignal?.aborted) return new SafeFetchError("aborted");
  if (err instanceof SafeFetchError) return err;
  if (timedOut()) return new SafeFetchError("timeout");
  const name = err instanceof Error ? err.name : "";
  if (name === "AbortError") return new SafeFetchError("timeout");
  return new SafeFetchError("unreachable");
}

interface HopInput {
  url: URL;
  policy: FetchPolicy;
  signal: AbortSignal;
  maxBytes: number;
  accept: string;
  connectTimeoutMs: number;
}

async function requestOnce(input: HopInput): Promise<Hop> {
  const { url, policy, signal, maxBytes } = input;
  const host = bareHost(url.hostname);
  const connectDeadline = Date.now() + input.connectTimeoutMs;
  const connectTimer = AbortSignal.timeout(input.connectTimeoutMs);
  const addresses = await resolveChecked(
    host,
    policy,
    AbortSignal.any([signal, connectTimer]),
    () => new SafeFetchError("timeout"),
  );

  return new Promise<Hop>((resolve, reject) => {
    let settled = false;
    const fail = (err: SafeFetchError) => {
      if (settled) return;
      settled = true;
      clearTimeout(connectWatch);
      reject(err);
    };
    const done = (hop: Hop) => {
      if (settled) return;
      settled = true;
      clearTimeout(connectWatch);
      resolve(hop);
    };

    const client = url.protocol === "https:" ? https : http;
    const req = client.request({
      protocol: url.protocol,
      hostname: host,
      port: effectivePort(url),
      path: `${url.pathname}${url.search}`,
      method: "GET",
      headers: {
        "User-Agent": USER_AGENT,
        Accept: input.accept,
        "Accept-Encoding": "gzip, deflate, br",
        "Accept-Language": "en;q=0.9, *;q=0.5",
      },
      lookup: pinnedLookup(addresses),
      agent: false,
      signal,
    });

    // Resolving used part of the connect allowance; the rest bounds the TCP connection.
    const connectWatch = setTimeout(
      () => {
        const err = new SafeFetchError("timeout");
        req.destroy(err);
        fail(err);
      },
      Math.max(0, connectDeadline - Date.now()),
    );

    req.on("socket", (socket) => {
      socket.once("connect", () => {
        clearTimeout(connectWatch);
        // The address actually connected, checked again (it can only be one already checked).
        const remote = socket.remoteAddress;
        if (!remote || !policy.allowAddress(remote)) {
          const err = new SafeFetchError("blocked_address");
          req.destroy(err);
          fail(err);
        }
      });
    });

    req.on("response", (res) => {
      const status = res.statusCode ?? 0;
      const location = res.headers.location;
      if (REDIRECT_STATUSES.has(status) && typeof location === "string" && location !== "") {
        res.destroy();
        done({ kind: "redirect", location });
        return;
      }
      const contentType = res.headers["content-type"] ?? null;
      if (status < 200 || status >= 300) {
        res.destroy();
        done({ kind: "final", status, contentType, bytes: new Uint8Array() });
        return;
      }
      const declared = Number(res.headers["content-length"]);
      if (Number.isFinite(declared) && declared > maxBytes) {
        res.destroy();
        fail(new SafeFetchError("too_large"));
        return;
      }
      readBody(res, maxBytes).then(
        (bytes) => done({ kind: "final", status, contentType, bytes }),
        // A body cut short by the total deadline is a timeout; any other failure is not.
        (err: unknown) => fail(asFetchError(err, undefined, () => signal.aborted)),
      );
    });

    req.on("error", (err) => fail(asFetchError(err, undefined, () => false)));
    req.end();
  });
}

/**
 * GET a public address with the protections described at the top of this file. Resolves with the
 * final address, status, content type and (for a 2xx answer) the body. Throws SafeFetchError.
 */
export async function safeFetch(
  rawUrl: string,
  options: SafeFetchOptions = {},
): Promise<SafeFetchResult> {
  const policy = options.policy ?? currentPolicy();
  const maxBytes = options.maxBytes ?? IMPORT_LIMITS.maxFetchBytes;
  const total = AbortSignal.timeout(options.totalTimeoutMs ?? TOTAL_TIMEOUT_MS);
  const signal = options.signal ? AbortSignal.any([options.signal, total]) : total;
  const accept = options.accept ?? "*/*";
  const connectTimeoutMs = options.connectTimeoutMs ?? CONNECT_TIMEOUT_MS;

  let url = checkFetchUrl(rawUrl, policy);
  for (let redirects = 0; ; redirects++) {
    let hop: Hop;
    try {
      hop = await requestOnce({ url, policy, signal, maxBytes, accept, connectTimeoutMs });
    } catch (err) {
      throw asFetchError(err, options.signal, () => total.aborted);
    }
    if (hop.kind === "final") {
      return {
        finalUrl: url.href,
        status: hop.status,
        contentType: hop.contentType,
        bytes: hop.bytes,
        redirects,
      };
    }
    if (redirects >= MAX_REDIRECTS) throw new SafeFetchError("too_many_redirects");
    let next: URL;
    try {
      next = new URL(hop.location, url);
    } catch {
      throw new SafeFetchError("invalid_url", "parse");
    }
    url = checkFetchUrl(next, policy);
  }
}
