/**
 * Which versions' briefs this browser has already opened, so the brief opens by itself once,
 * when a version is first ready (IMPLEMENTATION 14.3). Version ids only; nothing about the
 * document's content is stored. Storage can be unavailable (private windows, quotas): then the
 * brief simply opens again.
 */

const STORAGE_KEY = "sourcelens.brief-seen";
const MAX_ENTRIES = 200;

function read(): string[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

export function hasSeenBrief(versionId: string): boolean {
  return read().includes(versionId);
}

export function markBriefSeen(versionId: string): void {
  try {
    const ids = read().filter((id) => id !== versionId);
    ids.push(versionId);
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(ids.slice(-MAX_ENTRIES)));
  } catch {
    // Storage is optional.
  }
}
