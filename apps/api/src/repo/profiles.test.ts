import {
  CONSENT_VERSION_GROQ_30D,
  CONSENT_VERSION_GROQ_ZDR,
  GEMINI_CONSENT_VERSION,
  Settings,
} from "@sourcelens/shared";
import { describe, expect, it } from "vitest";
import { HttpError } from "../lib/errors.js";
import { type ConsentRow, consentUpdate, effectiveConsent, toSettings } from "./profiles.js";

const NOW = new Date("2026-12-10T08:00:00.000Z");
const V = CONSENT_VERSION_GROQ_30D;

const none: ConsentRow = {
  allow_free_fallback: false,
  free_fallback_consent_at: null,
  free_fallback_consent_version: null,
  age_confirmed_at: null,
  allow_gemini_free: false,
  gemini_consent_at: null,
  gemini_consent_version: null,
};

const both: ConsentRow = {
  allow_free_fallback: true,
  free_fallback_consent_at: "2026-12-10T07:00:00+00:00",
  free_fallback_consent_version: V,
  age_confirmed_at: "2026-12-10T07:00:00+00:00",
  allow_gemini_free: true,
  gemini_consent_at: "2026-12-10T07:00:00+00:00",
  gemini_consent_version: GEMINI_CONSENT_VERSION,
};

function code400(fn: () => unknown) {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(HttpError);
    expect((err as HttpError).status).toBe(400);
    return;
  }
  throw new Error("expected a 400");
}

describe("consentUpdate", () => {
  it("turning the base toggle off clears both toggles and every consent column", () => {
    expect(consentUpdate({ allowFreeFallback: false }, V, true, NOW)).toEqual(none);
  });

  it("refuses base consent without the age confirmation or with another version", () => {
    code400(() => consentUpdate({ allowFreeFallback: true, consentVersion: V }, V, true, NOW));
    code400(() =>
      consentUpdate(
        { allowFreeFallback: true, consentVersion: V, ageConfirmed: false },
        V,
        true,
        NOW,
      ),
    );
    code400(() => consentUpdate({ allowFreeFallback: true, ageConfirmed: true }, V, true, NOW));
    code400(() =>
      consentUpdate(
        { allowFreeFallback: true, ageConfirmed: true, consentVersion: CONSENT_VERSION_GROQ_ZDR },
        V,
        true,
        NOW,
      ),
    );
  });

  it("records base consent with its version and dates, leaving Gemini alone when omitted", () => {
    const update = consentUpdate(
      { allowFreeFallback: true, ageConfirmed: true, consentVersion: V },
      V,
      false,
      NOW,
    );
    expect(update).toEqual({
      allow_free_fallback: true,
      free_fallback_consent_at: NOW.toISOString(),
      free_fallback_consent_version: V,
      age_confirmed_at: NOW.toISOString(),
    });
  });

  it("refuses Gemini without base consent, outside an allowed country, or with another version", () => {
    code400(() => consentUpdate({ allowFreeFallback: false, allowGeminiFree: true }, V, true, NOW));
    const base = { allowFreeFallback: true, ageConfirmed: true, consentVersion: V };
    code400(() =>
      consentUpdate(
        { ...base, allowGeminiFree: true, geminiConsentVersion: GEMINI_CONSENT_VERSION },
        V,
        false,
        NOW,
      ),
    );
    code400(() => consentUpdate({ ...base, allowGeminiFree: true }, V, true, NOW));
    code400(() =>
      consentUpdate({ ...base, allowGeminiFree: true, geminiConsentVersion: "old" }, V, true, NOW),
    );
  });

  it("records Gemini consent, and turning Gemini off clears only its columns", () => {
    const base = { allowFreeFallback: true, ageConfirmed: true, consentVersion: V };
    expect(
      consentUpdate(
        { ...base, allowGeminiFree: true, geminiConsentVersion: GEMINI_CONSENT_VERSION },
        V,
        true,
        NOW,
      ),
    ).toMatchObject({
      allow_free_fallback: true,
      allow_gemini_free: true,
      gemini_consent_at: NOW.toISOString(),
      gemini_consent_version: GEMINI_CONSENT_VERSION,
    });
    expect(consentUpdate({ ...base, allowGeminiFree: false }, V, true, NOW)).toMatchObject({
      allow_free_fallback: true,
      allow_gemini_free: false,
      gemini_consent_at: null,
      gemini_consent_version: null,
    });
  });
});

