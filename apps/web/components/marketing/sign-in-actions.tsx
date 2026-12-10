import { cn } from "cn";

import { DocumentLink } from "@/components/shell/document-link";
import { Button } from "@/components/ui/button";
import { signInHref } from "@/lib/auth/paths";

/**
 * The two ways in, as links to the sign-in page, which focuses the chosen action. Google is the
 * view's one primary button, matching the sign-in panel.
 */
export function SignInActions({ className }: { className?: string }) {
  return (
    <div className={cn("flex flex-wrap items-center gap-3", className)}>
      <Button
        size="lg"
        nativeButton={false}
        render={<DocumentLink href={signInHref(null, { method: "google" })} />}
      >
        Continue with Google
      </Button>
      <Button
        size="lg"
        variant="outline"
        nativeButton={false}
        render={<DocumentLink href={signInHref(null, { method: "guest" })} />}
      >
        Try as guest
      </Button>
    </div>
  );
}
