"use client";

import type { ToolOutput } from "@sourcelens/shared";
import { cn } from "cn";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  GalleryVerticalEndIcon,
  LayoutGridIcon,
  RotateCcwIcon,
  ShuffleIcon,
} from "lucide-react";
import { useReducedMotion } from "motion/react";
import { type KeyboardEvent, useId, useRef, useState } from "react";

import { type CitationProps, CitedSentence } from "@/components/tools/cited-statements";
import { Button } from "@/components/ui/button";

type Flashcards = Extract<ToolOutput, { kind: "flashcards" }>;

/** A new order for the cards (Fisher-Yates), never the same order twice in a row when it can differ. */
function shuffled(order: readonly number[]): number[] {
  const next = [...order];
  for (let i = next.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [next[i], next[j]] = [next[j], next[i]];
  }
  if (next.length > 1 && next.every((value, index) => value === order[index])) {
    [next[0], next[1]] = [next[1], next[0]];
  }
  return next;
}

/**
 * Flashcards (DESIGN.md section 7): one card at a time. The question side is one button: click
 * it, or press Space or Enter, to turn the card over (a 3D flip, or a crossfade for people who
 * ask for less motion); "Show the question" turns it back. Focus follows the side that shows, and
 * the side turned away is inert, so it is neither read nor focusable. The arrow keys move between
 * cards; "Show all" lists every card with its answer; "Shuffle" changes the order. The back shows
 * the verified statements with their citation numerals, which open the cited lines in the reader.
 * Focus is never dropped: Previous and Next stay focusable at the ends, and "Show all" and "One at
 * a time" hand focus to each other when the view changes.
 */
