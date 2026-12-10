import { cn } from "cn";
import Link from "next/link";

/** "SourceLens" set in Newsreader. A link home (`/` on marketing pages, `/library` in the app). */
export function Wordmark({ href = "/", className }: { href?: string; className?: string }) {
  return (
    <Link
      href={href}
      className={cn(
        "shrink-0 font-serif text-xl leading-none font-medium tracking-[-0.01em] whitespace-nowrap text-foreground",
        className,
      )}
    >
      SourceLens
    </Link>
  );
}
