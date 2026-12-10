// The caller's account: settings, daily question count, last-seen time and the start of account
// deletion. Reads that serve the caller take the request-scoped client (RLS applies); writes use the
// secret key and filter by the caller's id, which is profiles.id (CLAUDE.md invariant 3).
import {
  GEMINI_CONSENT_VERSION,
  type Settings,
  type UpdateSettingsRequest,
} from "@sourcelens/shared";
import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { adminClient, type Db } from "../db/clients.js";
import { HttpError } from "../lib/errors.js";

// ---------- Consent (DECISIONS.md 3.7 and 8.1) ----------

/** The consent columns of public.profiles (8.1). */
export interface ConsentRow {
  allow_free_fallback: boolean;
  free_fallback_consent_at: string | null;
  free_fallback_consent_version: string | null;
  age_confirmed_at: string | null;
  allow_gemini_free: boolean;
  gemini_consent_at: string | null;
  gemini_consent_version: string | null;
}

export const CONSENT_COLUMNS =
  "allow_free_fallback, free_fallback_consent_at, free_fallback_consent_version, age_confirmed_at, allow_gemini_free, gemini_consent_at, gemini_consent_version";

export interface EffectiveConsent {
  /** Base consent counts: switched on, age confirmed, and given to the text the server renders now. */
  freeFallback: boolean;
  /** Gemini consent counts: current base consent and the current Gemini version. Country is separate. */
  gemini: boolean;
}

/**
 * Which consents count now (3.7, "Version check"). A consent given to an older text, or without
 * the age confirmation, does not count; the user is asked again. Pure.
 */
export function effectiveConsent(row: ConsentRow, currentVersion: string): EffectiveConsent {
  const freeFallback =
    row.allow_free_fallback &&
    row.age_confirmed_at !== null &&
    row.free_fallback_consent_at !== null &&
    row.free_fallback_consent_version === currentVersion;
  const gemini =
    freeFallback &&
    row.allow_gemini_free &&
    row.gemini_consent_at !== null &&
    row.gemini_consent_version === GEMINI_CONSENT_VERSION;
  return { freeFallback, gemini };
}

/** The Settings payload: effective toggles, the stored dates, and the read-only fields. Pure. */
export function toSettings(
  row: ConsentRow,
  currentVersion: string,
  geminiAvailable: boolean,
): Settings {
  const consent = effectiveConsent(row, currentVersion);
  return {
    allowFreeFallback: consent.freeFallback,
    consentVersion: row.free_fallback_consent_version,
    consentAt: isoOrNull(row.free_fallback_consent_at),
    currentConsentVersion: currentVersion,
    allowGeminiFree: consent.gemini,
    geminiConsentAt: consent.gemini ? isoOrNull(row.gemini_consent_at) : null,
    geminiAvailable,
  };
}

function isoOrNull(value: string | null): string | null {
  return value === null ? null : new Date(value).toISOString();
}

const CLEARED_GEMINI = {
  allow_gemini_free: false,
  gemini_consent_at: null,
  gemini_consent_version: null,
} as const;

/**
 * The profile columns a PATCH /settings writes, or a 400 (9.1, 3.7). `stored` is the caller's row
 * as it is now; a consent that already counts is never stamped again, so its date stays the date
 * the user gave it.
 * - base off: both toggles false and every consent column cleared;
 * - base on while the stored base consent is current (same version, age confirmed): nothing about
 *   the base consent changes, and `ageConfirmed` and `consentVersion` are not needed;
 * - base on otherwise (given or renewed): needs `ageConfirmed: true` and `consentVersion` equal to
 *   the current base version, and stamps both dates;
 * - Gemini on while the stored Gemini consent is current: unchanged;
 * - Gemini on otherwise (off to on): needs Gemini offered in the caller's country and
 *   `geminiConsentVersion` equal to GEMINI_CONSENT_VERSION, and stamps its date;
 * - Gemini off: clears only the Gemini columns; Gemini omitted: left as stored.
 * Pure: `now` stamps the consent dates. An empty result means there is nothing to write.
 */
