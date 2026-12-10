import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { SignInPanel } from "@/app/sign-in/sign-in-panel";
import { MarketingHeader } from "@/components/shell/marketing-header";
import { parseAuthErrorCode } from "@/lib/auth/messages";
import { type SignInMethod, safeNextPath } from "@/lib/auth/paths";
import { getViewer } from "@/lib/auth/server";

export const metadata: Metadata = {
  title: "Sign in",
  description: "Continue with Google, or try SourceLens as a guest.",
};

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/**
 * Sign in: one centred card on night, under the public top bar. After sign-in the person goes to
 * `next` when it is a safe same-site path, else to "/" (lib/auth/paths.ts).
 */
export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const next = safeNextPath(first(params.next));
  const rawMethod = first(params.method);
  const method: SignInMethod | null =
    rawMethod === "google" || rawMethod === "guest" ? rawMethod : null;
  const error = parseAuthErrorCode(first(params.error));

  const viewer = await getViewer();
  if (viewer && !error) redirect(next);

  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <MarketingHeader />
      <main
        id="main"
        tabIndex={-1}
        className="flex flex-1 items-start justify-center px-gutter py-10 focus:outline-none sm:items-center sm:py-16"
      >
        <SignInPanel next={next} method={method} error={error} signedIn={viewer !== null} />
      </main>
    </div>
  );
}
