import { Settings, UpdateSettingsRequest } from "@sourcelens/shared";
import { Router } from "express";
import { auth } from "../http/auth.js";
import { parseWith } from "../http/validate.js";
import { notFound } from "../lib/errors.js";
import { log } from "../lib/log.js";
import { getSettings, updateSettings } from "../repo/profiles.js";

// GET and PATCH /settings. Mounted by app.ts; see packages/shared/src/routes.ts for the contract.
export const settingsRouter: Router = Router();

settingsRouter.get("/settings", async (_req, res) => {
  const { userId, db } = auth(res);
  const settings = await getSettings(db, userId);
  if (!settings) throw notFound();
  res.json(Settings.parse(settings));
});

settingsRouter.patch("/settings", async (req, res) => {
  const { userId } = auth(res);
  const body = parseWith(UpdateSettingsRequest, req.body);
  const settings = await updateSettings(userId, body);
  if (!settings) throw notFound();
  // Consent to free fallback providers is a privacy decision: record that it changed (no content).
  log.info("settings_updated", { userId, allowFreeFallback: settings.allowFreeFallback });
  res.json(Settings.parse(settings));
});
