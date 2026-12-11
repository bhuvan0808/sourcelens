/**
 * Formatting for the interface. British English, UTC for every date and time so that what the
 * server recorded and what the person sees never disagree. Pure functions; safe on server and client.
 *
 * A date, a time with its zone and a size with its unit are joined by no-break spaces, so a line
 * never wraps inside "10 Dec 2026", "14:02 UTC" or "135.5 KB".
 */

type DateInput = string | number | Date;

const COUNT = new Intl.NumberFormat("en-GB");
const ONE_DECIMAL = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 1 });
const DATE = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
const TIME = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "UTC",
});

/** No-break space: keeps a number with its unit, and the parts of a date, on one line. */
const NBSP = "\u00a0";

function toDate(value: DateInput): Date {
  return value instanceof Date ? value : new Date(value);
}

/** "9 Dec 2026" (UTC), which does not wrap. */
export function formatDate(value: DateInput): string {
  return DATE.format(toDate(value)).replaceAll(" ", NBSP);
}

/** "9 Dec 2026, 14:02 UTC". It can wrap after the comma only. */
export function formatDateTime(value: DateInput): string {
  const date = toDate(value);
  return `${formatDate(date)}, ${TIME.format(date)}${NBSP}UTC`;
}

/** "1,204": a whole number with thousands separators. */
export function formatCount(count: number): string {
  return COUNT.format(count);
}

/**
 * "5 statements", "1 page", "1,204 passages". Pass `plural` for irregular words
 * (`pluralize(2, "query", "queries")`).
 */
export function pluralize(
  count: number,
  singular: string,
  plural: string = `${singular}s`,
): string {
  return `${COUNT.format(count)} ${count === 1 ? singular : plural}`;
}

const MIB = 1024 * 1024;

/**
 * "850 KB", "4.2 MB", "50 MB". Decimal units, except that a whole number of mebibytes (limits
 * such as 150 MiB) is shown in binary units so it reads as the round figure it was set as.
 * The number and its unit do not wrap apart.
 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return `0${NBSP}bytes`;
  if (bytes < 1000) return pluralize(Math.round(bytes), "byte").replace(" ", NBSP);
  const base = bytes % MIB === 0 ? 1024 : 1000;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / base;
  let unit = 0;
  // 999.95 and above would print as "1,000"; step up a unit instead.
  while (value >= 999.95 && unit < units.length - 1) {
    value /= base;
    unit += 1;
  }
  return `${ONE_DECIMAL.format(value)}${NBSP}${units[unit]}`;
}

/** "8.2 s", "1 min 4 s", "1 h 12 min". */
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "0 s";
  if (ms < 60_000) return `${ONE_DECIMAL.format(ms / 1000)} s`;
  const totalSeconds = Math.round(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) return minutes > 0 ? `${hours} h ${minutes} min` : `${hours} h`;
  return seconds > 0 ? `${minutes} min ${seconds} s` : `${minutes} min`;
}

/** For "Try again in …": "30 seconds", "2 minutes", "6 hours 12 minutes". Rounds up. */
export function formatRetryAfter(seconds: number): string {
  const s = Math.max(1, Math.ceil(seconds));
  if (s < 60) return pluralize(s, "second");
  const totalMinutes = Math.ceil(s / 60);
  if (totalMinutes < 60) return pluralize(totalMinutes, "minute");
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return minutes > 0
    ? `${pluralize(hours, "hour")} ${pluralize(minutes, "minute")}`
    : pluralize(hours, "hour");
}

/**
 * "p. 4", "pp. 4, 7, 12", "pp. 3–6, 9". Sorted and de-duplicated; runs of three or more
 * consecutive pages collapse into an en-dash range. Empty input gives "".
 */
export function pageList(pages: readonly number[]): string {
  const sorted = [...new Set(pages.filter((p) => Number.isInteger(p) && p > 0))].sort(
    (a, b) => a - b,
  );
  if (sorted.length === 0) return "";

  const parts: string[] = [];
  let start = sorted[0];
  let end = start;
  const flush = () => {
    if (end - start >= 2) parts.push(`${start}–${end}`);
    else if (end === start) parts.push(String(start));
    else parts.push(String(start), String(end));
  };
  for (const page of sorted.slice(1)) {
    if (page === end + 1) {
      end = page;
      continue;
    }
    flush();
    start = page;
    end = page;
  }
  flush();

  return `${sorted.length === 1 ? "p." : "pp."} ${parts.join(", ")}`;
}
