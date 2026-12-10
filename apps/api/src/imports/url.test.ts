import { describe, expect, it } from "vitest";
import { HttpError } from "../lib/errors.js";
import { SafeFetchError, type SafeFetchResult } from "./safe-fetch.js";
import {
  decodeBody,
  type Fetcher,
  fetchErrorToHttp,
  importFromUrl,
  looksLikePdf,
  mediaTypeOf,
  NO_READABLE_TEXT,
  readWebPage,
  statusToHttp,
  titleFromUrl,
  webSourceLine,
} from "./url.js";

const PARAGRAPH =
  "The survey team measured water quality at twelve stations along the river during the spring, " +
  "and dissolved oxygen stayed above the threshold at every station except the two below the weir.";

const ARTICLE = `<!doctype html><html><head><title>River survey</title></head><body>
<nav>Home | About</nav><article><h1>River survey</h1><p>${PARAGRAPH}</p><p>${PARAGRAPH}</p></article>
<footer>Footer</footer></body></html>`;

function answer(
  body: string | Uint8Array,
  contentType: string | null,
  extra: Partial<SafeFetchResult> = {},
): Fetcher {
  return async (url) => ({
    finalUrl: url,
    status: 200,
    contentType,
    bytes: typeof body === "string" ? new Uint8Array(Buffer.from(body)) : body,
    redirects: 0,
    ...extra,
  });
}

async function refusal(promise: Promise<unknown>): Promise<HttpError> {
  try {
    await promise;
  } catch (err) {
    if (err instanceof HttpError) return err;
    throw err;
  }
  throw new Error("expected a refusal");
}

const pdfBytes = new Uint8Array(Buffer.from("%PDF-1.4\n% test\n"));

describe("importFromUrl", () => {
  it("reads a web page's article into a PDF, keeping the final address", async () => {
    const result = await importFromUrl("https://short.test/x", {
      fetcher: answer(ARTICLE, "text/html; charset=utf-8", {
        finalUrl: "https://site.test/articles/river",
        redirects: 1,
      }),
      now: new Date("2026-12-10T12:00:00Z"),
    });
    expect(result.sourceKind).toBe("web");
    expect(result.title).toBe("River survey");
    expect(result.sourceUrl).toBe("https://site.test/articles/river");
    expect(looksLikePdf(result.bytes)).toBe(true);
    expect(result.pageCount).toBeGreaterThanOrEqual(1);
    expect(result.stats).toMatchObject({ status: 200, redirects: 1 });
    expect(result.stats.chars).toBeGreaterThan(300);
  });

  it("keeps a linked PDF as it is, also when the server calls it octet-stream", async () => {
    for (const type of ["application/pdf", "application/octet-stream", null]) {
      const result = await importFromUrl("https://site.test/files/Annual%20Report_2026.pdf", {
        fetcher: answer(pdfBytes, type),
      });
      expect(result.sourceKind).toBe("pdf");
      expect(result.bytes).toBe(pdfBytes);
      expect(result.pageCount).toBeNull();
      expect(result.title).toBe("Annual Report 2026");
    }
  });

  it("refuses a file that claims to be a PDF but is not one", async () => {
    const err = await refusal(
      importFromUrl("https://site.test/a.pdf", {
        fetcher: answer("<html></html>", "application/pdf"),
      }),
    );
    expect(err.code).toBe("unsupported_type");
  });

  it("reads plain text as paragraphs, and sniffs HTML sent without a type", async () => {
    const text = await importFromUrl("https://site.test/notes.txt", {
      fetcher: answer(`${PARAGRAPH}\n\n${PARAGRAPH}`, "text/plain"),
    });
    expect(text.sourceKind).toBe("web");
    expect(text.title).toBe("notes.txt");
    const markdown = await importFromUrl("https://site.test/README.md", {
      fetcher: answer(`# Title\n\n${PARAGRAPH}\n\n${PARAGRAPH}`, "text/markdown; charset=utf-8"),
    });
    expect(markdown.sourceKind).toBe("web");
    const sniffed = await importFromUrl("https://site.test/page", {
      fetcher: answer(ARTICLE, null),
    });
    expect(sniffed.sourceKind).toBe("web");
  });

  it("answers 415 for other types", async () => {
    for (const type of ["image/png", "application/json", "video/mp4"]) {
      const err = await refusal(
        importFromUrl("https://site.test/x", { fetcher: answer("{}", type) }),
      );
      expect(err.code).toBe("unsupported_type");
      expect(err.status).toBe(415);
    }
  });

  it("answers 400 for a page without readable text", async () => {
    const shell = '<html><body><div id="app"></div><script>start()</script></body></html>';
    const err = await refusal(
      importFromUrl("https://site.test/app", { fetcher: answer(shell, "text/html") }),
    );
    expect(err.code).toBe("invalid_input");
    expect(err.message).toBe(NO_READABLE_TEXT);
  });

  it("refuses a page whose text the PDF fonts cannot draw", async () => {
    const japanese = "川の水質調査では十二の地点で溶存酸素を測定しました。".repeat(20);
    const err = await refusal(
      importFromUrl("https://site.test/ja", {
        fetcher: answer(`<html><body><p>${japanese}</p></body></html>`, "text/html"),
      }),
    );
    expect(err.code).toBe("unsupported_type");
  });

  it("maps site statuses and fetch failures to safe messages", async () => {
    const notFound = await refusal(
      importFromUrl("https://site.test/x", { fetcher: answer("", "text/html", { status: 404 }) }),
    );
    expect(notFound.code).toBe("invalid_input");
    const broken = await refusal(
      importFromUrl("https://site.test/x", { fetcher: answer("", "text/html", { status: 503 }) }),
    );
    expect(broken.retryable).toBe(true);
    const failing = (reason: ConstructorParameters<typeof SafeFetchError>[0]): Fetcher => {
      return async () => {
        throw new SafeFetchError(reason);
      };
    };
    const blocked = await refusal(
      importFromUrl("https://x.test", { fetcher: failing("blocked_address") }),
    );
    const missing = await refusal(
      importFromUrl("https://x.test", { fetcher: failing("not_found") }),
    );
    expect(blocked.message).toBe(missing.message);
    expect(
      (await refusal(importFromUrl("https://x.test", { fetcher: failing("too_large") }))).status,
    ).toBe(413);
    expect(
      (await refusal(importFromUrl("https://x.test", { fetcher: failing("timeout") }))).code,
    ).toBe("deadline_exceeded");
  });

  it("never puts the address or page text in an error message", async () => {
    const secret = "https://intranet.test/payroll?token=abc123";
    for (const err of [
      fetchErrorToHttp(new SafeFetchError("blocked_address")),
      fetchErrorToHttp(new SafeFetchError("invalid_url", "credentials")),
      statusToHttp(500),
      await refusal(importFromUrl(secret, { fetcher: answer("x", "image/png") })),
    ]) {
      expect(err.message).not.toContain("intranet");
      expect(err.message).not.toContain("abc123");
    }
  });
});