export function consentUpdate(
  body: UpdateSettingsRequest,
  currentVersion: string,
  geminiAvailable: boolean,
  now: Date,
  stored: ConsentRow | null = null,
): Partial<ConsentRow> {
  const at = now.toISOString();
  if (!body.allowFreeFallback) {
    if (body.allowGeminiFree === true) {
      throw new HttpError("invalid_input", "Google Gemini needs the free providers to be allowed.");
    }
    return {
      allow_free_fallback: false,
      free_fallback_consent_at: null,
      free_fallback_consent_version: null,
      age_confirmed_at: null,
      ...CLEARED_GEMINI,
    };
  }
  const current = stored
    ? effectiveConsent(stored, currentVersion)
    : { freeFallback: false, gemini: false };
  const update: Partial<ConsentRow> = {};
  if (!current.freeFallback) {
    // Consent is being given or renewed: validate it and stamp it.
    if (body.ageConfirmed !== true) {
      throw new HttpError("invalid_input", "Confirm that you are 18 or older.");
    }
    if (body.consentVersion !== currentVersion) {
      throw new HttpError(
        "invalid_input",
        "The consent text has changed. Read it again, then allow.",
      );
    }
    Object.assign(update, {
      allow_free_fallback: true,
      free_fallback_consent_at: at,
      free_fallback_consent_version: currentVersion,
      age_confirmed_at: at,
    });
  }
  if (body.allowGeminiFree === true) {
    if (!current.gemini) {
      if (!geminiAvailable) {
        throw new HttpError("invalid_input", "Google's free tier is not offered in your region.");
      }
      if (body.geminiConsentVersion !== GEMINI_CONSENT_VERSION) {
        throw new HttpError(
          "invalid_input",
          "The Google Gemini consent text has changed. Read it again, then allow.",
        );
      }
      Object.assign(update, {
        allow_gemini_free: true,
        gemini_consent_at: at,
        gemini_consent_version: GEMINI_CONSENT_VERSION,
      });
    }
  } else if (body.allowGeminiFree === false) {
    Object.assign(update, CLEARED_GEMINI);
  }
  return update;
}

/** The caller's consent columns, or null when the profile row does not exist (for example, mid-purge). */
export async function getConsent(db: Db, userId: string): Promise<ConsentRow | null> {
  const { data, error } = await db
    .from("profiles")
    .select(CONSENT_COLUMNS)
    .eq("id", userId)
    .maybeSingle();
  if (error) throw error;
  return (data as ConsentRow | null) ?? null;
}

/** Writes the owner's consent columns and returns them as stored, or null when there is no profile. */
export async function updateConsent(
  ownerId: string,
  update: Partial<ConsentRow>,
): Promise<ConsentRow | null> {
  const { data, error } = await adminClient()
    .from("profiles")
    .update(update)
    .eq("id", ownerId)
    .select(CONSENT_COLUMNS)
    .maybeSingle();
  if (error) throw error;
  return (data as ConsentRow | null) ?? null;
}

/** Today's counters for the caller (usage_daily, 8.10). Request-scoped client: RLS applies. */
export interface DailyUsage {
  questions: number;
  paidQuestions: number;
  freeAnswers: number;
  pagesIngested: number;
  briefs: number;
}

export async function getDailyUsage(db: Db, userId: string, day: string): Promise<DailyUsage> {
  const { data, error } = await db
    .from("usage_daily")
    .select("questions, paid_questions, free_answers, pages_ingested, briefs")
    .eq("owner_id", userId)
    .eq("day", day)
    .maybeSingle();
  if (error) throw error;
  const row = data as {
    questions: number;
    paid_questions: number;
    free_answers: number;
    pages_ingested: number;
    briefs: number;
  } | null;
  return {
    questions: row?.questions ?? 0,
    paidQuestions: row?.paid_questions ?? 0,
    freeAnswers: row?.free_answers ?? 0,
    pagesIngested: row?.pages_ingested ?? 0,
    briefs: row?.briefs ?? 0,
  };
}

/** Moves the owner's last_seen_at forward to `at`; never backwards. */
export async function markSeen(ownerId: string, at: Date): Promise<void> {
  const iso = at.toISOString();
  const { error } = await adminClient()
    .from("profiles")
    .update({ last_seen_at: iso })
    .eq("id", ownerId)
    .lt("last_seen_at", iso);
  if (error) throw error;
}

export type SessionCheck = "current" | "ended" | "unavailable";

/**
 * Asks the Auth server whether the session behind this access token is still valid and belongs to
 * this user (IMPLEMENTATION.md 9.3). Local token verification cannot see a signed-out session;
 * this can. "unavailable" means the Auth server could not answer, which is not the same as "ended".
 */
export async function checkSession(token: string, userId: string): Promise<SessionCheck> {
  const { data, error } = await adminClient().auth.getUser(token);
  if (error) {
    const status = error.status ?? 0;
    return isAuthRetryableFetchError(error) || status >= 500 ? "unavailable" : "ended";
  }
  return data.user?.id === userId ? "current" : "ended";
}

/**
 * Starts deleting the owner's account in one transaction (start_account_deletion): every document
 * is hidden, pending jobs are cancelled, a pending account receipt is written and one purge_account
 * job is queued. Idempotent while that job is pending. Returns the receipt id.
 */
export async function startAccountDeletion(ownerId: string): Promise<string> {
  const { data, error } = await adminClient().rpc("start_account_deletion", {
    p_owner_id: ownerId,
  });
  if (error) throw error;
  if (typeof data !== "string" || data.length === 0) {
    throw new Error("start_account_deletion returned no receipt id.");
  }
  return data;
}
