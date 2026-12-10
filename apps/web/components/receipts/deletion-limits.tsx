import { cn } from "cn";
import Link from "next/link";

import { Button } from "@/components/ui/button";

const LIMITS = [
  {
    lead: "Copies you made.",
    text: "Anything you downloaded or copied out of SourceLens.",
  },
  {
    lead: "Text already sent to AI providers.",
    text: "To write a brief or an answer, SourceLens sends questions and passages through OpenRouter to providers that do not train on them. Some keep text their safety checks flag: Google keeps it for up to 90 days.",
  },
  {
    lead: "Free providers, if they answered.",
    text: "Groq may keep what it received for up to 30 days to investigate abuse. Google’s free Gemini tier, used only if you allowed it, may keep and use what it received.",
  },
] as const;

/**
 * What a deletion cannot reach (IMPLEMENTATION.md 9.2 and 11.3, DECISIONS.md 2.6), stated on
 * every receipt and after an account deletion. Plain words; the privacy page has the detail.
 */
export function DeletionLimits({
  headingId = "deletion-limits",
  className,
}: {
  headingId?: string;
  className?: string;
}) {
  return (
    <section aria-labelledby={headingId} className={cn("flex flex-col gap-4", className)}>
      <h2 id={headingId} className="type-title text-foreground">
        What deletion cannot reach
      </h2>
      <ul className="flex flex-col">
        {LIMITS.map((item) => (
          <li
            key={item.lead}
            className="border-b border-border py-3 type-ui text-muted-foreground first:pt-0"
          >
            <span className="font-medium text-foreground">{item.lead}</span> {item.text}
          </li>
        ))}
      </ul>
      <p className="max-w-measure type-ui-sm text-muted-foreground">
        Beyond these, no copy is kept. The database plan SourceLens runs on takes no backups, and
        SourceLens logs IDs, counts and timings, never document text.
      </p>
      <div>
        <Button variant="link" size="sm" nativeButton={false} render={<Link href="/privacy" />}>
          Where your data goes
        </Button>
      </div>
    </section>
  );
}
