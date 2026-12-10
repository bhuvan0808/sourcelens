import { createHash, timingSafeEqual } from "node:crypto";

const BEARER = /^Bearer\s+(\S+)$/;

/**
 * True when the Authorization header carries exactly `Bearer <secret>`. Both sides are hashed with
 * SHA-256 first, so timingSafeEqual always compares equal-length buffers and the comparison time
 * reveals neither the secret's length nor how many leading bytes matched (DECISIONS.md 7.2).
 * An unset or empty secret never matches, so a missing variable locks the route instead of opening it.
 */
export function bearerMatches(header: string | undefined, secret: string | undefined): boolean {
  if (!secret) return false;
  const presented = BEARER.exec(header ?? "")?.[1];
  if (!presented) return false;
  const a = createHash("sha256").update(presented, "utf8").digest();
  const b = createHash("sha256").update(secret, "utf8").digest();
  return timingSafeEqual(a, b);
}
