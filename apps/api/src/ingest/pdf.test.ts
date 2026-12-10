import { afterEach, describe, expect, it, vi } from "vitest";
import { fixtureBytes, notAPdfBytes } from "../../test/fixtures/load.js";
import { ROTATED_PAGES } from "../../test/fixtures/raw-pdf.js";
import { IngestError } from "./errors.js";
import { extractPages, IMAGE_PROBE_MAX_CHARS, looksLikePdf } from "./pdf.js";
import type { ParsedPage } from "./types.js";

const EPSILON = 1e-6;

function expectPercentages(pages: ParsedPage[]): void {
  for (const page of pages) {
    for (const run of page.runs) {
      for (const value of [run.x, run.y, run.w, run.h, run.bx, run.by]) {
        expect(value).toBeGreaterThanOrEqual(0);
        expect(value).toBeLessThanOrEqual(100);
      }
      expect(run.x + run.w).toBeLessThanOrEqual(100 + EPSILON);
      expect(run.y + run.h).toBeLessThanOrEqual(100 + EPSILON);
    }
  }
}

async function failure(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("expected the promise to reject");
}

async function ingestError(promise: Promise<unknown>): Promise<IngestError> {
  const error = await failure(promise);
  expect(error).toBeInstanceOf(IngestError);
  return error as IngestError;
}

