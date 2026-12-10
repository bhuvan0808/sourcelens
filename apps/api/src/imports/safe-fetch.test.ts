import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { gzipSync } from "node:zlib";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  checkFetchUrl,
  defaultFetchPolicy,
  type FetchPolicy,
  isPublicAddress,
  parseIPv6,
  type ResolvedAddress,
  SafeFetchError,
  safeFetch,
  USER_AGENT,
} from "./safe-fetch.js";

// Server-side request forgery is the risk here, so the address rules are tested on their own and
// the fetcher is tested against a local server reached only through an injected resolver.

describe("isPublicAddress", () => {
  const refused = [
    // IPv4: this network, private, carrier-grade NAT, loopback, link-local and cloud metadata,
    // IETF, documentation, 6to4 relay, benchmarking, multicast, reserved and broadcast.
    "0.0.0.0",
    "0.255.255.255",
    "10.0.0.1",
    "10.255.255.255",
    "100.64.0.1",
    "100.127.255.255",
    "127.0.0.1",
    "127.1.2.3",
    "169.254.0.1",
    "169.254.169.254",
    "172.16.0.1",
    "172.31.255.255",
    "192.0.0.8",
    "192.0.2.10",
    "192.88.99.1",
    "192.168.0.1",
    "192.168.255.255",
    "198.18.0.1",
    "198.19.255.255",
    "198.51.100.7",
    "203.0.113.9",
    "224.0.0.1",
    "239.255.255.250",
    "240.0.0.1",
    "255.255.255.255",
    // IPv6: unspecified, loopback, unique local, link-local, site-local, multicast, documentation,
    // 6to4, Teredo, discard, IPv4-compatible, and IPv4-mapped or NAT64 forms of private IPv4.
    "::",
    "::1",
    "0:0:0:0:0:0:0:1",
    "fc00::1",
    "fd12:3456:789a::1",
    "fe80::1",
    "febf:ffff::1",
    "fec0::1",
    "ff02::1",
    "2001:db8::1",
    "3fff::1",
    "2002:7f00:1::1",
    "2001::1",
    "100::1",
    "::127.0.0.1",
    "::ffff:127.0.0.1",
    "::ffff:7f00:1",
    "::ffff:10.0.0.1",
    "::ffff:169.254.169.254",
    "::ffff:a9fe:a9fe",
    "::ffff:0.0.0.0",
    "64:ff9b::7f00:1",
    "64:ff9b::a9fe:a9fe",
    "64:ff9b:1::1",
    "fe80::1%eth0",
    // Not an IP address at all.
    "",
    "localhost",
    "example.com",
    "1.2.3",
    "256.1.1.1",
    "01.2.3.4",
  ];
  it.each(refused)("refuses %j", (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });

  const allowed = [
    "8.8.8.8",
    "1.1.1.1",
    "93.184.216.34",
    "100.63.255.255",
    "100.128.0.0",
    "126.255.255.255",
    "128.0.0.1",
    "169.253.255.255",
    "169.255.0.1",
    "172.15.255.255",
    "172.32.0.0",
    "192.167.255.255",
    "192.169.0.0",
    "198.17.255.255",
    "198.20.0.0",
    "223.255.255.255",
    "2001:4860:4860::8888",
    "2606:4700:4700::1111",
    "2a00:1450:4001:80b::200e",
    "::ffff:8.8.8.8",
    "64:ff9b::808:808",
  ];
  it.each(allowed)("allows %j", (address) => {
    expect(isPublicAddress(address)).toBe(true);
  });
});

describe("parseIPv6", () => {
  it("expands :: and IPv4 tails", () => {
    expect(parseIPv6("::")).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
    expect(parseIPv6("1::")).toEqual([1, 0, 0, 0, 0, 0, 0, 0]);
    expect(parseIPv6("::ffff:1.2.3.4")).toEqual([0, 0, 0, 0, 0, 0xffff, 0x0102, 0x0304]);
    expect(parseIPv6("2001:db8::8:800:200c:417a")).toEqual([
      0x2001, 0xdb8, 0, 0, 8, 0x800, 0x200c, 0x417a,
    ]);
  });

  it("rejects malformed addresses", () => {
    expect(parseIPv6("1:::2")).toBeNull();
    expect(parseIPv6("1::2::3")).toBeNull();
    expect(parseIPv6("1:2:3:4:5:6:7:8:9")).toBeNull();
    expect(parseIPv6("1:2:3:4:5:6:7")).toBeNull();
    expect(parseIPv6("12345::")).toBeNull();
    expect(parseIPv6("::ffff:1.2.3")).toBeNull();
  });
});

