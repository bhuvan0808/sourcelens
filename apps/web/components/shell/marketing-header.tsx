import { DocumentLink } from "@/components/shell/document-link";
import { NavLink } from "@/components/shell/nav-link";
import { Wordmark } from "@/components/shell/wordmark";
import { Button } from "@/components/ui/button";

/** The public header: wordmark, How it works, Privacy, Sign in. Text links fold into the footer under 640 px. */
export function MarketingHeader() {
  return (
    <header className="border-b border-rule bg-background">
      <div className="mx-auto flex h-14 w-full max-w-page items-center justify-between gap-6 px-gutter">
        <Wordmark href="/" />
        <nav aria-label="Main" className="h-full">
          <ul className="flex h-full items-center gap-5">
            <li className="hidden h-full sm:flex">
              <NavLink href="/how-it-works">How it works</NavLink>
            </li>
            <li className="hidden h-full sm:flex">
              <NavLink href="/privacy">Privacy</NavLink>
            </li>
            <li>
              <Button
                variant="outline"
                size="sm"
                nativeButton={false}
                render={<DocumentLink href="/sign-in" />}
              >
                Sign in
              </Button>
            </li>
          </ul>
        </nav>
      </div>
    </header>
  );
}