describe("extractPages", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("reads every page of a text PDF, with coordinates in percent of the page", async () => {
    const { numPages, pages } = await extractPages(fixtureBytes("contract"), { maxPages: 500 });
    expect(numPages).toBe(8);
    expect(pages.map((p) => p.pageNo)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    for (const page of pages) {
      expect(page.width).toBeGreaterThan(500);
      expect(page.height).toBeGreaterThan(page.width);
      expect(page.rotation).toBe(0);
      expect(page.runs.length).toBeGreaterThan(10);
      expect(page.charCount).toBeGreaterThan(IMAGE_PROBE_MAX_CHARS);
      // Pages with plenty of text are not probed for images.
      expect(page.hasImage).toBeNull();
    }
    expectPercentages(pages);
  });

  it("counts the pages of each fixture", async () => {
    const counts: Array<[Parameters<typeof fixtureBytes>[0], number]> = [
      ["two-column", 2],
      ["scanned", 1],
      ["with-empty-page", 3],
      ["rotated", 4],
    ];
    for (const [name, expected] of counts) {
      const { numPages, pages } = await extractPages(fixtureBytes(name), { maxPages: 500 });
      expect(numPages, name).toBe(expected);
      expect(pages, name).toHaveLength(expected);
      expectPercentages(pages);
    }
  });

  it("tells a scanned page (an image, no text) from an empty one", async () => {
    const scanned = await extractPages(fixtureBytes("scanned"), { maxPages: 10 });
    expect(scanned.pages[0]).toMatchObject({ pageNo: 1, charCount: 0, hasImage: true });

    const memo = await extractPages(fixtureBytes("with-empty-page"), { maxPages: 10 });
    const [first, empty, last] = memo.pages;
    expect(empty).toMatchObject({ pageNo: 2, charCount: 0, runs: [], hasImage: false });
    expect(first?.charCount).toBeGreaterThan(100);
    // Little text: probed, and no image found.
    expect(last?.charCount).toBeLessThan(IMAGE_PROBE_MAX_CHARS);
    expect(last?.hasImage).toBe(false);
  });

  it("maps rotated pages and MediaBoxes that do not start at the origin onto the viewport", async () => {
    const { pages } = await extractPages(fixtureBytes("rotated"), { maxPages: 10 });
    expect(pages.map((p) => p.rotation)).toEqual(ROTATED_PAGES.map((p) => p.rotate ?? 0));
    expect(pages.map((p) => [p.width, p.height])).toEqual([
      [612, 792],
      [792, 612],
      [612, 792],
      [792, 612],
    ]);
    // Where the first line's baseline starts on screen, in percent (worked out by hand from the
    // MediaBox, /Rotate and text matrix of each page), and the direction its text runs in.
    const expected = [
      { bx: (72 / 612) * 100, by: (92 / 792) * 100, dir: 0 },
      { bx: (700 / 792) * 100, by: (72 / 612) * 100, dir: 90 },
      { bx: (540 / 612) * 100, by: (700 / 792) * 100, dir: 180 },
      { bx: (142 / 792) * 100, by: (462 / 612) * 100, dir: 0 },
    ];
    pages.forEach((page, i) => {
      const lines = ROTATED_PAGES[i]?.lines ?? [];
      expect(page.runs.map((r) => r.str)).toEqual(lines.map((l) => l.text));
      const first = page.runs[0];
      const want = expected[i];
      expect(first?.dir).toBe(want?.dir);
      expect(first?.bx).toBeCloseTo(want?.bx ?? -1, 1);
      expect(first?.by).toBeCloseTo(want?.by ?? -1, 1);
    });
    expectPercentages(pages);
  });

  it("reads only the requested page range and still reports the document's page count", async () => {
    const result = await extractPages(fixtureBytes("contract"), {
      maxPages: 500,
      firstPage: 2,
      lastPage: 3,
    });
    expect(result.numPages).toBe(8);
    expect(result.pages.map((p) => p.pageNo)).toEqual([2, 3]);
  });

  it("leaves the caller's bytes intact", async () => {
    const bytes = fixtureBytes("two-column");
    const copy = new Uint8Array(bytes);
    await extractPages(bytes, { maxPages: 10 });
    expect(bytes.byteLength).toBe(copy.byteLength);
    expect(Buffer.from(bytes).equals(Buffer.from(copy))).toBe(true);
  });

  it("rejects a file that is not a PDF", async () => {
    expect(looksLikePdf(notAPdfBytes())).toBe(false);
    expect((await ingestError(extractPages(notAPdfBytes(), { maxPages: 10 }))).code).toBe(
      "not_pdf",
    );
    expect((await ingestError(extractPages(new Uint8Array(), { maxPages: 10 }))).code).toBe(
      "not_pdf",
    );
  });

  it("accepts a %PDF- header anywhere in the first kilobyte", () => {
    const junk = new TextEncoder().encode(`${" ".repeat(600)}%PDF-1.7\n`);
    expect(looksLikePdf(junk)).toBe(true);
    const late = new TextEncoder().encode(`${" ".repeat(1100)}%PDF-1.7\n`);
    expect(looksLikePdf(late)).toBe(false);
  });

  it("rejects a document with more pages than allowed before reading any page", async () => {
    const error = await ingestError(extractPages(fixtureBytes("contract"), { maxPages: 5 }));
    expect(error.code).toBe("too_many_pages");
    expect(error.numPages).toBe(8);
  });

  it("rejects a password-protected PDF", async () => {
    const error = await ingestError(extractPages(fixtureBytes("encrypted"), { maxPages: 10 }));
    expect(error.code).toBe("encrypted_pdf");
    expect(error.causeName).toBe("PasswordException");
  });

  it("rejects a damaged PDF", async () => {
    const contract = fixtureBytes("contract");
    for (const bytes of [
      contract.slice(0, 2000),
      new TextEncoder().encode(`%PDF-1.7\n${"x".repeat(500)}`),
    ]) {
      const error = await ingestError(extractPages(bytes, { maxPages: 10 }));
      expect(error.code).toBe("corrupt_pdf");
      // The message is fixed text: nothing from the file.
      expect(error.message).toBe("The PDF is damaged and could not be read.");
    }
  });

  it("fails with parse_timeout once the deadline has passed", async () => {
    const error = await ingestError(
      extractPages(fixtureBytes("contract"), { maxPages: 10, deadline: Date.now() - 1 }),
    );
    expect(error.code).toBe("parse_timeout");
    expect(error.partial?.pages).toEqual([]);
  });

  it("checks the deadline between pages and hands back the pages already read", async () => {
    // A clock that moves 5 ms every time it is read: the deadline passes part way through.
    let clock = Date.now();
    const deadline = clock + 1000;
    vi.spyOn(Date, "now").mockImplementation(() => {
      clock += 5;
      return clock;
    });
    const error = await ingestError(
      extractPages(fixtureBytes("long"), { maxPages: 500, deadline }),
    );
    expect(error.code).toBe("parse_timeout");
    const done = error.partial?.pages ?? [];
    expect(done.length).toBeGreaterThan(0);
    expect(done.length).toBeLessThan(150);
    expect(done.map((p) => p.pageNo)).toEqual(done.map((_, i) => i + 1));
    expect(error.partial?.numPages).toBe(150);
  });

  it("stops when the signal is aborted, before or during the parse", async () => {
    const before = new AbortController();
    const reason = new Error("client went away");
    before.abort(reason);
    expect(
      await failure(
        extractPages(fixtureBytes("contract"), { maxPages: 10, signal: before.signal }),
      ),
    ).toBe(reason);

    const during = new AbortController();
    const later = new Error("stopped part way");
    const parse = extractPages(fixtureBytes("long"), { maxPages: 500, signal: during.signal });
    setTimeout(() => during.abort(later), 5);
    expect(await failure(parse)).toBe(later);
  });
});