export function FlashcardsView({ output, ...props }: CitationProps & { output: Flashcards }) {
  const total = output.cards.length;
  const [order, setOrder] = useState(() => output.cards.map((_, index) => index));
  const [position, setPosition] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const reduceMotion = useReducedMotion() === true;
  const statusId = useId();
  const hintId = useId();
  const cardRef = useRef<HTMLElement>(null);
  const frontRef = useRef<HTMLButtonElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const showAllRef = useRef<HTMLButtonElement>(null);
  const oneAtATimeRef = useRef<HTMLButtonElement>(null);

  const card = output.cards[order[position] ?? 0];
  const go = (next: number) => {
    const clamped = Math.min(total - 1, Math.max(0, next));
    if (clamped === position) return;
    setPosition(clamped);
    setFlipped(false);
  };

  /** Turns the card and moves focus to the face now showing (the other one is inert). */
  const turn = (toBack: boolean) => {
    setFlipped(toBack);
    window.requestAnimationFrame(() => (toBack ? backRef : frontRef).current?.focus());
  };

  /** Changes the view; focus goes to the button that replaces the one just pressed. */
  const setView = (all: boolean) => {
    setShowAll(all);
    window.requestAnimationFrame(() => (all ? oneAtATimeRef : showAllRef).current?.focus());
  };

  /** The arrow keys move between cards from any of the card's controls. */
  const onArrows = (event: KeyboardEvent<HTMLElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    const onCard = cardRef.current?.contains(event.currentTarget) ?? false;
    go(position + (event.key === "ArrowRight" ? 1 : -1));
    if (onCard) window.requestAnimationFrame(() => frontRef.current?.focus());
  };

  if (showAll) {
    return (
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="type-ui-sm text-muted-foreground">{`${total} cards`}</p>
          <Button ref={oneAtATimeRef} variant="outline" size="sm" onClick={() => setView(false)}>
            <GalleryVerticalEndIcon aria-hidden="true" />
            One at a time
          </Button>
        </div>
        <ol className="grid grid-cols-1 gap-3 @lg/panel:grid-cols-2">
          {order.map((cardIndex, index) => {
            const item = output.cards[cardIndex];
            return (
              <li
                key={cardIndex}
                className="flex flex-col gap-2 rounded-2xl border border-border bg-card p-4"
              >
                <p className="type-meta text-muted-foreground">{`Card ${index + 1}`}</p>
                <p className="type-ui font-semibold text-foreground">{item.front}</p>
                <div className="flex flex-col gap-1.5 type-ui-sm text-foreground-soft">
                  {item.back.map((statement, statementIndex) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: a tool result is fixed once shown and never reordered.
                    <p key={statementIndex}>
                      <CitedSentence statement={statement} {...props} />
                    </p>
                  ))}
                </div>
              </li>
            );
          })}
        </ol>
      </div>
    );
  }

  const face =
    "col-start-1 row-start-1 flex min-h-56 flex-col rounded-2xl border p-5 text-left shadow-card";

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p id={statusId} aria-live="polite" className="type-ui-sm font-medium text-foreground">
          {`${position + 1} of ${total}`}
          <span className="sr-only">{flipped ? ", answer showing" : ", question showing"}</span>
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setOrder((current) => shuffled(current));
              setPosition(0);
              setFlipped(false);
            }}
            disabled={total < 2}
          >
            <ShuffleIcon aria-hidden="true" />
            Shuffle
          </Button>
          <Button ref={showAllRef} variant="ghost" size="sm" onClick={() => setView(true)}>
            <LayoutGridIcon aria-hidden="true" />
            Show all
          </Button>
        </div>
      </div>

      <figure
        ref={cardRef}
        aria-roledescription="flashcard"
        aria-label={`Card ${position + 1} of ${total}`}
        className="m-0 perspective-[1400px]"
      >
        <div
          className={cn(
            "grid",
            !reduceMotion && "transition-transform duration-500 ease-out transform-3d",
            !reduceMotion && flipped && "rotate-y-180",
          )}
        >
          <button
            ref={frontRef}
            type="button"
            inert={flipped}
            onClick={() => turn(true)}
            onKeyDown={onArrows}
            aria-describedby={hintId}
            className={cn(
              face,
              "cursor-pointer items-center justify-center border-border-strong bg-card text-center hover:border-ring focus-ring",
              reduceMotion
                ? cn("transition-opacity duration-200", flipped && "opacity-0")
                : "backface-hidden",
            )}
          >
            <span className="type-meta text-muted-foreground">Question</span>
            <span className="mt-2 font-heading text-xl leading-snug font-semibold text-foreground">
              {card.front}
            </span>
            <span
              id={hintId}
              className="mt-4 flex items-center gap-1.5 type-meta text-muted-foreground"
            >
              <RotateCcwIcon aria-hidden="true" className="size-3.5" />
              Click, or press Space or Enter, to see the answer
            </span>
          </button>
          <div
            inert={!flipped}
            className={cn(
              face,
              "gap-2 border-primary-border bg-popover",
              reduceMotion
                ? cn("transition-opacity duration-200", !flipped && "opacity-0")
                : "rotate-y-180 backface-hidden",
            )}
          >
            <p className="type-meta text-muted-foreground">Answer</p>
            <div className="flex flex-col gap-2 type-reading text-foreground">
              {card.back.map((statement, index) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: a tool result is fixed once shown and never reordered.
                <p key={index}>
                  <CitedSentence statement={statement} {...props} />
                </p>
              ))}
            </div>
            <Button
              ref={backRef}
              variant="ghost"
              size="sm"
              onClick={() => turn(false)}
              onKeyDown={onArrows}
              className="mt-auto self-start"
            >
              <RotateCcwIcon aria-hidden="true" />
              Show the question
            </Button>
          </div>
        </div>
      </figure>

      {/* biome-ignore lint/a11y/noStaticElementInteractions: the row only hears the arrow keys that bubble up from its buttons; a disabled button, though still focusable, does not pass key presses on to its own handler. */}
      <div onKeyDown={onArrows} className="flex items-center justify-between gap-2">
        <Button
          variant="outline"
          size="sm"
          onClick={() => go(position - 1)}
          disabled={position === 0}
          focusableWhenDisabled
        >
          <ChevronLeftIcon aria-hidden="true" />
          Previous
        </Button>
        <p className="hidden type-meta text-muted-foreground @sm/panel:block">
          Arrow keys move between cards
        </p>
        <Button
          variant="outline"
          size="sm"
          onClick={() => go(position + 1)}
          disabled={position >= total - 1}
          focusableWhenDisabled
        >
          Next
          <ChevronRightIcon aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
}
