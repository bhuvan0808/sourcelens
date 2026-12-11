"use client";

import { QUESTION_MAX_CHARS } from "@sourcelens/shared";
import { cn } from "cn";
import { ArrowUpIcon, SquareIcon } from "lucide-react";
import {
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { StatusLine, type StatusTone } from "@/components/common/status-line";
import { useAnnouncer } from "@/components/conversation/hooks";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { formatCount, pluralize } from "@/lib/format";

/** The counter appears once a question reaches 90 % of the limit. */
const COUNTER_FROM = Math.floor(QUESTION_MAX_CHARS * 0.9);

/** Why asking is not possible right now, shown under the writing line. */
export interface ComposerBlock {
  tone: StatusTone;
  text: string;
}

/** Which stretch of the limit the draft is in; the counter speaks only when this changes. */
function counterBucket(length: number): number {
  if (length >= QUESTION_MAX_CHARS) return 3;
  if (length >= QUESTION_MAX_CHARS - 100) return 2;
  if (length >= COUNTER_FROM) return 1;
  return 0;
}

/**
 * The composer at the foot of the Chat tab: a rounded box on the raised surface with a textarea
 * that grows with the question and the Ask button inside it, then a row with the scope switch
 * and the keyboard hint. Enter asks, Shift+Enter starts a new line, Ctrl or Cmd+Enter also asks.
 * While an answer is being written the button becomes Stop, in place, so focus stays on it. Stop
 * only stops: its click is cancelled, because the same button is a submit button again by the
 * time the browser acts on the click. The textarea stays editable when asking is blocked, so a
 * question can be drafted while the reason is shown. The box shows the ring and halo of a text
 * field while the textarea has focus.
 */
export function Composer({
  value,
  onValueChange,
  onAsk,
  onStop,
  running,
  block,
  placeholder,
  scopeText,
  scopeControl,
  textareaRef,
}: {
  value: string;
  onValueChange: (value: string) => void;
  /** Called with the trimmed question. */
  onAsk: (question: string) => void;
  onStop: () => void;
  /** A question is being answered: the button stops it. */
  running: boolean;
  /** Why asking is not possible, or null. */
  block: ComposerBlock | null;
  placeholder: string;
  /** "this document", "3 documents", "all your documents". */
  scopeText: string;
  /** The scope switch, shown under the box instead of the plain "Asking: …" words. */
  scopeControl?: ReactNode;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
}) {
  const textareaId = useId();
  const hintId = useId();
  const blockId = useId();
  const emptyId = useId();
  const [announcement, announce] = useAnnouncer();
  /** "Ask" was pressed with nothing typed; cleared by typing. */
  const [emptyTried, setEmptyTried] = useState(false);

  const length = value.length;
  const bucket = counterBucket(length);
  const lastBucket = useRef(bucket);

  useEffect(() => {
    if (bucket === lastBucket.current) return;
    const rising = bucket > lastBucket.current;
    lastBucket.current = bucket;
    if (!rising || bucket === 0) return;
    const left = QUESTION_MAX_CHARS - length;
    announce(left <= 0 ? "Character limit reached." : `${pluralize(left, "character")} left.`);
  }, [bucket, length, announce]);

  const submit = () => {
    if (running || block) {
      if (block) announce(block.text);
      return;
    }
    const question = value.trim();
    if (question.length === 0) {
      setEmptyTried(true);
      announce("Type a question first.");
      textareaRef.current?.focus();
      return;
    }
    setEmptyTried(false);
    onAsk(question);
  };

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    submit();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    // Shift+Enter is a new line; Ctrl or Cmd with Enter always asks.
    if (event.shiftKey && !event.ctrlKey && !event.metaKey) return;
    if (event.altKey) return;
    event.preventDefault();
    submit();
  };

  const describedBy = [emptyTried ? emptyId : null, block ? blockId : null, hintId]
    .filter(Boolean)
    .join(" ");

  return (
    <form
      aria-label="Ask a question"
      onSubmit={onSubmit}
      className="shrink-0 border-t border-border bg-background px-3 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-4"
    >
      <div className="flex items-end gap-2 rounded-2xl border border-input bg-input-background p-1.5 pl-3 transition-[border-color,box-shadow] duration-150 has-[textarea:focus-visible]:border-ring has-[textarea:focus-visible]:ring-3 has-[textarea:focus-visible]:ring-ring/30">
        <label htmlFor={textareaId} className="sr-only">
          Your question
        </label>
        <Textarea
          id={textareaId}
          ref={textareaRef}
          name="question"
          value={value}
          onChange={(event) => {
            setEmptyTried(false);
            onValueChange(event.target.value);
          }}
          onKeyDown={onKeyDown}
          rows={1}
          maxLength={QUESTION_MAX_CHARS}
          enterKeyHint="send"
          autoComplete="off"
          spellCheck
          placeholder={placeholder}
          aria-invalid={emptyTried ? true : undefined}
          aria-describedby={describedBy}
          className="max-h-48 min-h-9 flex-1 rounded-none border-0 bg-transparent px-0 py-1.5 shadow-none focus-visible:ring-0 focus-visible:outline-none"
        />
        <Button
          type={running ? "button" : "submit"}
          variant={running ? "outline" : "default"}
          onClick={
            running
              ? (event) => {
                  // Stopping re-renders this button as "Ask" (type submit) before the browser
                  // finishes the click; without this the same click would also submit the form.
                  event.preventDefault();
                  onStop();
                }
              : undefined
          }
          disabled={!running && block !== null}
          focusableWhenDisabled
          aria-describedby={block ? blockId : undefined}
          className="min-w-18 rounded-xl"
        >
          {running ? <SquareIcon aria-hidden="true" /> : <ArrowUpIcon aria-hidden="true" />}
          {running ? "Stop" : "Ask"}
        </Button>
      </div>

      {emptyTried ? (
        <div id={emptyId} className="mt-2">
          <StatusLine tone="danger">Type a question first.</StatusLine>
        </div>
      ) : null}

      {block ? (
        <div id={blockId} className="mt-2">
          <StatusLine tone={block.tone}>{block.text}</StatusLine>
        </div>
      ) : null}

      <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        {scopeControl ? <div className="min-w-0">{scopeControl}</div> : null}
        <p id={hintId} className="min-w-0 type-meta text-muted-foreground">
          <span aria-hidden="true" className="pointer-coarse:hidden">
            Enter to ask · Shift+Enter for a new line
            {scopeControl ? "" : " · "}
          </span>
          <span className="sr-only">
            Enter asks the question. Shift and Enter start a new line.{" "}
          </span>
          <span className={scopeControl ? "sr-only" : undefined}>Asking: {scopeText}</span>
        </p>
        {length >= COUNTER_FROM ? (
          <p
            className={cn(
              "shrink-0 type-meta",
              length >= QUESTION_MAX_CHARS ? "text-caution" : "text-muted-foreground",
            )}
          >
            <span aria-hidden="true">
              {length >= QUESTION_MAX_CHARS ? "Limit reached · " : ""}
              {formatCount(length)} / {formatCount(QUESTION_MAX_CHARS)}
            </span>
            <span className="sr-only">
              {`${formatCount(length)} of ${formatCount(QUESTION_MAX_CHARS)} characters used`}
            </span>
          </p>
        ) : null}
      </div>

      <p role="status" className="sr-only">
        {announcement}
      </p>
    </form>
  );
}
