import { PLAN_LIMITS, Usage } from "@sourcelens/shared";
import { describe, expect, it } from "vitest";
import { toUsage, type UsageInput, utcDay } from "./usage.js";

const input: UsageInput = {
  date: "2026-12-10",
  isGuest: false,
  questionsUsed: 7,
  owned: { documents: 2, storageBytes: 5500 },
  budgetState: "ok",
  fallbackAllowed: true,
  uploadsPaused: false,
};

describe("utcDay", () => {
  it("uses the UTC calendar day, not the server's local day", () => {
    expect(utcDay(new Date("2026-12-09T23:30:00-05:00"))).toBe("2026-12-10");
    expect(utcDay(new Date("2026-12-10T00:30:00+05:30"))).toBe("2026-12-09");
  });
});

describe("toUsage", () => {
  it("reports a signed-in user's use against the user plan", () => {
    const usage = toUsage(input);
    expect(Usage.parse(usage)).toEqual(usage);
    expect(usage).toEqual({
      date: "2026-12-10",
      isGuest: false,
      questionsUsed: 7,
      questionsLimit: PLAN_LIMITS.user.questionsPerDay,
      documents: 2,
      documentsLimit: PLAN_LIMITS.user.maxDocuments,
      storageBytes: 5500,
      storageLimit: PLAN_LIMITS.user.maxStorageBytes,
      budget: { state: "ok", fallbackAllowed: true },
      uploadsPaused: false,
    });
  });

  it("reports a guest's use against the guest plan", () => {
    const usage = toUsage({ ...input, isGuest: true, budgetState: "primary_exhausted" });
    expect(Usage.parse(usage)).toEqual(usage);
    expect(usage).toMatchObject({
      isGuest: true,
      questionsLimit: PLAN_LIMITS.guest.questionsPerDay,
      documentsLimit: PLAN_LIMITS.guest.maxDocuments,
      storageLimit: PLAN_LIMITS.guest.maxStorageBytes,
      budget: { state: "primary_exhausted", fallbackAllowed: true },
    });
  });
});