describe("checkFetchUrl", () => {
  const reason = (raw: string) => {
    try {
      checkFetchUrl(raw, defaultFetchPolicy);
      return "ok";
    } catch (err) {
      return err instanceof SafeFetchError ? `${err.reason}:${err.detail}` : "other";
    }
  };

  it("accepts http and https on the standard ports and drops the fragment", () => {
    expect(checkFetchUrl("https://example.com/a?b=1#top", defaultFetchPolicy).href).toBe(
      "https://example.com/a?b=1",
    );
    expect(reason("http://example.com:80/")).toBe("ok");
    expect(reason("https://example.com:443/")).toBe("ok");
  });

  it("refuses other schemes, credentials, ports and long addresses", () => {
    expect(reason("ftp://example.com/file")).toBe("invalid_url:scheme");
    expect(reason("file:///etc/passwd")).toBe("invalid_url:scheme");
    expect(reason("javascript:alert(1)")).toBe("invalid_url:scheme");
    expect(reason("gopher://example.com:70/")).toBe("invalid_url:scheme");
    expect(reason("http://user:secret@example.com/")).toBe("invalid_url:credentials");
    expect(reason("http://user@example.com/")).toBe("invalid_url:credentials");
    expect(reason("http://example.com:8080/")).toBe("invalid_url:port");
    expect(reason("https://example.com:22/")).toBe("invalid_url:port");
    expect(reason("http://example.com:443/")).toBe("ok");
    expect(reason(`https://example.com/${"a".repeat(2100)}`)).toBe("invalid_url:length");
    expect(reason("not a url")).toBe("invalid_url:parse");
  });
});

// ---------------------------------------------------------------------------------------------
// The fetcher against a local server.

let server: Server;
let port = 0;
const seen: { path: string; userAgent: string | undefined }[] = [];

function handle(req: IncomingMessage, res: import("node:http").ServerResponse) {
  seen.push({ path: req.url ?? "", userAgent: req.headers["user-agent"] });
  const path = req.url ?? "/";
  if (path === "/hello") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end("<p>hello</p>");
  } else if (path === "/big") {
    res.writeHead(200, { "Content-Type": "text/plain", "Content-Length": "5000" });
    res.end("x".repeat(5000));
  } else if (path === "/big-chunked") {
    res.writeHead(200, { "Content-Type": "text/plain" });
    for (let i = 0; i < 10; i++) res.write("y".repeat(500));
    res.end();
  } else if (path === "/gzip") {
    res.writeHead(200, { "Content-Type": "text/plain", "Content-Encoding": "gzip" });
    res.end(gzipSync(Buffer.from("compressed body")));
  } else if (path === "/bomb") {
    // 1 KB on the wire, 2 MB once decompressed.
    res.writeHead(200, { "Content-Type": "text/plain", "Content-Encoding": "gzip" });
    res.end(gzipSync(Buffer.alloc(2_000_000, 0x61)));
  } else if (path === "/to-hello") {
    res.writeHead(302, { Location: "/hello" });
    res.end();
  } else if (path === "/to-metadata") {
    res.writeHead(302, { Location: "http://metadata.test/latest/meta-data/" });
    res.end();
  } else if (path === "/to-loopback-literal") {
    res.writeHead(301, { Location: `http://127.0.0.1:${port}/hello` });
    res.end();
  } else if (path === "/to-credentials") {
    res.writeHead(302, { Location: `http://user:pw@docs.test:${port}/hello` });
    res.end();
  } else if (path === "/to-ftp") {
    res.writeHead(302, { Location: "ftp://docs.test/file" });
    res.end();
  } else if (path === "/to-port") {
    res.writeHead(307, { Location: "http://docs.test:6379/" });
    res.end();
  } else if (path === "/loop") {
    res.writeHead(302, { Location: "/loop" });
    res.end();
  } else if (path === "/missing") {
    res.writeHead(404, { "Content-Type": "text/html" });
    res.end("not here");
  } else if (path === "/slow") {
    // Never answers; the fetcher's own timeout must end it.
  } else if (path === "/trickle") {
    // Answers, then sends the body so slowly that it never ends.
    res.writeHead(200, { "Content-Type": "text/plain" });
    res.write("a");
  } else {
    res.writeHead(500);
    res.end();
  }
}

beforeAll(async () => {
  server = createServer(handle);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  seen.length = 0;
});

function resolverFor(map: Record<string, string[]>, calls?: string[]) {
  return async (host: string): Promise<ResolvedAddress[]> => {
    calls?.push(host);
    const found = map[host];
    if (!found) throw Object.assign(new Error("ENOTFOUND"), { code: "ENOTFOUND" });
    return found.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
  };
}

