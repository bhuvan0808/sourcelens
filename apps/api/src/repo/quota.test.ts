import { describe, expect, it } from "vitest";
import { countsTowardUsage, summariseUsage, type UsageVersionRow } from "./quota.js";

const v = (
  document_id: string,
  byte_size: number,
  status: string,
  error_code: string | null = null,
): UsageVersionRow => ({ document_id, byte_size, status, error_code });

describe("countsTowardUsage", () => {
  it("drops versions refused as not_pdf, too_large or upload_mismatch, and purged ones", () => {
    expect(countsTowardUsage(v("d", 1, "failed", "not_pdf"))).toBe(false);
    expect(countsTowardUsage(v("d", 1, "failed", "too_large"))).toBe(false);
    expect(countsTowardUsage(v("d", 1, "failed", "upload_mismatch"))).toBe(false);
    expect(countsTowardUsage(v("d", 1, "purged"))).toBe(false);
  });

  it("keeps other failures and live versions: their bytes are stored", () => {
    expect(countsTowardUsage(v("d", 1, "failed", "encrypted_pdf"))).toBe(true);
    expect(countsTowardUsage(v("d", 1, "failed", null))).toBe(true);
    expect(countsTowardUsage(v("d", 1, "ready"))).toBe(true);
    expect(countsTowardUsage(v("d", 1, "uploading"))).toBe(true);
  });
});

describe("summariseUsage", () => {
  it("excludes refused uploads from storage, and a document with only refused uploads from the count", () => {
    const usage = summariseUsage(
      ["a", "b", "c", "d"],
      [
        v("a", 100, "ready"),
        v("a", 50, "failed", "not_pdf"),
        v("b", 70, "failed", "too_large"),
        v("c", "30" as unknown as number, "failed", "no_text"),
      ],
    );
    // a: counted (100 bytes); b: only a refused upload; c: counted (30); d: no version rows, counted.
    expect(usage).toEqual({ documents: 3, storageBytes: 130 });
  });
});
