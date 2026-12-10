import { randomUUID } from "node:crypto";
import {
  CONSENT_VERSION_GROQ_30D,
  CONSENT_VERSION_GROQ_ZDR,
  ErrorBody,
  GEMINI_CONSENT_VERSION,
  PLAN_LIMITS,
  Settings,
  Usage,
} from "@sourcelens/shared";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { resetEnvForTests } from "../src/config/env.js";
import { adminClient } from "../src/db/clients.js";
import { resetLlmConfigForTests } from "../src/llm/config.js";
import {
  apiAs,
  createTestUser,
  deleteTestUser,
  type RunningApi,
  startApi,
  type TestUser,
} from "./helpers.js";

// GET /usage, GET and PATCH /settings (DECISIONS.md 3.7, 9.1, 9.3), with two accounts (and a
// guest when the local Auth server allows another anonymous sign-in this hour).

const today = () => new Date().toISOString().slice(0, 10);
const yesterday = () => new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);

interface DocSeed {
  title: string;
  isSample?: boolean;
  status?: "active" | "deleting";
  versions: { byteSize: number; status: string; errorCode?: string }[];
}

async function seedDocument(ownerId: string, seed: DocSeed) {
  const { data, error } = await adminClient()
    .from("documents")
    .insert({
      owner_id: ownerId,
      title: seed.title,
      is_sample: seed.isSample ?? false,
      status: seed.status ?? "active",
    })
    .select("id")
    .single();
  if (error) throw error;
  const { error: vError } = await adminClient()
    .from("document_versions")
    .insert(
      seed.versions.map((v, i) => {
        const id = randomUUID();
        return {
          id,
          document_id: data.id,
          owner_id: ownerId,
          version_no: i + 1,
          file_name: `v${i + 1}.pdf`,
          object_path: `${ownerId}/${data.id}/${id}.pdf`,
          byte_size: v.byteSize,
          status: v.status,
          error_code: v.errorCode ?? null,
        };
      }),
    );
  if (vError) throw vError;
}

async function seedDay(
  ownerId: string,
  day: string,
  counts: {
    questions?: number;
    paid_questions?: number;
    free_answers?: number;
    pages_ingested?: number;
    briefs?: number;
  },
) {
  const { error } = await adminClient()
    .from("usage_daily")
    .insert({ owner_id: ownerId, day, ...counts });
  if (error) throw error;
}

async function storedConsent(userId: string) {
  const { data, error } = await adminClient()
    .from("profiles")
    .select(
      "allow_free_fallback, free_fallback_consent_at, free_fallback_consent_version, age_confirmed_at, allow_gemini_free, gemini_consent_at, gemini_consent_version",
    )
    .eq("id", userId)
    .single();
  if (error) throw error;
  return data;
}

const V = CONSENT_VERSION_GROQ_30D;
const BASE = { allowFreeFallback: true, ageConfirmed: true, consentVersion: V };

/** Env variables the consent rules read; restored after each test that changes them. */
const ENV_KEYS = [
  "GROQ_ZDR_CONFIRMED",
  "GEMINI_API_KEY",
  "GEMINI_FREE_ENABLED",
  "FREE_TIER_GEO_OVERRIDE",
] as const;
const savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));

