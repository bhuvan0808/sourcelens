"use client";

import { MessageCircleIcon } from "lucide-react";
import Link from "next/link";
import { useId } from "react";
import { EmptyState } from "@/components/common/empty-state";
import { exampleQuestions, type ScopeKind } from "@/components/conversation/scope";
import { Button } from "@/components/ui/button";

const LABELS: Record<ScopeKind, string> = {
  one: "Ask about this document",
  several: "Ask across these documents",
  all: "Ask across your documents",
};

/**
 * A new conversation (IMPLEMENTATION.md 14.3, "First visit"): what happens to a question, and
 * three question shapes that suit the scope. Choosing one puts it in the question box with its
 * blank selected, ready to be finished; nothing is asked until the person asks. A built-in sample
 * shows three whole questions instead (scope.ts `sampleStarters`), and one click asks one.
 */
export function EmptyConversation({
  kind,
  onPick,
  starters = null,
  onAsk,
}: {
  kind: ScopeKind;
  onPick: (question: string) => void;
  /** Whole questions for a built-in sample, asked with one click; null shows the shapes. */
  starters?: readonly string[] | null;
  onAsk?: (question: string) => void;
}) {
  const examplesId = useId();
  const ready = starters !== null && onAsk !== undefined;
  const questions = ready ? starters : exampleQuestions(kind);
  return (
    <div className="flex flex-col items-start gap-3 py-8">
      <span
        aria-hidden="true"
        className="flex size-10 items-center justify-center rounded-full bg-primary-soft text-link"
      >
        <MessageCircleIcon className="size-5" />
      </span>
      <h3 className="type-title text-foreground">{LABELS[kind]}</h3>
      <p className="max-w-measure type-ui text-foreground-soft">
        Every sentence of an answer is checked against the passage it cites before you see it.
      </p>
      <div className="mt-4 flex w-full max-w-measure flex-col gap-2">
        <p id={examplesId} className="type-ui-sm text-muted-foreground">
          {ready
            ? "Try one of these about the sample. One click asks it."
            : "Start from one of these. It goes into the question box for you to finish."}
        </p>
        <ul aria-labelledby={examplesId} className="flex flex-col gap-2">
          {questions.map((question) => (
            <li key={question}>
              <Button
                variant="outline"
                onClick={() => (ready ? onAsk(question) : onPick(question))}
                className="h-auto min-h-10 w-full justify-start rounded-xl border-border bg-card py-2 text-left whitespace-normal hover:border-border-strong pointer-coarse:h-auto pointer-coarse:min-h-11"
              >
                {question}
              </Button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/**
 * Nothing in scope can answer yet (IMPLEMENTATION.md 14.3, "First visit" before any upload):
 * the same reason the composer shows, and a way to the library when there are no documents.
 */
export function NothingToAsk({ reason, noDocuments }: { reason: string; noDocuments: boolean }) {
  return (
    <EmptyState
      label="Nothing to ask about yet"
      action={
        noDocuments ? (
          <Button variant="outline" nativeButton={false} render={<Link href="/library" />}>
            Go to your library
          </Button>
        ) : undefined
      }
    >
      {reason}
    </EmptyState>
  );
}
