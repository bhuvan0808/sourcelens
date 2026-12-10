// The caller's country for the Gemini free-tier check (DECISIONS.md 3.7, "Country").
import type { Request } from "express";
import { llmConfig } from "../llm/config.js";
import { geminiCountryAllowed } from "../llm/eligibility.js";

const ISO_COUNTRY = /^[A-Z]{2}$/;

/**
 * ISO 3166-1 alpha-2 code from `x-vercel-ip-country`, or null when missing or malformed (unknown,
 * which blocks Gemini). `override` (FREE_TIER_GEO_OVERRIDE, development only; llmConfig() already
 * returns null for it in production) replaces the header.
 */
export function countryFrom(header: string | undefined, override: string | null): string | null {
  const value = (override ?? header ?? "").trim().toUpperCase();
  return ISO_COUNTRY.test(value) ? value : null;
}

/** True when Gemini's free tier may be offered in this country (the model layer's list); unknown never. */
export function geminiOfferedIn(country: string | null): boolean {
  return geminiCountryAllowed(country);
}

/** The verified request's country, or null when unknown. */
export function callerCountry(req: Request): string | null {
  return countryFrom(req.get("x-vercel-ip-country"), llmConfig().geoOverride);
}
