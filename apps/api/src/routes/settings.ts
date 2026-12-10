import { currentConsentVersion, Settings, UpdateSettingsRequest } from "@sourcelens/shared";
import { type Request, Router } from "express";
import { auth } from "../http/auth.js";
import { callerCountry, geminiOfferedIn } from "../http/country.js";
import { parseWith } from "../http/validate.js";
import { notFound } from "../lib/errors.js";
import { log } from "../lib/log.js";
import { llmConfig } from "../llm/config.js";
import { consentUpdate, getConsent, toSettings, updateConsent } from "../repo/profiles.js";

// GET and PATCH /settings: consent to free fallback providers (DECISIONS.md 3.7, 9.1, 9.3).
// Mounted by create-app.ts; see packages/shared/src/routes.ts for the contract.
export const settingsRouter: Router = Router();

/** The base consent version the server renders now (flips with GROQ_ZDR_CONFIRMED). */
export function serverConsentVersion(): string {
  return currentConsentVersion(llmConfig().groqZdrConfirmed);
}

/** Gemini's free tier can be offered to this caller: switched on, keyed, and in an allowed country. */
export function geminiAvailableFor(req: Request): boolean {
  const cfg = llmConfig();
  return Boolean(cfg.geminiFreeEnabled && cfg.geminiKey) && geminiOfferedIn(callerCountry(req));
}

settingsRouter.get("/settings", async (req, res) => {
  const { userId, db } = auth(res);
  const row = await getConsent(db, userId);
  if (!row) throw notFound();
  res.json(Settings.parse(toSettings(row, serverConsentVersion(), geminiAvailableFor(req))));
});

settingsRouter.patch("/settings", async (req, res) => {
  const { userId, db } = auth(res);
  const body = parseWith(UpdateSettingsRequest, req.body);
  const version = serverConsentVersion();
  const geminiAvailable = geminiAvailableFor(req);
  // The stored row decides whether consent is being given (validated and stamped) or is already
  // current (left exactly as it is, so its date does not move).
  const stored = await getConsent(db, userId);
  if (!stored) throw notFound();
  const update = consentUpdate(body, version, geminiAvailable, new Date(), stored);
  const row = Object.keys(update).length === 0 ? stored : await updateConsent(userId, update);
  if (!row) throw notFound();
  const settings = toSettings(row, version, geminiAvailable);
  // Consent to free providers is a privacy decision: record that it changed (no content).
  log.info("settings_updated", {
    userId,
    allowFreeFallback: settings.allowFreeFallback,
    allowGeminiFree: settings.allowGeminiFree,
  });
  res.json(Settings.parse(settings));
});
