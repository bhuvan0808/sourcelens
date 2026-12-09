import { z } from "zod";
import { HttpError, notFound } from "../lib/errors.js";

/**
 * Parses a request body or query with a shared schema. The error names the failing fields, never
 * their values, so no user content reaches the response or the logs.
 */
export function parseWith<T extends z.ZodType>(schema: T, value: unknown): z.infer<T> {
  const result = schema.safeParse(value);
  if (!result.success) {
    const fields = [...new Set(result.error.issues.map((i) => i.path.join(".") || "body"))];
    throw new HttpError("invalid_input", `The request is not valid (${fields.join(", ")}).`);
  }
  return result.data;
}

const Uuid = z.uuid();

/**
 * Reads an id from the path. A malformed id is reported as not found, the same as an id the caller
 * does not own, so ids cannot be probed (CLAUDE.md invariant 4).
 */
export function uuidParam(value: unknown): string {
  const result = Uuid.safeParse(value);
  if (!result.success) throw notFound();
  return result.data;
}
