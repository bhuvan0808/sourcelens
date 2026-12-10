import { describe, expect, it } from "vitest";
import { bearerMatches } from "./secret.js";

describe("bearerMatches", () => {
  const secret = "s3cret-value-of-some-length";

  it("accepts exactly the configured secret", () => {
    expect(bearerMatches(`Bearer ${secret}`, secret)).toBe(true);
  });

  it("refuses a missing header, another scheme, a wrong or wrong-length secret", () => {
    expect(bearerMatches(undefined, secret)).toBe(false);
    expect(bearerMatches("", secret)).toBe(false);
    expect(bearerMatches(`Basic ${secret}`, secret)).toBe(false);
    expect(bearerMatches(`Bearer ${secret.slice(0, -1)}x`, secret)).toBe(false);
    expect(bearerMatches(`Bearer ${secret}x`, secret)).toBe(false);
    expect(bearerMatches("Bearer a", secret)).toBe(false);
    expect(bearerMatches(`Bearer ${secret} extra`, secret)).toBe(false);
  });

  it("never matches when the secret is unset or empty", () => {
    expect(bearerMatches("Bearer ", undefined)).toBe(false);
    expect(bearerMatches("Bearer undefined", undefined)).toBe(false);
    expect(bearerMatches("Bearer x", "")).toBe(false);
  });
});
