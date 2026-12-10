import { randomUUID } from "node:crypto";
import { Receipt } from "@sourcelens/shared";
import { describe, expect, it } from "vitest";
import { type ReceiptRow, toReceipt, toReceiptCounts } from "./receipts.js";

const full = {
  files: 1,
  versions: 2,
  pages: 214,
  passages: 538,
  savedAnswers: 6,
  conversations: 0,
  recipients: [
    { provider: "openrouter" as const, upstream: "OpenAI" },
    { provider: "groq" as const, upstream: null },
  ],
};

function row(overrides: Partial<ReceiptRow>): ReceiptRow {
  return {
    id: randomUUID(),
    kind: "document",
    status: "pending",
    counts: null,
    requested_at: "2026-12-09T14:00:00.123456+00:00",
    completed_at: null,
    ...overrides,
  };
}

describe("toReceiptCounts", () => {
  it("reads counts stored with the shared field names", () => {
    expect(toReceiptCounts(full)).toEqual(full);
  });

  it("reads snake_case counts and whole-number strings", () => {
    expect(
      toReceiptCounts({
        files: "1",
        versions: 2,
        pages: 214,
        passages: 538,
        saved_answers: 6,
        conversations: 0,
        recipients: full.recipients,
      }),
    ).toEqual(full);
  });

  it("counts a field the purge did not record as zero", () => {
    expect(toReceiptCounts({ files: 1 })).toEqual({
      files: 1,
      versions: 0,
      pages: 0,
      passages: 0,
      savedAnswers: 0,
      conversations: 0,
      recipients: [],
    });
  });

  it("lists each recipient once", () => {
    const twice = [...full.recipients, { provider: "openrouter", upstream: "OpenAI" }];
    expect(toReceiptCounts({ ...full, recipients: twice })?.recipients).toEqual(full.recipients);
  });

  it("returns null rather than a wrong number", () => {
    expect(toReceiptCounts(null)).toBeNull();
    expect(toReceiptCounts([1, 2])).toBeNull();
    expect(toReceiptCounts("6")).toBeNull();
    expect(toReceiptCounts({ ...full, pages: -1 })).toBeNull();
    expect(toReceiptCounts({ ...full, pages: 1.5 })).toBeNull();
    expect(toReceiptCounts({ ...full, pages: "many" })).toBeNull();
    expect(toReceiptCounts({ ...full, pages: true })).toBeNull();
    expect(toReceiptCounts({ ...full, recipients: "OpenAI" })).toBeNull();
    expect(
      toReceiptCounts({ ...full, recipients: [{ provider: "acme", upstream: null }] }),
    ).toBeNull();
  });
});

describe("toReceipt", () => {
  it("keeps counts null while the purge is pending", () => {
    const receipt = toReceipt(row({ counts: full }));
    expect(Receipt.parse(receipt)).toEqual(receipt);
    expect(receipt).toMatchObject({
      kind: "document",
      status: "pending",
      requestedAt: "2026-12-09T14:00:00.123Z",
      completedAt: null,
      counts: null,
    });
  });

  it("returns counts and the completion time once complete", () => {
    const receipt = toReceipt(
      row({
        kind: "account",
        status: "complete",
        counts: full,
        completed_at: "2026-12-09T14:02:00+00:00",
      }),
    );
    expect(Receipt.parse(receipt)).toEqual(receipt);
    expect(receipt).toMatchObject({
      kind: "account",
      status: "complete",
      completedAt: "2026-12-09T14:02:00.000Z",
      counts: full,
    });
  });

  it("refuses a kind or status the schema does not know", () => {
    expect(() => toReceipt(row({ kind: "folder" }))).toThrow();
    expect(() => toReceipt(row({ status: "lost" }))).toThrow();
  });
});
