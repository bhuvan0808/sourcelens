/**
 * "Today", "Yesterday", "3d", "2w", then "9 Dec". Short, for the sidebar's trailing dates.
 *
 * Days are the viewer's own calendar days, not UTC days: "Today" has to mean the person's today.
 * With UTC days, someone in India (UTC+5:30) saw "Yesterday" on a chat from 01:00 that morning.
 * The dates written out elsewhere stay UTC (lib/format.ts); only these relative words follow the
 * viewer.
 *
 * Hydration: the only caller is the sidebar's chat list, which is fetched in the browser after
 * mount (no layout prefetches it), so the server never renders one of these labels and its zone
 * never meets the viewer's. If a list is ever prefetched on the server, render this label after
 * mount there.
 *
 * `timeZone` is for tests; leave it out to use the runtime's zone (the viewer's, in a browser).
 */
export function relativeDate(value: string, now: number = Date.now(), timeZone?: string): string {
  const time = Date.parse(value);
  if (Number.isNaN(time)) return "";
  const { day, short } = formatsFor(timeZone);
  const days = dayNumber(now, day) - dayNumber(time, day);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days}d`;
  if (days < 28) return `${Math.floor(days / 7)}w`;
  return short.format(time);
}

const DAY_MS = 86_400_000;

interface ZoneFormats {
  /** Year, month and day as numbers, to tell which calendar day a moment falls on. */
  day: Intl.DateTimeFormat;
  /** "9 Dec". */
  short: Intl.DateTimeFormat;
}

/** One pair of formatters per zone ("" is the runtime's own zone). */
const zoneFormats = new Map<string, ZoneFormats>();

function formatsFor(timeZone: string | undefined): ZoneFormats {
  const key = timeZone ?? "";
  let formats = zoneFormats.get(key);
  if (!formats) {
    formats = {
      day: new Intl.DateTimeFormat("en-GB", {
        year: "numeric",
        month: "numeric",
        day: "numeric",
        timeZone,
      }),
      short: new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone }),
    };
    zoneFormats.set(key, formats);
  }
  return formats;
}

/**
 * The calendar day `time` falls on in the formatter's zone, as a whole number of days. The date is
 * read as written there and counted on the UTC calendar, which has no daylight-saving steps, so
 * two of these always differ by whole calendar days.
 */
function dayNumber(time: number, format: Intl.DateTimeFormat): number {
  let year = 1970;
  let month = 1;
  let day = 1;
  for (const part of format.formatToParts(time)) {
    if (part.type === "year") year = Number(part.value);
    else if (part.type === "month") month = Number(part.value);
    else if (part.type === "day") day = Number(part.value);
  }
  return Date.UTC(year, month - 1, day) / DAY_MS;
}