/** The production rules (public addresses only) with an injected resolver and the test port. */
function strictPolicy(map: Record<string, string[]>): FetchPolicy {
  return {
    resolve: resolverFor(map),
    allowAddress: isPublicAddress,
    allowPort: (p) => p === 80 || p === 443 || p === port,
  };
}

/** Public addresses plus the test server's 127.0.0.1, so redirects can be followed and judged. */
function localPolicy(map: Record<string, string[]>, calls?: string[]): FetchPolicy {
  return {
    resolve: resolverFor(map, calls),
    allowAddress: (a) => a === "127.0.0.1" || isPublicAddress(a),
    allowPort: (p) => p === 80 || p === 443 || p === port,
  };
}

const HOSTS = {
  "docs.test": ["127.0.0.1"],
  "evil.test": ["127.0.0.1"],
  "metadata.test": ["169.254.169.254"],
  "mixed.test": ["93.184.216.34", "127.0.0.1"],
  "private.test": ["10.1.2.3"],
  "v6loop.test": ["::1"],
  "mapped.test": ["::ffff:127.0.0.1"],
};

async function failure(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
    return "resolved";
  } catch (err) {
    return err instanceof SafeFetchError ? err.reason : `other:${String(err)}`;
  }
}

describe("safeFetch: refused addresses", () => {
  it("refuses a host name that resolves to loopback, without connecting", async () => {
    const policy = strictPolicy(HOSTS);
    expect(await failure(safeFetch(`http://evil.test:${port}/hello`, { policy }))).toBe(
      "blocked_address",
    );
    expect(seen).toHaveLength(0);
  });

  it("refuses a host name that resolves to the cloud metadata address", async () => {
    const policy = strictPolicy(HOSTS);
    expect(await failure(safeFetch("http://metadata.test/latest/meta-data/", { policy }))).toBe(
      "blocked_address",
    );
  });

  it("refuses a host when any of its addresses is private", async () => {
    const policy = strictPolicy(HOSTS);
    expect(await failure(safeFetch(`http://mixed.test:${port}/hello`, { policy }))).toBe(
      "blocked_address",
    );
    expect(await failure(safeFetch("https://private.test/", { policy }))).toBe("blocked_address");
    expect(await failure(safeFetch("https://v6loop.test/", { policy }))).toBe("blocked_address");
    expect(await failure(safeFetch("https://mapped.test/", { policy }))).toBe("blocked_address");
    expect(seen).toHaveLength(0);
  });

  it("refuses IP literals in every spelling of loopback", async () => {
    const policy = strictPolicy(HOSTS);
    for (const url of [
      `http://127.0.0.1:${port}/hello`,
      `http://[::1]:${port}/hello`,
      `http://[::ffff:127.0.0.1]:${port}/hello`,
      `http://2130706433:${port}/hello`,
      `http://0x7f.1:${port}/hello`,
      `http://0177.0.0.1:${port}/hello`,
      "http://169.254.169.254/latest/meta-data/",
      "http://[fd00::1]/",
      "http://0.0.0.0/",
    ]) {
      expect(await failure(safeFetch(url, { policy })), url).toBe("blocked_address");
    }
    expect(seen).toHaveLength(0);
  });

  it("reports a name that does not resolve", async () => {
    const policy = strictPolicy(HOSTS);
    expect(await failure(safeFetch("https://nowhere.test/", { policy }))).toBe("not_found");
  });

  it("refuses bad addresses before resolving them", async () => {
    const calls: string[] = [];
    const policy = localPolicy(HOSTS, calls);
    expect(await failure(safeFetch("ftp://docs.test/", { policy }))).toBe("invalid_url");
    expect(await failure(safeFetch(`http://u:p@docs.test:${port}/`, { policy }))).toBe(
      "invalid_url",
    );
    expect(await failure(safeFetch("http://docs.test:6379/", { policy }))).toBe("invalid_url");
    expect(calls).toHaveLength(0);
  });
});

