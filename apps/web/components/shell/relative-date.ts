/**
 * "Today", "Yesterday", "3d", "2w", then "9 Dec". Short, for the sidebar's trailing dates.
 * Day boundaries are UTC, like every other date in the interface (lib/format.ts).
 */
const SHORT_DATE = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});

const DAY_MS = 86_400_000;

export function relativeDate(value: string, now: number = Date.now()): string {
  const time = Date.parse(value);
  if (Number.isNaN(time)) return "";
  const days = Math.floor(now / DAY_MS) - Math.floor(time / DAY_MS);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days}d`;
  if (days < 28) return `${Math.floor(days / 7)}w`;
  return SHORT_DATE.format(new Date(time));
}
