import { currentConsentVersion, GEMINI_CONSENT_VERSION } from "@sourcelens/shared";
import type { LlmConfig } from "./config.js";
import type { KillSwitches } from "./store.js";
import type { Eligibility, PaidMode, PausedReason } from "./types.js";

// Who may use which tier (docs/DECISIONS.md 3.5, 3.7). Pure: the caller reads the profile, the
// kill switches (15 s cache in store.ts), the budget decision and the country header.

/** EEA, Switzerland, the UK and their territories: never allowed (3.7; unit-tested). */
export const GEMINI_BLOCKED_COUNTRIES: ReadonlySet<string> = new Set(
  "AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE IS LI NO CH GB AX GF GP MQ RE YT MF GI GG JE IM".split(
    " ",
  ),
);

/**
 * Countries where the Gemini free tier may be offered: 191 ISO 3166-1 alpha-2 codes.
 * Source: Google's available-regions page (https://aistudio.google.com/docs/available-regions),
 * fetched on 10 December 2026 (248 entries), minus the EEA, Switzerland, the UK, the EU outermost
 * regions and the UK-associated territories, because the Gemini API terms allow only Paid Services
 * for users there. A country missing here only hides Gemini, which
 * is safe. Re-check the page before changing this list.
 */
const AVAILABLE_REGIONS =
  "AD AE AG AI AL AM AO AQ AR AS AU AW AZ BA BB BD BF BH BI BJ BL BM BN BO " +
  "BQ BR BS BT BW BZ CA CC CD CF CG CI CK CL CM CO CR CV CW CX DJ DM DO DZ " +
  "EC EG EH ER ET FJ FK FM FO GA GD GE GH GL GM GN GQ GS GT GU GW GY HM HN " +
  "HT ID IL IN IO IQ JM JO JP KE KG KH KI KM KN KR KW KY KZ LA LB LC LK LR " +
  "LS LY MA MC MD ME MG MH MK ML MN MP MR MS MU MV MW MX MY MZ NA NC NE NF " +
  "NG NI NP NR NU NZ OM PA PE PG PH PK PM PN PR PS PW PY QA RS RW SA SB SC " +
  "SD SG SH SL SM SN SO SR SS ST SV SY SZ TC TD TG TH TJ TK TL TM TN TO TR " +
  "TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE ZA ZM ZW";

export const GEMINI_ALLOWED_COUNTRIES: ReadonlySet<string> = new Set(
  AVAILABLE_REGIONS.split(" ").filter((c) => c !== "" && !GEMINI_BLOCKED_COUNTRIES.has(c)),
);

/** True when the Gemini free tier may be offered in this country; unknown never. */
export function geminiCountryAllowed(country: string | null | undefined): boolean {
  if (!country) return false;
  const c = country.trim().toUpperCase();
  return GEMINI_ALLOWED_COUNTRIES.has(c) && !GEMINI_BLOCKED_COUNTRIES.has(c);
}

/** Consent columns of `profiles` (8.1). */
export interface ConsentProfile {
  allow_free_fallback: boolean;
  free_fallback_consent_version: string | null;
  age_confirmed_at: string | null;
  allow_gemini_free: boolean;
  gemini_consent_version: string | null;
}

/** Base consent counts only at the version the server renders now (3.7). */
export function hasBaseConsent(p: ConsentProfile | null, groqZdrConfirmed: boolean): boolean {
  return (
    p?.allow_free_fallback === true &&
    p.age_confirmed_at !== null &&
    p.free_fallback_consent_version === currentConsentVersion(groqZdrConfirmed)
  );
}

/** Gemini consent needs current base consent and the current Gemini version (3.7). */
export function hasGeminiConsent(p: ConsentProfile | null, groqZdrConfirmed: boolean): boolean {
  return (
    p !== null &&
    hasBaseConsent(p, groqZdrConfirmed) &&
    p.allow_gemini_free &&
    p.gemini_consent_version === GEMINI_CONSENT_VERSION
  );
}

export interface EligibilityInput {
  ownerId: string; // from the verified token, never from the client (invariant 1)
  isGuest: boolean;
  profile: ConsentProfile | null;
  /** Every document in scope has is_sample = true. */
  allSamples: boolean;
  /** From x-vercel-ip-country (or the development override); null when unknown. */
  country: string | null;
  /** The budget's decision (budget.ts paidModeDetail). */
  paid: { mode: PaidMode; pausedReason: PausedReason | null };
  /** The /ask guard could not consume the caller's paid allowance (8.10). */
  userQuotaExceeded?: boolean;
  switches: KillSwitches;
  cfg: Pick<LlmConfig, "groqZdrConfirmed" | "geminiFreeEnabled" | "geminiKey">;
}

export interface EligibilityResult extends Eligibility {
  pausedReason: PausedReason | null;
  /**
   * Free slots run only because every document is a sample: they get no history and only the
   * question as typed (3.5 "Samples exception inputs"). C3 must honour this.
   */
  samplesException: boolean;
  /** The caller has current base consent. */
  consented: boolean;
}

/** 3.5 and 3.7: paidMode, freeAllowed and geminiAllowed for one run. */
export function eligibility(i: EligibilityInput): EligibilityResult {
  let paidMode = i.paid.mode;
  let pausedReason = i.paid.pausedReason;
  if (paidMode !== "off" && i.userQuotaExceeded) {
    paidMode = "off";
    pausedReason = "user_quota";
  }
  const consented = hasBaseConsent(i.profile, i.cfg.groqZdrConfirmed);
  const freeAllowed = i.switches.free && (consented || i.allSamples);
  const samplesException = freeAllowed && !consented && i.allSamples;
  const geminiConsentOk = samplesException
    ? i.profile?.age_confirmed_at != null
    : hasGeminiConsent(i.profile, i.cfg.groqZdrConfirmed);
  const geminiAllowed =
    freeAllowed &&
    geminiConsentOk &&
    geminiCountryAllowed(i.country) &&
    i.cfg.geminiFreeEnabled &&
    i.cfg.geminiKey !== undefined;
  return {
    paidMode,
    freeAllowed,
    geminiAllowed,
    excludeFamilies: [],
    ownerId: i.ownerId,
    isGuest: i.isGuest,
    pausedReason: paidMode === "off" ? pausedReason : null,
    samplesException,
    consented,
  };
}