describe("safeFetch: fetching and redirects", () => {
  it("fetches through the checked address and sends the bot User-Agent", async () => {
    const calls: string[] = [];
    const policy = localPolicy(HOSTS, calls);
    const res = await safeFetch(`http://docs.test:${port}/hello`, { policy });
    expect(res.status).toBe(200);
    expect(res.contentType).toBe("text/html; charset=utf-8");
    expect(Buffer.from(res.bytes).toString()).toBe("<p>hello</p>");
    expect(res.finalUrl).toBe(`http://docs.test:${port}/hello`);
    expect(seen[0]?.userAgent).toBe(USER_AGENT);
    // One resolution per hop: the connection uses the checked address, not a second lookup.
    expect(calls).toEqual(["docs.test"]);
  });

  it("follows a redirect and checks the new hop again", async () => {
    const calls: string[] = [];
    const policy = localPolicy(HOSTS, calls);
    const res = await safeFetch(`http://docs.test:${port}/to-hello`, { policy });
    expect(res.status).toBe(200);
    expect(res.redirects).toBe(1);
    expect(res.finalUrl).toBe(`http://docs.test:${port}/hello`);
    expect(calls).toEqual(["docs.test", "docs.test"]);
  });

  it("refuses a redirect to the cloud metadata address", async () => {
    const policy = localPolicy(HOSTS);
    expect(await failure(safeFetch(`http://docs.test:${port}/to-metadata`, { policy }))).toBe(
      "blocked_address",
    );
  });

  it("refuses a redirect to a loopback literal under the production rules", async () => {
    // The first hop is allowed only by the test policy; the redirect target is judged by the
    // production rule, which never allows loopback.
    const policy: FetchPolicy = {
      ...localPolicy(HOSTS),
      allowAddress: (a) => (a === "127.0.0.1" && seen.length === 0 ? true : isPublicAddress(a)),
    };
    expect(
      await failure(safeFetch(`http://docs.test:${port}/to-loopback-literal`, { policy })),
    ).toBe("blocked_address");
    expect(seen.map((s) => s.path)).toEqual(["/to-loopback-literal"]);
  });

  it("refuses redirects to credentials, other schemes and other ports", async () => {
    const policy = localPolicy(HOSTS);
    expect(await failure(safeFetch(`http://docs.test:${port}/to-credentials`, { policy }))).toBe(
      "invalid_url",
    );
    expect(await failure(safeFetch(`http://docs.test:${port}/to-ftp`, { policy }))).toBe(
      "invalid_url",
    );
    expect(await failure(safeFetch(`http://docs.test:${port}/to-port`, { policy }))).toBe(
      "invalid_url",
    );
  });

  it("stops after three redirects", async () => {
    const policy = localPolicy(HOSTS);
    expect(await failure(safeFetch(`http://docs.test:${port}/loop`, { policy }))).toBe(
      "too_many_redirects",
    );
    // The first request and three redirects followed.
    expect(seen).toHaveLength(4);
  });

  it("returns other statuses without a body", async () => {
    const policy = localPolicy(HOSTS);
    const res = await safeFetch(`http://docs.test:${port}/missing`, { policy });
    expect(res.status).toBe(404);
    expect(res.bytes.byteLength).toBe(0);
  });
});

describe("safeFetch: limits", () => {
  it("refuses a body over the byte limit, declared or streamed", async () => {
    const policy = localPolicy(HOSTS);
    expect(
      await failure(safeFetch(`http://docs.test:${port}/big`, { policy, maxBytes: 1000 })),
    ).toBe("too_large");
    expect(
      await failure(safeFetch(`http://docs.test:${port}/big-chunked`, { policy, maxBytes: 1000 })),
    ).toBe("too_large");
    const ok = await safeFetch(`http://docs.test:${port}/big`, { policy, maxBytes: 5000 });
    expect(ok.bytes.byteLength).toBe(5000);
  });

  it("decompresses gzip and applies the limit after decompression", async () => {
    const policy = localPolicy(HOSTS);
    const res = await safeFetch(`http://docs.test:${port}/gzip`, { policy });
    expect(Buffer.from(res.bytes).toString()).toBe("compressed body");
    expect(
      await failure(safeFetch(`http://docs.test:${port}/bomb`, { policy, maxBytes: 100_000 })),
    ).toBe("too_large");
  });

  it("times out a server that never answers", async () => {
    const policy = localPolicy(HOSTS);
    const started = Date.now();
    expect(
      await failure(safeFetch(`http://docs.test:${port}/slow`, { policy, totalTimeoutMs: 300 })),
    ).toBe("timeout");
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it("times out a body that never ends", async () => {
    const policy = localPolicy(HOSTS);
    expect(
      await failure(safeFetch(`http://docs.test:${port}/trickle`, { policy, totalTimeoutMs: 300 })),
    ).toBe("timeout");
  });

  it("stops when the caller's signal fires", async () => {
    const policy = localPolicy(HOSTS);
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 100);
    expect(
      await failure(
        safeFetch(`http://docs.test:${port}/slow`, { policy, signal: controller.signal }),
      ),
    ).toBe("aborted");
  });
});
