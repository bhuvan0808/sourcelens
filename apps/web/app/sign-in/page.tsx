import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { SignInPanel } from "@/app/sign-in/sign-in-panel";
import { MarketingHeader } from "@/components/shell/marketing-header";
import { SiteFooter } from "@/components/shell/site-footer";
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
    <div className="flex min-h-dvh flex-col">
      <MarketingHeader />
      <main id="main" tabIndex={-1} className="flex-1 focus:outline-none">
        <div className="mx-auto grid w-full max-w-page gap-12 px-gutter py-14 md:grid-cols-12 md:py-20">
          <div className="md:col-span-6 lg:col-span-7">
            <p className="mb-4 type-label text-muted-foreground">Sign in</p>
            <h1 className="type-display text-foreground">
              Ask your documents. Check every answer.
            </h1>
            <p className="mt-5 max-w-measure type-reading text-muted-foreground">
              Each sentence SourceLens writes is checked against the passage it cites, and each
              citation opens the page it came from. Only your account can open your documents.
            </p>
          </div>
          <div className="md:col-span-6 lg:col-span-5">
            <SignInPanel next={next} method={method} error={error} signedIn={viewer !== null} />
          </div>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
