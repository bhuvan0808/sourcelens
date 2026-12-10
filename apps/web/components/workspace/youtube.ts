/**
 * YouTube documents (DESIGN.md section 7): a transcript laid out as a PDF whose lines begin with a
 * timestamp, "[1:05] ..." or "[1:02:05] ...". A citation whose cited text begins with one opens
 * the player at that moment. Pure helpers, unit-tested.
 */

const LEADING_TIMESTAMP = /^\s*\[(\d{1,3}):(\d{2})(?::(\d{2}))?\]/;

/**
 * Seconds from a timestamp at the very start of `text`: "[m:ss]" or "[h:mm:ss]". Null when the
 * text does not begin with one, or when a field is out of range ("[1:75]").
 */
export function leadingTimestamp(text: string): number | null {
  const match = LEADING_TIMESTAMP.exec(text);
  if (!match) return null;
  const [, first, second, third] = match;
  if (third === undefined) {
    // [m:ss]
    const minutes = Number(first);
    const seconds = Number(second);
    if (seconds > 59) return null;
    return minutes * 60 + seconds;
  }
  // [h:mm:ss]
  const hours = Number(first);
  const minutes = Number(second);
  const seconds = Number(third);
  if (minutes > 59 || seconds > 59) return null;
  return hours * 3600 + minutes * 60 + seconds;
}

/** "1:05" or "1:02:05", for a label such as "Play from 1:05". */
export function formatTimestamp(totalSeconds: number): string {
  const whole = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const seconds = whole % 60;
  const ss = String(seconds).padStart(2, "0");
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, "0")}:${ss}`;
  return `${minutes}:${ss}`;
}

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

/**
 * The privacy-enhanced embed address (youtube-nocookie.com, allowed by the security policy's
 * frame-src). `start` opens the video at that second. Null for anything that is not a video id.
 */
export function youtubeEmbedUrl(videoId: string, startSeconds?: number | null): string | null {
  if (!VIDEO_ID.test(videoId)) return null;
  const url = new URL(`https://www.youtube-nocookie.com/embed/${videoId}`);
  url.searchParams.set("rel", "0");
  if (startSeconds !== null && startSeconds !== undefined && startSeconds > 0) {
    url.searchParams.set("start", String(Math.floor(startSeconds)));
  }
  return url.toString();
}

/**
 * A source address that may be shown as a link: http or https only, so a stored value can never
 * become a `javascript:` or `data:` link. Null otherwise.
 */
export function safeExternalUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}
