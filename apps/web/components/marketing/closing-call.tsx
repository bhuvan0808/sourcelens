import Link from "next/link";

import { SignInActions } from "@/components/marketing/sign-in-actions";
import { Button } from "@/components/ui/button";

/** The landing page's last word: one suggestion, the two ways in, and where to read more. */
export function ClosingCall() {
  return (
    <section
      aria-labelledby="closing-title"
      className="grid gap-8 border-t border-rule-strong pt-10 lg:grid-cols-12 lg:gap-12"
    >
      <div className="lg:col-span-7">
        <h2 id="closing-title" className="type-display text-foreground">
          Try it on a document you know well.
        </h2>
        <p className="mt-4 max-w-measure type-reading text-muted-foreground">
          It is the quickest way to judge a checked answer: ask something you already know, then
          follow the citations to the page.
        </p>
      </div>
      <div className="flex flex-col items-start gap-5 lg:col-span-5 lg:justify-end">
        <SignInActions />
        <div className="flex flex-wrap gap-x-6 gap-y-2">
          <Button variant="link" nativeButton={false} render={<Link href="/how-it-works" />}>
            How it works
          </Button>
          <Button variant="link" nativeButton={false} render={<Link href="/privacy" />}>
            Privacy
          </Button>
        </div>
      </div>
    </section>
  );
}