describe("consentUpdate with consent already stored", () => {
  const baseOnly: ConsentRow = {
    ...both,
    allow_gemini_free: false,
    gemini_consent_at: null,
    gemini_consent_version: null,
  };
  const gemini = { allowGeminiFree: true, geminiConsentVersion: GEMINI_CONSENT_VERSION };

  it("current base consent: nothing to write, and no age confirmation or version is needed", () => {
    expect(consentUpdate({ allowFreeFallback: true }, V, true, NOW, baseOnly)).toEqual({});
    // A stale or missing version in the body does not matter while the stored consent is current.
    expect(
      consentUpdate({ allowFreeFallback: true, consentVersion: "old" }, V, true, NOW, both),
    ).toEqual({});
  });

  it("turning Gemini off keeps the base consent and its dates", () => {
    const update = consentUpdate(
      { allowFreeFallback: true, allowGeminiFree: false },
      V,
      true,
      NOW,
      both,
    );
    expect(update).toEqual({
      allow_gemini_free: false,
      gemini_consent_at: null,
      gemini_consent_version: null,
    });
  });

  it("turning Gemini on stamps only the Gemini consent, and still checks country and version", () => {
    expect(consentUpdate({ allowFreeFallback: true, ...gemini }, V, true, NOW, baseOnly)).toEqual({
      allow_gemini_free: true,
      gemini_consent_at: NOW.toISOString(),
      gemini_consent_version: GEMINI_CONSENT_VERSION,
    });
    code400(() => consentUpdate({ allowFreeFallback: true, ...gemini }, V, false, NOW, baseOnly));
    code400(() =>
      consentUpdate({ allowFreeFallback: true, allowGeminiFree: true }, V, true, NOW, baseOnly),
    );
  });

  it("Gemini already on: sending it again changes nothing", () => {
    expect(consentUpdate({ allowFreeFallback: true, ...gemini }, V, true, NOW, both)).toEqual({});
    expect(consentUpdate({ allowFreeFallback: true, ...gemini }, V, false, NOW, both)).toEqual({});
  });

  it("stored consent that no longer counts must be renewed: validated and stamped again", () => {
    const oldText: ConsentRow = { ...both, free_fallback_consent_version: "2025-01-01" };
    const noAge: ConsentRow = { ...both, age_confirmed_at: null };
    for (const stored of [oldText, noAge, none]) {
      code400(() => consentUpdate({ allowFreeFallback: true }, V, true, NOW, stored));
      code400(() =>
        consentUpdate({ allowFreeFallback: true, ageConfirmed: true }, V, true, NOW, stored),
      );
      expect(
        consentUpdate(
          { allowFreeFallback: true, ageConfirmed: true, consentVersion: V },
          V,
          true,
          NOW,
          stored,
        ),
      ).toEqual({
        allow_free_fallback: true,
        free_fallback_consent_at: NOW.toISOString(),
        free_fallback_consent_version: V,
        age_confirmed_at: NOW.toISOString(),
      });
    }
  });

  it("turning the base toggle off clears everything whatever is stored", () => {
    expect(consentUpdate({ allowFreeFallback: false }, V, true, NOW, both)).toEqual(none);
  });
});

describe("effectiveConsent", () => {
  it("counts consent given to the current texts", () => {
    expect(effectiveConsent(both, V)).toEqual({ freeFallback: true, gemini: true });
  });

  it("asks again when the base text changed (GROQ_ZDR_CONFIRMED flipped); Gemini falls with it", () => {
    expect(effectiveConsent(both, CONSENT_VERSION_GROQ_ZDR)).toEqual({
      freeFallback: false,
      gemini: false,
    });
  });

  it("does not count consent without the age confirmation or an old Gemini version", () => {
    expect(effectiveConsent({ ...both, age_confirmed_at: null }, V).freeFallback).toBe(false);
    expect(effectiveConsent({ ...both, gemini_consent_version: "2026-01-01" }, V)).toEqual({
      freeFallback: true,
      gemini: false,
    });
  });
});

describe("toSettings", () => {
  it("returns the effective toggles, ISO dates and the read-only fields", () => {
    const s = toSettings(both, V, true);
    expect(Settings.parse(s)).toEqual(s);
    expect(s).toEqual({
      allowFreeFallback: true,
      consentVersion: V,
      consentAt: "2026-12-10T07:00:00.000Z",
      currentConsentVersion: V,
      allowGeminiFree: true,
      geminiConsentAt: "2026-12-10T07:00:00.000Z",
      geminiAvailable: true,
    });
    const stale = toSettings(both, CONSENT_VERSION_GROQ_ZDR, false);
    expect(stale).toMatchObject({
      allowFreeFallback: false,
      consentVersion: V,
      currentConsentVersion: CONSENT_VERSION_GROQ_ZDR,
      allowGeminiFree: false,
      geminiConsentAt: null,
      geminiAvailable: false,
    });
    expect(Settings.parse(toSettings(none, V, false)).allowFreeFallback).toBe(false);
  });
});
