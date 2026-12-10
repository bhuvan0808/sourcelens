import type { RequestHandler, Response } from "express";
import { type Db, tokenVerifier, userClient } from "../db/clients.js";
import { HttpError } from "../lib/errors.js";

/** Who is calling, taken only from the verified access token (CLAUDE.md invariant 1). */
export interface AuthContext {
  userId: string;
  isGuest: boolean;
  /** The caller's access token. Never log it. */
  token: string;
  /** Request-scoped client: row-level security applies to everything it reads. */
  db: Db;
}

declare global {
  namespace Express {
    interface Locals {
      auth?: AuthContext;
    }
  }
}

const BEARER = /^Bearer\s+([A-Za-z0-9._~+/=-]+)$/;

/**
 * Verifies the Supabase access token and puts the caller on res.locals.auth.
 * Asymmetric signing keys are checked locally against the cached key set; symmetric ones are
 * checked with the Auth server (supabase-js getClaims handles both).
 */
export const requireAuth: RequestHandler = async (req, res, next) => {
  const match = BEARER.exec(req.get("authorization") ?? "");
  const token = match?.[1];
  if (!token) throw new HttpError("unauthorized", "Sign in to continue.");

  const { data, error } = await tokenVerifier().auth.getClaims(token);
  const claims = data?.claims;
  if (error || !claims || claims.role !== "authenticated" || typeof claims.sub !== "string") {
    throw new HttpError("unauthorized", "Your session has ended. Sign in again.");
  }

  // A token outlives its account by up to an hour. The account's own profile row, read as the
  // caller (row-level security), proves the account still exists; a deleted account gets 401 and
  // nothing is written under its id (invariant 14).
  const db = userClient(token);
  const { data: profile, error: profileError } = await db
    .from("profiles")
    .select("id")
    .eq("id", claims.sub)
    .maybeSingle();
  if (profileError) throw new Error("auth: profile lookup failed");
  if (!profile) throw new HttpError("unauthorized", "Your session has ended. Sign in again.");

  res.locals.auth = {
    userId: claims.sub,
    isGuest: claims.is_anonymous === true,
    token,
    db,
  };
  next();
};

/** The authenticated caller. Throws if requireAuth did not run, which is a programming error. */
export function auth(res: Response): AuthContext {
  const value = res.locals.auth;
  if (!value) throw new Error("requireAuth must run before this handler.");
  return value;
}
