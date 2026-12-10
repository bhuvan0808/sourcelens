import {
  CONSENT_VERSION_GROQ_30D,
  CONSENT_VERSION_GROQ_ZDR,
  GEMINI_CONSENT_VERSION,
} from "@sourcelens/shared";
import { describe, expect, it } from "vitest";
import {
  type ConsentProfile,
  type EligibilityInput,
  eligibility,
  GEMINI_ALLOWED_COUNTRIES,
  geminiCountryAllowed,
} from "./eligibility.js";

const consented: ConsentProfile = {
  allow_free_fallback: true,
  free_fallback_consent_version: CONSENT_VERSION_GROQ_30D,
  age_confirmed_at: "2026-12-10T00:00:00Z",
  allow_gemini_free: true,
  gemini_consent_version: GEMINI_CONSENT_VERSION,
};
const none: ConsentProfile = {
  allow_free_fallback: false,
  free_fallback_consent_version: null,
  age_confirmed_at: null,
  allow_gemini_free: false,
  gemini_consent_version: null,
};

function input(over: Partial<EligibilityInput> = {}): EligibilityInput {
  return {
    ownerId: "u1",
    isGuest: false,
    profile: consented,
    allSamples: false,
    country: "US",
    paid: { mode: "full", pausedReason: null },
    switches: { asking: true, ingest: true, paid: true, free: true },
    cfg: { groqZdrConfirmed: false, geminiFreeEnabled: true, geminiKey: "k" },
    ...over,
  };
}

describe("eligibility", () => {
  it("current consent allows free and Gemini in an allowed country", () => {
    const e = eligibility(input());
    expect([e.freeAllowed, e.geminiAllowed, e.samplesException]).toEqual([true, true, false]);
  });

  it("no consent: no free slots, no Gemini", () => {
    const e = eligibility(input({ profile: none }));
    expect([e.freeAllowed, e.geminiAllowed]).toEqual([false, false]);
  });

  it("stale base version does not count (flipping GROQ_ZDR_CONFIRMED asks again)", () => {
    const e = eligibility(
      input({ cfg: { groqZdrConfirmed: true, geminiFreeEnabled: true, geminiKey: "k" } }),
    );
    expect(e.freeAllowed).toBe(false);
    const ok = eligibility(
      input({
        profile: { ...consented, free_fallback_consent_version: CONSENT_VERSION_GROQ_ZDR },
        cfg: { groqZdrConfirmed: true, geminiFreeEnabled: true, geminiKey: "k" },
      }),
    );
    expect(ok.freeAllowed).toBe(true);
  });

  it("missing age confirmation means no base consent", () => {
    expect(
      eligibility(input({ profile: { ...consented, age_confirmed_at: null } })).freeAllowed,
    ).toBe(false);
  });

  it("stale Gemini version: free yes, Gemini no", () => {
    const e = eligibility(
      input({ profile: { ...consented, gemini_consent_version: "2026-01-01" } }),
    );
    expect([e.freeAllowed, e.geminiAllowed]).toEqual([true, false]);
  });

  it("all-samples exemption: free without consent; Gemini still needs age and country", () => {
    const e = eligibility(input({ profile: none, allSamples: true }));
    expect([e.freeAllowed, e.samplesException, e.geminiAllowed]).toEqual([true, true, false]);
    const aged = eligibility(
      input({ profile: { ...none, age_confirmed_at: "2026-12-10T00:00:00Z" }, allSamples: true }),
    );
    expect(aged.geminiAllowed).toBe(true);
    const blocked = eligibility(
      input({
        profile: { ...none, age_confirmed_at: "2026-12-10T00:00:00Z" },
        allSamples: true,
        country: "DE",
      }),
    );
    expect(blocked.geminiAllowed).toBe(false);
  });

  it("unknown country blocks Gemini", () => {
    expect(eligibility(input({ country: null })).geminiAllowed).toBe(false);
  });

  it("GEMINI_FREE_ENABLED=false or no key turns Gemini off", () => {
    expect(
      eligibility(
        input({ cfg: { groqZdrConfirmed: false, geminiFreeEnabled: false, geminiKey: "k" } }),
      ).geminiAllowed,
    ).toBe(false);
    expect(
      eligibility(
        input({ cfg: { groqZdrConfirmed: false, geminiFreeEnabled: true, geminiKey: undefined } }),
      ).geminiAllowed,
    ).toBe(false);
  });

  it("free kill switch off: no free slots even with consent", () => {
    const e = eligibility(
      input({ switches: { asking: true, ingest: true, paid: true, free: false } }),
    );
    expect([e.freeAllowed, e.geminiAllowed]).toEqual([false, false]);
  });

  it("user quota turns paid off with user_quota", () => {
    const e = eligibility(input({ userQuotaExceeded: true }));
    expect([e.paidMode, e.pausedReason]).toEqual(["off", "user_quota"]);
  });

  it("budget off keeps its paused reason", () => {
    const e = eligibility(input({ paid: { mode: "off", pausedReason: "daily_cap" } }));
    expect([e.paidMode, e.pausedReason]).toEqual(["off", "daily_cap"]);
  });
});

describe("Gemini countries (3.7)", () => {
  const blocked =
    "AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE IS LI NO CH GB AX GF GP MQ RE YT MF GI GG JE IM".split(
      " ",
    );
  it("none of the EEA, CH, UK or their territories is allowed", () => {
    for (const c of blocked) {
      expect(GEMINI_ALLOWED_COUNTRIES.has(c)).toBe(false);
      expect(geminiCountryAllowed(c)).toBe(false);
    }
  });
  it("India and the United States are allowed; the verified list has 191 countries", () => {
    expect(geminiCountryAllowed("IN")).toBe(true);
    expect(geminiCountryAllowed("US")).toBe(true);
    expect(GEMINI_ALLOWED_COUNTRIES.size).toBe(191);
  });
  it("a country on neither list is not allowed", () => {
    for (const c of ["CN", "RU", "HK", "KP", "IR", "CU", "ZZ"]) {
      expect(geminiCountryAllowed(c)).toBe(false);
    }
  });
  it("lower case and unknown", () => {
    expect(geminiCountryAllowed("us")).toBe(true);
    expect(geminiCountryAllowed("")).toBe(false);
    expect(geminiCountryAllowed(undefined)).toBe(false);
  });
});