function setEnv(values: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>>) {
  for (const [k, v] of Object.entries(values)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  resetEnvForTests();
  resetLlmConfigForTests();
}

describe("usage and settings", () => {
  let api: RunningApi;
  let a: TestUser;
  let b: TestUser;
  let callA: ReturnType<typeof apiAs>;
  let callB: ReturnType<typeof apiAs>;

  /** PATCH or GET /settings with a country header, as Vercel would add it. */
  async function settingsFrom(user: TestUser, country: string | null, body?: unknown) {
    const headers: Record<string, string> = { Authorization: `Bearer ${user.token}` };
    if (country) headers["x-vercel-ip-country"] = country;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const res = await fetch(`${api.url}/settings`, {
      method: body === undefined ? "GET" : "PATCH",
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as unknown };
  }

  beforeAll(async () => {
    setEnv({ GROQ_ZDR_CONFIRMED: undefined, FREE_TIER_GEO_OVERRIDE: undefined });
    api = await startApi();
    [a, b] = await Promise.all([createTestUser("user"), createTestUser("user")]);
    callA = apiAs(api, a.token);
    callB = apiAs(api, b.token);

    // A: today's counters (yesterday's must not count); two counted documents holding
    // 1000 + 2500 + 2000 bytes; a sample, a document being deleted, a purged version, and uploads
    // refused as not_pdf, too_large and upload_mismatch, none of which count. A failed version
    // for another reason (encrypted_pdf) still holds stored bytes and counts.
    await seedDay(a.id, today(), {
      questions: 7,
      paid_questions: 2,
      free_answers: 1,
      pages_ingested: 120,
      briefs: 1,
    });
    await seedDay(a.id, yesterday(), { questions: 50, paid_questions: 9 });
    await seedDocument(a.id, {
      title: "Supplier agreement",
      versions: [
        { byteSize: 3333, status: "purged" },
        { byteSize: 1000, status: "ready" },
        { byteSize: 8888, status: "failed", errorCode: "not_pdf" },
      ],
    });
    await seedDocument(a.id, {
      title: "Price list",
      versions: [
        { byteSize: 2500, status: "ready" },
        { byteSize: 2000, status: "uploading" },
      ],
    });
    await seedDocument(a.id, {
      title: "Not a PDF",
      versions: [{ byteSize: 6000, status: "failed", errorCode: "not_pdf" }],
    });
    await seedDocument(a.id, {
      title: "Too big",
      versions: [{ byteSize: 6100, status: "failed", errorCode: "too_large" }],
    });
    await seedDocument(a.id, {
      title: "Wrong bytes",
      versions: [{ byteSize: 6200, status: "failed", errorCode: "upload_mismatch" }],
    });
    await seedDocument(a.id, {
      title: "Sample",
      isSample: true,
      versions: [{ byteSize: 9999, status: "ready" }],
    });
    await seedDocument(a.id, {
      title: "Going away",
      status: "deleting",
      versions: [{ byteSize: 7777, status: "ready" }],
    });

    // B: one question and every paid question of today; one encrypted PDF of 4096 bytes.
    await seedDay(b.id, today(), {
      questions: 1,
      paid_questions: PLAN_LIMITS.user.paidQuestionsPerDay,
    });
    await seedDocument(b.id, {
      title: "Handbook",
      versions: [{ byteSize: 4096, status: "failed", errorCode: "encrypted_pdf" }],
    });
  });

  afterEach(() => {
    setEnv(savedEnv);
    setEnv({ GROQ_ZDR_CONFIRMED: undefined, FREE_TIER_GEO_OVERRIDE: undefined });
  });

  afterAll(async () => {
    setEnv(savedEnv);
    for (const user of [a, b]) if (user) await deleteTestUser(user);
    await api?.close();
  });

  it("reports today's counters, documents and storage for the caller only", async () => {
    const resA = await callA("GET", "/usage");
    expect(resA.status).toBe(200);
    const usageA = Usage.parse(resA.body);
    expect(usageA).toMatchObject({
      date: today(),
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
    });
    expect(usageA.budget.fallbackAllowed).toBe(false);
    expect(typeof usageA.uploadsPaused).toBe("boolean");

    const usageB = Usage.parse((await callB("GET", "/usage")).body);
    expect(usageB).toMatchObject({
      questionsUsed: 1,
      paidQuestionsUsed: PLAN_LIMITS.user.paidQuestionsPerDay,
      freeAnswersUsed: 0,
      documents: 1,
      storageBytes: 4096,
    });
  });

  it("pauses paid answering for the caller who used today's paid questions, not for the other", async () => {
    const usageA = Usage.parse((await callA("GET", "/usage")).body);
    const usageB = Usage.parse((await callB("GET", "/usage")).body);
    expect(usageB.budget.pausedReason).toBe("user_quota");
    // A's reason, if any, is project-wide (budget or kill switch), never A's own allowance.
    expect(usageA.budget.pausedReason).not.toBe("user_quota");
  });

  it("reports a guest against the guest plan", async (ctx) => {
    let guest: TestUser;
    try {
      guest = await createTestUser("guest");
    } catch (err) {
      // The local Auth server allows 30 anonymous sign-ins an hour per address (supabase/config.toml).
      if ((err as { status?: number }).status === 429) ctx.skip();
      throw err;
    }
    try {
      const res = await apiAs(api, guest.token)("GET", "/usage");
      expect(res.status).toBe(200);
      expect(Usage.parse(res.body)).toMatchObject({
        isGuest: true,
        questionsUsed: 0,
        questionsLimit: PLAN_LIMITS.guest.questionsPerDay,
        documents: 0,
        documentsLimit: PLAN_LIMITS.guest.maxDocuments,
        storageBytes: 0,
        storageLimit: PLAN_LIMITS.guest.maxStorageBytes,
        paidQuestionsLimit: PLAN_LIMITS.guest.paidQuestionsPerDay,
        freeAnswersLimit: PLAN_LIMITS.guest.freeAnswersPerDay,
        pagesPerDayLimit: PLAN_LIMITS.guest.pagesPerDay,
        briefsLimit: PLAN_LIMITS.guest.briefsPerDay,
      });
    } finally {
      await deleteTestUser(guest);
    }
  });

  it("starts with both toggles off, and the current version to show", async () => {
    for (const call of [callA, callB]) {
      const res = await call("GET", "/settings");
      expect(res.status).toBe(200);
      expect(Settings.parse(res.body)).toEqual({
        allowFreeFallback: false,
        consentVersion: null,
        consentAt: null,
        currentConsentVersion: V,
        allowGeminiFree: false,
        geminiConsentAt: null,
        geminiAvailable: false,
      });
    }
  });

  it("refuses base consent without the age confirmation or the current version (400), changing nothing", async () => {
    for (const body of [
      { allowFreeFallback: true },
      { allowFreeFallback: true, consentVersion: V },
      { allowFreeFallback: true, consentVersion: V, ageConfirmed: false },
      { allowFreeFallback: true, ageConfirmed: true },
      { allowFreeFallback: true, ageConfirmed: true, consentVersion: CONSENT_VERSION_GROQ_ZDR },
      { allowFreeFallback: false, allowGeminiFree: true },
    ]) {
      const res = await callB("PATCH", "/settings", body);
      expect(res.status).toBe(400);
      expect(ErrorBody.parse(res.body).error.code).toBe("invalid_input");
    }
    expect((await storedConsent(b.id)).allow_free_fallback).toBe(false);
  });

  it("saves the caller's consent and nobody else's, then withdraws it", async () => {
    const patched = await callA("PATCH", "/settings", BASE);
    expect(patched.status).toBe(200);
    const s = Settings.parse(patched.body);
    expect(s).toMatchObject({ allowFreeFallback: true, consentVersion: V, allowGeminiFree: false });
    expect(s.consentAt).not.toBeNull();

    expect(Settings.parse((await callA("GET", "/settings")).body).allowFreeFallback).toBe(true);
    expect(Settings.parse((await callB("GET", "/settings")).body).allowFreeFallback).toBe(false);
    const stored = await storedConsent(a.id);
    expect(stored).toMatchObject({ allow_free_fallback: true, free_fallback_consent_version: V });
    expect(stored.age_confirmed_at).not.toBeNull();
    expect((await storedConsent(b.id)).allow_free_fallback).toBe(false);

    // Usage shows the consent per caller.
    expect(Usage.parse((await callA("GET", "/usage")).body).budget.fallbackAllowed).toBe(true);
    expect(Usage.parse((await callB("GET", "/usage")).body).budget.fallbackAllowed).toBe(false);

    // Withdrawing clears every consent column.
    const withdrawn = await callA("PATCH", "/settings", { allowFreeFallback: false });
    expect(Settings.parse(withdrawn.body)).toMatchObject({
      allowFreeFallback: false,
      consentVersion: null,
      consentAt: null,
    });
    expect(await storedConsent(a.id)).toEqual({
      allow_free_fallback: false,
      free_fallback_consent_at: null,
      free_fallback_consent_version: null,
      age_confirmed_at: null,
      allow_gemini_free: false,
      gemini_consent_at: null,
      gemini_consent_version: null,
    });
  });

  it("asks again when the consent text changes (GROQ_ZDR_CONFIRMED flips)", async () => {
    expect((await callA("PATCH", "/settings", BASE)).status).toBe(200);
    setEnv({ GROQ_ZDR_CONFIRMED: "true" });
    const s = Settings.parse((await callA("GET", "/settings")).body);
    expect(s).toMatchObject({
      allowFreeFallback: false,
      consentVersion: V,
      currentConsentVersion: CONSENT_VERSION_GROQ_ZDR,
    });
    expect(Usage.parse((await callA("GET", "/usage")).body).budget.fallbackAllowed).toBe(false);
    // The old version is now refused; the new one is accepted.
    expect((await callA("PATCH", "/settings", BASE)).status).toBe(400);
    const renewed = await callA("PATCH", "/settings", {
      ...BASE,
      consentVersion: CONSENT_VERSION_GROQ_ZDR,
    });
    expect(Settings.parse(renewed.body).allowFreeFallback).toBe(true);
    await callA("PATCH", "/settings", { allowFreeFallback: false });
  });

  it("offers Gemini only in an allowed country, and records its consent separately", async () => {
    setEnv({ GEMINI_API_KEY: "test-key-not-used", GEMINI_FREE_ENABLED: "true" });
    const gemini = { ...BASE, allowGeminiFree: true, geminiConsentVersion: GEMINI_CONSENT_VERSION };

    // Unknown country (no header) and a blocked one: not offered, and a PATCH is refused.
    expect(Settings.parse((await settingsFrom(a, null)).body).geminiAvailable).toBe(false);
    expect(Settings.parse((await settingsFrom(a, "DE")).body).geminiAvailable).toBe(false);
    expect((await settingsFrom(a, null, gemini)).status).toBe(400);
    expect((await settingsFrom(a, "DE", gemini)).status).toBe(400);
    // Allowed country, but an old Gemini text version.
    expect(
      (await settingsFrom(a, "US", { ...gemini, geminiConsentVersion: "2026-01-01" })).status,
    ).toBe(400);
    expect((await storedConsent(a.id)).allow_gemini_free).toBe(false);

    const ok = await settingsFrom(a, "US", gemini);
    expect(ok.status).toBe(200);
    expect(Settings.parse(ok.body)).toMatchObject({
      allowFreeFallback: true,
      allowGeminiFree: true,
      geminiAvailable: true,
    });
    expect(await storedConsent(a.id)).toMatchObject({
      allow_gemini_free: true,
      gemini_consent_version: GEMINI_CONSENT_VERSION,
    });
    // B is untouched.
    expect((await storedConsent(b.id)).allow_gemini_free).toBe(false);

    // Turning Gemini off keeps the base consent.
    const off = await settingsFrom(a, "US", { ...BASE, allowGeminiFree: false });
    expect(Settings.parse(off.body)).toMatchObject({
      allowFreeFallback: true,
      allowGeminiFree: false,
      geminiConsentAt: null,
    });
    expect(await storedConsent(a.id)).toMatchObject({
      allow_free_fallback: true,
      allow_gemini_free: false,
      gemini_consent_at: null,
      gemini_consent_version: null,
    });
    await callA("PATCH", "/settings", { allowFreeFallback: false });
  });

  it("keeps the consent dates when Gemini is turned on or off later, and needs no second confirmation", async () => {
    setEnv({ GEMINI_API_KEY: "test-key-not-used", GEMINI_FREE_ENABLED: "true" });
    expect((await callA("PATCH", "/settings", BASE)).status).toBe(200);
    const given = await storedConsent(a.id);
    expect(given.free_fallback_consent_at).not.toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 20));

    // Gemini on: no ageConfirmed or consentVersion in the body; only the Gemini date is stamped.
    const on = await settingsFrom(a, "IN", {
      allowFreeFallback: true,
      allowGeminiFree: true,
      geminiConsentVersion: GEMINI_CONSENT_VERSION,
    });
    expect(on.status).toBe(200);
    expect(Settings.parse(on.body)).toMatchObject({
      allowFreeFallback: true,
      allowGeminiFree: true,
    });
    const withGemini = await storedConsent(a.id);
    expect(withGemini.free_fallback_consent_at).toBe(given.free_fallback_consent_at);
    expect(withGemini.age_confirmed_at).toBe(given.age_confirmed_at);
    expect(withGemini.gemini_consent_at).not.toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 20));

    // The same request again changes nothing, including the Gemini date.
    expect(
      (
        await settingsFrom(a, "IN", {
          allowFreeFallback: true,
          allowGeminiFree: true,
          geminiConsentVersion: GEMINI_CONSENT_VERSION,
        })
      ).status,
    ).toBe(200);
    expect(await storedConsent(a.id)).toEqual(withGemini);

    // Gemini off: the base consent and its dates stay as given.
    const off = await settingsFrom(a, "IN", { allowFreeFallback: true, allowGeminiFree: false });
    expect(off.status).toBe(200);
    expect(Settings.parse(off.body)).toMatchObject({
      allowFreeFallback: true,
      allowGeminiFree: false,
      consentAt: new Date(given.free_fallback_consent_at as string).toISOString(),
    });
    const afterOff = await storedConsent(a.id);
    expect(afterOff.free_fallback_consent_at).toBe(given.free_fallback_consent_at);
    expect(afterOff.age_confirmed_at).toBe(given.age_confirmed_at);
    expect(afterOff.allow_gemini_free).toBe(false);

    // B has no stored consent, so the short body is still refused for B.
    expect((await callB("PATCH", "/settings", { allowFreeFallback: true })).status).toBe(400);
    expect((await storedConsent(b.id)).allow_free_fallback).toBe(false);
    await callA("PATCH", "/settings", { allowFreeFallback: false });
  });

  it("rejects a body that is not valid settings and changes nothing", async () => {
    for (const body of [undefined, {}, { allowFreeFallback: "yes" }, { allowFreeFallback: 1 }]) {
      const res = await callB("PATCH", "/settings", body);
      expect(res.status).toBe(400);
      expect(ErrorBody.parse(res.body).error.code).toBe("invalid_input");
    }
    expect((await storedConsent(b.id)).allow_free_fallback).toBe(false);
  });

  it("ignores fields other than the settings themselves", async () => {
    const res = await callB("PATCH", "/settings", { allowFreeFallback: false, isGuest: true });
    expect(res.status).toBe(200);
    expect(Settings.parse(res.body).allowFreeFallback).toBe(false);
    const { data } = await adminClient()
      .from("profiles")
      .select("is_guest")
      .eq("id", b.id)
      .single();
    expect(data?.is_guest).toBe(false);
  });

  it("refuses both routes without a token (401)", async () => {
    const anonymous = apiAs(api);
    expect((await anonymous("GET", "/usage")).status).toBe(401);
    expect((await anonymous("GET", "/settings")).status).toBe(401);
    expect((await anonymous("PATCH", "/settings", BASE)).status).toBe(401);
  });
});
