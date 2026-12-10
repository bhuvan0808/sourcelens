import { randomUUID } from "node:crypto";
import { ErrorBody, Receipt, ReceiptList } from "@sourcelens/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { adminClient } from "../src/db/clients.js";
import type { TablesInsert } from "../src/db/types.js";
import {
  apiAs,
  createTestUser,
  deleteTestUser,
  type RunningApi,
  startApi,
  type TestUser,
} from "./helpers.js";

// Deletion receipts: list and detail, with two accounts. Rows are seeded with the secret key, the
// way the deletion transaction and the purge jobs write them.

const counts = {
  files: 1,
  versions: 2,
  pages: 214,
  passages: 538,
  savedAnswers: 6,
  conversations: 0,
  // The companies that received excerpts (DECISIONS.md 8.11), as the purge records them.
  recipients: [
    { provider: "openrouter" as const, upstream: "OpenAI" },
    { provider: "groq" as const, upstream: null },
  ],
};

async function seedReceipt(row: Omit<TablesInsert<"deletion_receipts">, "id">) {
  const id = randomUUID();
  const { error } = await adminClient()
    .from("deletion_receipts")
    .insert({ id, ...row });
  if (error) throw error;
  return id;
}

describe("receipts", () => {
  let api: RunningApi;
  let a: TestUser;
  let b: TestUser;
  let callA: ReturnType<typeof apiAs>;
  let callB: ReturnType<typeof apiAs>;
  let aPending: string;
  let aComplete: string;
  let bComplete: string;

  beforeAll(async () => {
    api = await startApi();
    [a, b] = await Promise.all([createTestUser("user"), createTestUser("user")]);
    callA = apiAs(api, a.token);
    callB = apiAs(api, b.token);

    aPending = await seedReceipt({
      owner_id: a.id,
      kind: "document",
      status: "pending",
      requested_at: "2026-12-01T10:00:00Z",
    });
    aComplete = await seedReceipt({
      owner_id: a.id,
      kind: "document",
      status: "complete",
      counts,
      requested_at: "2026-12-02T10:00:00Z",
      completed_at: "2026-12-02T10:05:30.250Z",
    });
    bComplete = await seedReceipt({
      owner_id: b.id,
      kind: "document",
      status: "complete",
      counts: { ...counts, pages: 9 },
      requested_at: "2026-12-03T10:00:00Z",
      completed_at: "2026-12-03T10:01:00Z",
    });
  });

  afterAll(async () => {
    for (const user of [a, b]) if (user) await deleteTestUser(user);
    await api?.close();
  });

  it("lists only the caller's receipts, newest first, with counts once complete", async () => {
    const resA = await callA("GET", "/receipts");
    expect(resA.status).toBe(200);
    expect(ReceiptList.parse(resA.body).receipts).toEqual([
      {
        id: aComplete,
        kind: "document",
        status: "complete",
        requestedAt: "2026-12-02T10:00:00.000Z",
        completedAt: "2026-12-02T10:05:30.250Z",
        counts,
      },
      {
        id: aPending,
        kind: "document",
        status: "pending",
        requestedAt: "2026-12-01T10:00:00.000Z",
        completedAt: null,
        counts: null,
      },
    ]);

    const resB = await callB("GET", "/receipts");
    expect(resB.status).toBe(200);
    const listB = ReceiptList.parse(resB.body).receipts;
    expect(listB.map((r) => r.id)).toEqual([bComplete]);
    expect(listB[0]?.counts?.pages).toBe(9);
  });

  it("returns one receipt to its owner", async () => {
    const res = await callA("GET", `/receipts/${aComplete}`);
    expect(res.status).toBe(200);
    expect(Receipt.parse(res.body)).toMatchObject({ id: aComplete, status: "complete", counts });

    const pending = await callA("GET", `/receipts/${aPending}`);
    expect(pending.status).toBe(200);
    expect(Receipt.parse(pending.body)).toMatchObject({ status: "pending", counts: null });
  });

  it("returns 404 for another account's receipt, a malformed id and an unknown id", async () => {
    const probes: [ReturnType<typeof apiAs>, string][] = [
      [callB, `/receipts/${aPending}`],
      [callB, `/receipts/${aComplete}`],
      [callA, `/receipts/${bComplete}`],
      [callA, "/receipts/not-a-uuid"],
      [callA, `/receipts/${randomUUID()}`],
    ];
    for (const [call, path] of probes) {
      const res = await call("GET", path);
      expect(res.status).toBe(404);
      expect(ErrorBody.parse(res.body).error.code).toBe("not_found");
    }
  });
});