describe("helpers", () => {
  it("reads the media type", () => {
    expect(mediaTypeOf("Text/HTML; charset=UTF-8")).toBe("text/html");
    expect(mediaTypeOf(null)).toBe("");
  });

  it("decodes by the header charset, then the BOM, then a meta tag, else UTF-8", () => {
    const latin1 = new Uint8Array([0x63, 0x61, 0x66, 0xe9]); // "café" in windows-1252
    expect(decodeBody(latin1, "text/plain; charset=windows-1252", false)).toBe("café");
    const meta = new Uint8Array([
      ...Buffer.from('<html><head><meta charset="iso-8859-1"></head><body>caf'),
      0xe9,
    ]);
    expect(decodeBody(meta, "text/html", true).endsWith("café")).toBe(true);
    const bom = new Uint8Array([0xef, 0xbb, 0xbf, ...Buffer.from("café")]);
    expect(decodeBody(bom, "text/plain; charset=windows-1252", false)).toBe("café");
    expect(
      decodeBody(new Uint8Array(Buffer.from("café")), "text/plain; charset=nonsense", false),
    ).toBe("café");
  });

  it("makes titles from the address", () => {
    expect(titleFromUrl("https://site.test/files/Annual%20Report_2026.pdf", /\.pdf$/i)).toBe(
      "Annual Report 2026",
    );
    expect(titleFromUrl("https://www.site.test/", null)).toBe("site.test");
  });

  it("falls back to the page title, then the host, when Readability finds no title", () => {
    const page = readWebPage(
      `<html><head><title> Plain   page </title></head><body><p>${PARAGRAPH}</p></body></html>`,
      "https://site.test/",
    );
    expect(page.title).toBe("Plain page");
    const untitled = readWebPage(
      `<html><body><p>${PARAGRAPH}</p></body></html>`,
      "https://www.site.test/x",
    );
    expect(untitled.title).toBe("site.test");
  });

  it("writes the source line with the final address and the date", () => {
    expect(webSourceLine("https://site.test/a", new Date("2026-12-10T23:30:00Z"))).toBe(
      "Web page: https://site.test/a · Read on 10 December 2026",
    );
  });
});
