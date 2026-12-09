// Content-free structured logger. Log IDs, counts, timings, codes and verdicts only:
// never document text, questions, answers, tokens or signed URLs (CLAUDE.md invariant 15).
// Long strings are replaced by their length so content cannot slip into logs by accident.

type Field = string | number | boolean | null | undefined;
type Fields = Record<string, Field>;

const MAX_STRING = 80;

function sanitize(fields: Fields): Record<string, string | number | boolean | null> {
  const out: Record<string, string | number | boolean | null> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    if (typeof value === "string" && value.length > MAX_STRING) {
      out[key] = `[redacted:${value.length}]`;
    } else {
      out[key] = value;
    }
  }
  return out;
}

function write(level: "info" | "warn" | "error", event: string, fields: Fields = {}) {
  if (process.env.NODE_ENV === "test" && process.env.LOG_IN_TESTS !== "1") return;
  const line = JSON.stringify({ level, event, t: new Date().toISOString(), ...sanitize(fields) });
  if (level === "error") console.error(line);
  else console.log(line);
}

export const log = {
  info: (event: string, fields?: Fields) => write("info", event, fields),
  warn: (event: string, fields?: Fields) => write("warn", event, fields),
  error: (event: string, fields?: Fields) => write("error", event, fields),
};
