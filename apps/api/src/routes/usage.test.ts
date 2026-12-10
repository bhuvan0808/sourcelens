import { PLAN_LIMITS, Usage } from "@sourcelens/shared";
import { describe, expect, it } from "vitest";
import { pausedReasonFor, toUsage, type UsageInput, utcDay } from "./usage.js";

const input: UsageInput = {
  date: "2026-12-10",
  isGuest: false,
  daily: { questions: 7, paidQuestions: 2, freeAnswers: 1, pagesIngested: 120, briefs: 1 },
  owned: { documents: 2, storageBytes: 5500 },
  budget: { state: "ok", pausedReason: null },
  paidEnabled: true,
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
      paidQuestionsUsed: 2,
      paidQuestionsLimit: PLAN_LIMITS.user.paidQuestionsPerDay,
      freeAnswersUsed: 1,
      freeAnswersLimit: PLAN_LIMITS.user.freeAnswersPerDay,
      pagesIngestedToday: 120,
      pagesPerDayLimit: PLAN_LIMITS.user.pagesPerDay,
      briefsUsed: 1,
      briefsLimit: PLAN_LIMITS.user.briefsPerDay,
      budget: { state: "ok", fallbackAllowed: true, pausedReason: null },
      uploadsPaused: false,
    });
  });

  it("reports a guest's use against the guest plan", () => {
    const usage = toUsage({
      ...input,
      isGuest: true,
      budget: { state: "primary_exhausted", pausedReason: "daily_cap" },
    });
    expect(Usage.parse(usage)).toEqual(usage);
    expect(usage).toMatchObject({
      isGuest: true,
      questionsLimit: PLAN_LIMITS.guest.questionsPerDay,
      documentsLimit: PLAN_LIMITS.guest.maxDocuments,
      storageLimit: PLAN_LIMITS.guest.maxStorageBytes,
      paidQuestionsLimit: PLAN_LIMITS.guest.paidQuestionsPerDay,
      pagesPerDayLimit: PLAN_LIMITS.guest.pagesPerDay,
      briefsLimit: PLAN_LIMITS.guest.briefsPerDay,
      budget: { state: "primary_exhausted", fallbackAllowed: true, pausedReason: "daily_cap" },
    });
  });
});

describe("pausedReasonFor", () => {
  it("is null while paid answering is open to this caller", () => {
    expect(pausedReasonFor(input)).toBeNull();
  });

  it("reports the kill switch first, then the budget's reason, then the caller's own allowance", () => {
    const spent = { ...input.daily, paidQuestions: PLAN_LIMITS.user.paidQuestionsPerDay };
    expect(pausedReasonFor({ ...input, daily: spent })).toBe("user_quota");
    expect(
      pausedReasonFor({ ...input, daily: spent, budget: { state: "ok", pausedReason: "floor" } }),
    ).toBe("floor");
    expect(
      pausedReasonFor({
        ...input,
        paidEnabled: false,
        budget: { state: "ok", pausedReason: "floor" },
      }),
    ).toBe("disabled");
  });

  it("uses the guest allowance for guests", () => {
    const daily = { ...input.daily, paidQuestions: PLAN_LIMITS.guest.paidQuestionsPerDay };
    expect(pausedReasonFor({ ...input, isGuest: true, daily })).toBe("user_quota");
  });
});
