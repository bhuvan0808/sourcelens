import { cache } from "react";

import { type Viewer, viewerFromClaims } from "@/lib/auth/viewer";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * The current viewer from the verified session (`getClaims` checks the token's signature), or
 * null when signed out. Cached per request, so layouts and pages can both call it.
 */
export const getViewer = cache(async (): Promise<Viewer | null> => {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.getClaims();
  if (error || !data?.claims?.sub) return null;
  return viewerFromClaims(data.claims);
});
