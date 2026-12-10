import { ErrorBody } from "@sourcelens/shared";
import { describe, expect, it } from "vitest";
import { HttpError } from "./errors.js";

describe("HttpError", () => {
  it("carries pausedReason in the body only when set (3.7)", () => {
    const paused = new HttpError("budget_reached", "Asking is paused.", {
      retryable: true,
      retryAfterSeconds: 60,
      pausedReason: "daily_cap",
    });
    expect(paused.status).toBe(503);
    expect(ErrorBody.parse(paused.toBody())).toEqual({
      error: {
        code: "budget_reached",
        message: "Asking is paused.",
        retryable: true,
        pausedReason: "daily_cap",
      },
    });
    const consent = new HttpError("fallback_consent_required", "Allow?", { pausedReason: "floor" });
    expect(consent.status).toBe(409);
    expect(consent.toBody().error.pausedReason).toBe("floor");
    expect(new HttpError("not_found", "Not found.").toBody()).toEqual({
      error: { code: "not_found", message: "Not found.", retryable: false },
    });
  });
});
