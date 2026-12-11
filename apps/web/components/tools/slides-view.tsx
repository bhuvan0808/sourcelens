"use client";

import type { ToolOutput } from "@sourcelens/shared";
import { cn } from "cn";
import { ChevronLeftIcon, ChevronRightIcon, MaximizeIcon, XIcon } from "lucide-react";
import {
  type KeyboardEvent,
  type RefObject,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";

import { type CitationProps, CitedSentence } from "@/components/tools/cited-statements";
import { Button } from "@/components/ui/button";

type Slides = Extract<ToolOutput, { kind: "slides" }>;

/** The stage's base type size: a fortieth of its width, so a slide looks the same at any size. */
function useStageFont(ref: RefObject<HTMLElement | null>): number {
  const [size, setSize] = useState(12);
  useEffect(() => {
    const element = ref.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const width = element.getBoundingClientRect().width;
      if (width > 0) setSize(Math.max(8, Math.round((width / 40) * 10) / 10));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return size;
}

/**
 * Slides (DESIGN.md section 7): a 16:9 stage in the light theme, like a page, with the slide's
 * title and bullets and their citation numerals; a strip of numbered thumbnails; the arrow keys
 * move between slides; "Present" shows the stage full screen (Escape leaves). Where the browser
 * cannot show an element full screen (iPhone Safari), the stage covers the window instead.
 * Type sizes follow the stage's width (`useStageFont`), so the slide looks the same at any size.
 * Previous and Next stay focusable at the ends, leaving the presentation puts focus back on
 * "Present", and the thumbnail strip scrolls sideways to keep the current slide in view.
 */
export function SlidesView({ output, ...props }: CitationProps & { output: Slides }) {
  const total = output.slides.length;
  const [index, setIndex] = useState(0);
  const [presenting, setPresenting] = useState<"fullscreen" | "overlay" | null>(null);
  const presentRef = useRef<HTMLDivElement>(null);
  const exitRef = useRef<HTMLButtonElement>(null);
  const presentButtonRef = useRef<HTMLButtonElement>(null);
  const stripRef = useRef<HTMLOListElement>(null);
  const stageRef = useRef<HTMLElement>(null);
  const stageFont = useStageFont(stageRef);
  const statusId = useId();
  const slide = output.slides[Math.min(index, total - 1)];

  const go = useCallback(
    (next: number) => setIndex(Math.min(total - 1, Math.max(0, next))),
    [total],
  );

  useEffect(() => {
    const onChange = () => {
      if (document.fullscreenElement === null) {
        setPresenting((mode) => (mode === "fullscreen" ? null : mode));
      }
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  // Focus follows the presentation: to Exit when it starts, and back to "Present" when it ends
  // (Exit, Escape, or the browser ending full screen), because the Exit button is then gone.
  // While full screen is still ending the rest of the page cannot take focus, so that waits for
  // the `fullscreenchange` event.
  const wasPresenting = useRef(false);
  useEffect(() => {
    if (presenting) {
      wasPresenting.current = true;
      exitRef.current?.focus();
      return;
    }
    if (!wasPresenting.current) return;
    wasPresenting.current = false;
    const button = presentButtonRef.current;
    if (document.fullscreenElement === null) {
      button?.focus();
      return;
    }
    const onEnd = () => button?.focus();
    document.addEventListener("fullscreenchange", onEnd, { once: true });
    return () => document.removeEventListener("fullscreenchange", onEnd);
  }, [presenting]);

  // Keep the current slide's thumbnail in view. Only the strip scrolls, never the panel.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the current slide changes.
  useEffect(() => {
    const strip = stripRef.current;
    const thumb = strip?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!strip || !thumb) return;
    const box = strip.getBoundingClientRect();
    const item = thumb.getBoundingClientRect();
    if (item.left < box.left) strip.scrollBy({ left: item.left - box.left - 8 });
    else if (item.right > box.right) strip.scrollBy({ left: item.right - box.right + 8 });
  }, [index]);

  const present = async () => {
    const element = presentRef.current;
    if (element && typeof element.requestFullscreen === "function") {
      try {
        await element.requestFullscreen();
        setPresenting("fullscreen");
        return;
      } catch {
        // Refused (an iframe without permission, for example): cover the window instead.
      }
    }
    setPresenting("overlay");
  };

  const leave = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen();
    setPresenting(null);
  }, []);

  /** Arrow keys, Page Up and Down, Home and End move between slides; true when one was used. */
  const navigate = useCallback(
    (key: string): boolean => {
      switch (key) {
        case "ArrowRight":
        case "PageDown":
          setIndex((current) => Math.min(total - 1, current + 1));
          return true;
        case "ArrowLeft":
        case "PageUp":
          setIndex((current) => Math.max(0, current - 1));
          return true;
        case "Home":
          setIndex(0);
          return true;
        case "End":
          setIndex(total - 1);
          return true;
        default:
          return false;
      }
    },
    [total],
  );

  /** On the view's own controls (Present, the thumbnails, previous and next). */
  const onControlKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (navigate(event.key)) event.preventDefault();
  };

  // While presenting, the keys work wherever focus is, and Escape leaves.
  useEffect(() => {
    if (!presenting) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.defaultPrevented) return;
      if (event.key === "Escape") {
        // Full screen usually ends by itself first; leave() is then only bookkeeping.
        event.preventDefault();
        leave();
        return;
      }
      if (event.key === " " || navigate(event.key)) {
        if (event.key === " ") setIndex((current) => Math.min(total - 1, current + 1));
        event.preventDefault();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [presenting, navigate, leave, total]);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p id={statusId} aria-live="polite" className="type-ui-sm font-medium text-foreground">
          {`Slide ${index + 1} of ${total}`}
        </p>
        <Button
          ref={presentButtonRef}
          variant="outline"
          size="sm"
          onClick={() => void present()}
          onKeyDown={onControlKeyDown}
        >
          <MaximizeIcon aria-hidden="true" />
          Present
        </Button>
      </div>

      <div
        ref={presentRef}
        className={cn(
          presenting && "flex items-center justify-center bg-background p-4 sm:p-8",
          presenting === "overlay" && "fixed inset-0 z-50",
        )}
      >
        {presenting ? (
          <Button
            ref={exitRef}
            variant="secondary"
            size="sm"
            className="absolute top-3 right-3 z-10"
            onClick={leave}
          >
            <XIcon aria-hidden="true" />
            Exit
            <span className="sr-only">the presentation (Escape)</span>
          </Button>
        ) : null}
        <figure
          ref={stageRef}
          aria-roledescription="slide"
          aria-label={`${slide.title}, slide ${index + 1} of ${total}`}
          data-theme="light"
          style={{
            fontSize: `${stageFont}px`,
            ...(presenting ? { width: "min(100%, calc((100dvh - 4rem) * 16 / 9))" } : {}),
          }}
          className={cn(
            "m-0 flex aspect-video w-full flex-col overflow-hidden rounded-xl border border-border bg-background text-foreground shadow-card",
            presenting && "max-h-full",
          )}
        >
          <div className="flex min-h-0 flex-1 flex-col gap-[0.9em] px-[2.2em] pt-[1.8em] pb-[0.6em]">
            <h3 className="font-heading text-[1.7em] leading-tight font-semibold tracking-tight text-balance">
              {slide.title}
            </h3>
            <ul className="flex min-h-0 flex-col gap-[0.55em] overflow-y-auto leading-snug">
              {slide.bullets.map((bullet, bulletIndex) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: a tool result is fixed once shown and never reordered.
                <li key={bulletIndex} className="flex gap-[0.6em]">
                  <span
                    aria-hidden="true"
                    className="mt-[0.5em] size-[0.4em] shrink-0 rounded-full bg-primary"
                  />
                  <span className="min-w-0">
                    <CitedSentence statement={bullet} {...props} />
                  </span>
                </li>
              ))}
            </ul>
          </div>
          <p className="flex justify-between gap-[1em] px-[2.2em] pb-[1em] text-[0.6em] text-muted-foreground">
            <span className="truncate">{output.title}</span>
            <span>{`${index + 1} / ${total}`}</span>
          </p>
        </figure>
        {presenting ? (
          <div className="absolute bottom-3 left-1/2 flex -translate-x-1/2 gap-2">
            <Button
              variant="secondary"
              size="icon-sm"
              aria-label="Previous slide"
              onClick={() => go(index - 1)}
              disabled={index === 0}
              focusableWhenDisabled
            >
              <ChevronLeftIcon aria-hidden="true" />
            </Button>
            <Button
              variant="secondary"
              size="icon-sm"
              aria-label="Next slide"
              onClick={() => go(index + 1)}
              disabled={index >= total - 1}
              focusableWhenDisabled
            >
              <ChevronRightIcon aria-hidden="true" />
            </Button>
          </div>
        ) : null}
      </div>

      {/* biome-ignore lint/a11y/noStaticElementInteractions: the row only hears the keys that bubble up from its buttons; a disabled button, though still focusable, does not pass key presses on to its own handler. */}
      <div onKeyDown={onControlKeyDown} className="flex items-center gap-2">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Previous slide"
          onClick={() => go(index - 1)}
          disabled={index === 0}
          focusableWhenDisabled
        >
          <ChevronLeftIcon aria-hidden="true" />
        </Button>
        <ol
          ref={stripRef}
          aria-label="Slides"
          className="flex min-w-0 flex-1 gap-2 overflow-x-auto scroll-smooth py-1 scrollbar-thin"
        >
          {output.slides.map((item, itemIndex) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a tool result is fixed once shown and never reordered.
            <li key={itemIndex} className="shrink-0">
              <button
                type="button"
                aria-current={itemIndex === index ? "true" : undefined}
                aria-label={`Slide ${itemIndex + 1}: ${item.title}`}
                onClick={() => setIndex(itemIndex)}
                className="flex aspect-video w-24 cursor-pointer items-start overflow-hidden rounded-md border border-border bg-card p-1.5 text-left hover:border-border-strong aria-current:border-ring aria-current:bg-primary-soft pointer-coarse:w-28"
              >
                {/* Number and title share the lines, so a two-line title is never cut in half. */}
                <span className="line-clamp-3 text-[0.6875rem] leading-tight text-foreground-soft">
                  <span className="text-muted-foreground tabular-nums">{itemIndex + 1}</span>{" "}
                  {item.title}
                </span>
              </button>
            </li>
          ))}
        </ol>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Next slide"
          onClick={() => go(index + 1)}
          disabled={index >= total - 1}
          focusableWhenDisabled
        >
          <ChevronRightIcon aria-hidden="true" />
        </Button>
      </div>
      <p className="type-meta text-muted-foreground">
        The arrow keys move between slides from these controls and while presenting.
      </p>
    </div>
  );
}
