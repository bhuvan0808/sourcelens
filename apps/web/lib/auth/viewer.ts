import type { JwtPayload } from "@supabase/supabase-js";

/** The signed-in person, as the interface needs them. Derived from verified token claims only. */
export interface Viewer {
  id: string;
  /** Null for guests. */
  email: string | null;
  /** Display name from the Google profile, when there is one. */
  name: string | null;
  /** An anonymous (guest) session: tighter limits, workspace kept for 7 days. */
  isGuest: boolean;
}

function stringClaim(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

export function viewerFromClaims(claims: JwtPayload): Viewer {
  const metadata: Record<string, unknown> = claims.user_metadata ?? {};
  return {
    id: claims.sub,
    email: stringClaim(claims.email),
    name: stringClaim(metadata.full_name) ?? stringClaim(metadata.name),
    isGuest: claims.is_anonymous === true,
  };
}

/** What to call the viewer in the interface: name, then email, then "Guest". */
export function viewerLabel(viewer: Viewer): string {
  if (viewer.isGuest) return "Guest";
  return viewer.name ?? viewer.email ?? "Your account";
}
