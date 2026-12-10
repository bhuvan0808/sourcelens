// Day keys and reset times for quotas and circuits (docs/DECISIONS.md 3.4, 3.6).

/** The UTC date, yyyy-mm-dd. */
export function utcDate(now: Date): string {
  return now.toISOString().slice(0, 10);
}

/** The date in America/Los_Angeles, yyyy-mm-dd (Gemini's quota day). */
export function pacificDate(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/** The next 00:00 UTC after `now`. */
export function nextUtcMidnight(now: Date): Date {
  const d = new Date(now.getTime());
  d.setUTCHours(24, 0, 0, 0);
  return d;
}

function laOffsetMinutes(at: Date): number {
  const part = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    timeZoneName: "shortOffset",
  })
    .formatToParts(at)
    .find((p) => p.type === "timeZoneName")?.value;
  const m = /GMT([+-])(\d{1,2})(?::(\d{2}))?/.exec(part ?? "");
  if (!m) return -480;
  const sign = m[1] === "-" ? -1 : 1;
  return sign * (Number(m[2]) * 60 + Number(m[3] ?? 0));
}

/** The next midnight in America/Los_Angeles after `now`. */
export function nextPacificMidnight(now: Date): Date {
  const [y, mo, d] = pacificDate(now).split("-").map(Number) as [number, number, number];
  // Midnight of the next Pacific day, first guessed with today's offset, then corrected once.
  const guess = Date.UTC(y, mo - 1, d + 1, 0, 0, 0) - laOffsetMinutes(now) * 60_000;
  const corrected = Date.UTC(y, mo - 1, d + 1, 0, 0, 0) - laOffsetMinutes(new Date(guess)) * 60_000;
  return new Date(corrected);
}

/** Seconds until the next 00:00 UTC (for Retry-After on daily_cap and user_quota). */
export function secondsUntilUtcMidnight(now: Date): number {
  return Math.max(1, Math.ceil((nextUtcMidnight(now).getTime() - now.getTime()) / 1000));
}

/**
 * Parses a duration such as Groq's "1m26.4s", "3.382s", "810ms", Gemini's "9s", or a bare
 * number of seconds ("2"). Returns milliseconds, or undefined if it cannot be read.
 */
export function parseDurationMs(value: string | undefined | null): number | undefined {
  if (value === undefined || value === null) return undefined;
  const v = value.trim();
  if (v === "") return undefined;
  if (/^\d+(\.\d+)?$/.test(v)) return Math.round(Number(v) * 1000);
  const re = /(\d+(?:\.\d+)?)(ms|h|m|s)/g;
  let total = 0;
  let matched = "";
  for (let m = re.exec(v); m !== null; m = re.exec(v)) {
    const n = Number(m[1]);
    const unit = m[2];
    total +=
      unit === "ms" ? n : unit === "s" ? n * 1000 : unit === "m" ? n * 60_000 : n * 3_600_000;
    matched += m[0];
  }
  return matched.length === v.length ? Math.round(total) : undefined;
}

/** `Retry-After` as seconds or an HTTP date, in milliseconds from now. */
export function parseRetryAfterMs(value: string | undefined, now: Date): number | undefined {
  if (!value) return undefined;
  const asDuration = parseDurationMs(value);
  if (asDuration !== undefined) return asDuration;
  const at = Date.parse(value);
  return Number.isFinite(at) ? Math.max(0, at - now.getTime()) : undefined;
}
