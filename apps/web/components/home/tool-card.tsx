"use client";

import { youtubeVideoId } from "@sourcelens/shared";
import { cn } from "cn";
import {
  ArrowRightIcon,
  CircleAlertIcon,
  FileTextIcon,
  GlobeIcon,
  LayersIcon,
  ListChecksIcon,
  LoaderCircleIcon,
  type LucideIcon,
  MessageCircleIcon,
  MonitorPlayIcon,
  PenLineIcon,
  PresentationIcon,
  TelescopeIcon,
  TypeIcon,
  UploadIcon,
} from "lucide-react";
import {
  type KeyboardEvent,
  type ReactNode,
  type Ref,
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { type FileRejection, useDropzone } from "react-dropzone";

import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

/** The home's tools (DESIGN.md section 7). `?tool=` on "/" uses these values. */
export type HomeTool = "chat" | "summary" | "flashcards" | "slides" | "writer" | "research";

export const TOOL_TABS: ReadonlyArray<{ value: HomeTool; label: string; icon: LucideIcon }> = [
  { value: "chat", label: "Chat", icon: MessageCircleIcon },
  { value: "summary", label: "Summary", icon: ListChecksIcon },
  { value: "flashcards", label: "Flashcards", icon: LayersIcon },
  { value: "slides", label: "Slides", icon: PresentationIcon },
  { value: "writer", label: "AI Writer", icon: PenLineIcon },
  { value: "research", label: "Research", icon: TelescopeIcon },
];

export function isHomeTool(value: unknown): value is HomeTool {
  return TOOL_TABS.some((tab) => tab.value === value);
}

/** Tools whose box takes an instruction (they search the library) instead of a link or text. */
export function takesInstruction(tool: HomeTool): boolean {
  return tool === "writer" || tool === "research";
}

/** What the paste box holds: a YouTube video, a web page (any other http(s) link), or text. */
export type PasteKind = "youtube" | "web" | "text";

export function detectPaste(raw: string): PasteKind | null {
  const value = raw.trim();
  if (!value) return null;
  if (youtubeVideoId(value)) return "youtube";
  if (!/\s/.test(value)) {
    try {
      const url = new URL(value);
      if (url.protocol === "https:" || url.protocol === "http:") return "web";
    } catch {
      // Not a link: text.
    }
  }
  return "text";
}

const PASTE_CHIPS: Record<PasteKind, { label: string; icon: LucideIcon }> = {
  youtube: { label: "YouTube video", icon: MonitorPlayIcon },
  web: { label: "Web page", icon: GlobeIcon },
  text: { label: "Text", icon: TypeIcon },
};

/** The file types the home accepts. PDFs upload as they are; the rest are converted in the browser. */
export const HOME_FILE_ACCEPT: Record<string, string[]> = {
  "application/pdf": [".pdf"],
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": [".docx"],
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": [".pptx"],
  "text/plain": [".txt"],
  "text/markdown": [".md", ".markdown"],
  "text/csv": [".csv"],
  "text/html": [".html", ".htm"],
};

export const HOME_FILE_TYPES_LABEL = "PDF, Word, PowerPoint, text, Markdown, CSV or HTML";

/** Imperative focus, for "?new=1" (the dropzone) and "?source=" (the paste box). */
export interface ToolCardHandle {
  focusDropzone: () => void;
  focusPaste: () => void;
}

export interface ToolCardProps {
  tool: HomeTool;
  onToolChange: (tool: HomeTool) => void;
  /**
   * A drop or a pick: the accepted files, in order, and how many more were turned away for their
   * type. Called for every drop, also when no file was accepted.
   */
  onFiles: (files: File[], refused: number) => void;
  /** The paste box was submitted (Enter or Start) in chat, summary, flashcards or slides. */
  onPaste: (value: string) => void;
  /** The instruction box was submitted in writer or research. */
  onInstruction: (text: string) => void;
  /** Work is in progress: inputs stay readable, submit buttons are off but keep focus. */
  busy?: boolean;
  /** While busy: the control of this card that started the work. Its button shows the spinner. */
  pending?: "files" | "paste" | null;
  /** Under the card, announced politely: what is happening now. */
  status?: ReactNode;
  /** Under the card, announced at once. Say what happened and what to do. */
  error?: ReactNode;
  /** Under the card beside the status, announced at once: files of this drop that were refused. */
  notice?: ReactNode;
  /** Everything is off (for example, while the session loads). */
  disabled?: boolean;
  /** A hint for the paste box from "?source=": its placeholder names the source. */
  sourceHint?: PasteKind | null;
  /** A slot under the two boxes (the Turnstile widget). */
  children?: ReactNode;
  ref?: Ref<ToolCardHandle>;
}

const TOOL_LINES: Record<HomeTool, ReactNode> = {
  chat: (
    <>
      Chat with any <InlineIcon icon={FileTextIcon} /> file, <InlineIcon icon={MonitorPlayIcon} />{" "}
      video or <InlineIcon icon={GlobeIcon} /> website
    </>
  ),
  summary: (
    <>
      Summarize any <InlineIcon icon={FileTextIcon} /> file, <InlineIcon icon={MonitorPlayIcon} />{" "}
      video or <InlineIcon icon={GlobeIcon} /> website
    </>
  ),
  flashcards: "Turn any file into flashcards",
  slides: "Turn any file into slides",
  writer: "Write from your own sources",
  research: "Research across your documents",
};

const PASTE_PLACEHOLDER: Record<PasteKind, string> = {
  youtube: "Paste a YouTube link to start…",
  web: "Paste a web page address to start…",
  text: "Paste text to start…",
};

/** A line under the card. The brand glow shows through there, so each line has its own surface. */
const LINE_CLASS =
  "inline-flex max-w-full items-start gap-2 rounded-lg border border-border bg-card px-3 py-1.5 text-left";

const SPINNER_CLASS = "animate-spin motion-reduce:animate-none";

function noSubscription() {
  return () => {};
}

function hasAppleKeys(): boolean {
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  return /mac|iphone|ipad|ipod/i.test(nav.userAgentData?.platform ?? nav.platform ?? "");
}

/** True where paste is Command + V. False on the server, so the first paint says "Ctrl". */
function useAppleKeys(): boolean {
  return useSyncExternalStore(noSubscription, hasAppleKeys, () => false);
}

function InlineIcon({ icon: Icon }: { icon: LucideIcon }) {
  return (
    <Icon
      aria-hidden="true"
      className="mx-0.5 inline size-[0.95em] -translate-y-px align-middle text-link"
    />
  );
}

/**
 * The home tool card (DESIGN.md section 7): pill tabs for the six tools, a line that names what
 * the tool does, then a dropzone beside a paste box (stacked on mobile). Presentational: the home
 * wires the handlers (components/import/home-tool-card.tsx). The brand glow sits behind the card,
 * never under its text: the lines under the card (progress, an error, refused files) each sit on
 * a solid surface of their own.
 */
export function ToolCard({
  tool,
  onToolChange,
  onFiles,
  onPaste,
  onInstruction,
  busy = false,
  pending = null,
  status,
  error,
  notice,
  disabled = false,
  sourceHint = null,
  children,
  ref,
}: ToolCardProps) {
  const ids = useId();
  const pasteRef = useRef<HTMLTextAreaElement>(null);
  const uploadRef = useRef<HTMLButtonElement>(null);
  const [value, setValue] = useState("");
  const appleKeys = useAppleKeys();
  const instruction = takesInstruction(tool);
  const kind = instruction ? null : detectPaste(value);

  // Text typed before the page became interactive is in the box but not in state: read it once,
  // so Start and the hint match what the person sees.
  useEffect(() => {
    const typed = pasteRef.current?.value;
    if (typed) setValue(typed);
  }, []);

  const onDrop = useCallback(
    (accepted: File[], rejections: FileRejection[]) => {
      if (accepted.length > 0 || rejections.length > 0) onFiles(accepted, rejections.length);
    },
    [onFiles],
  );

  const { getRootProps, getInputProps, open, isDragActive } = useDropzone({
    onDrop,
    accept: HOME_FILE_ACCEPT,
    multiple: true,
    noClick: true,
    noKeyboard: true,
    disabled: disabled || busy,
  });

  useImperativeHandle(
    ref,
    () => ({
      focusDropzone: () => uploadRef.current?.focus(),
      focusPaste: () => pasteRef.current?.focus(),
    }),
    [],
  );

  const submit = () => {
    const text = value.trim();
    if (!text || busy || disabled) return;
    if (instruction) onInstruction(text);
    else onPaste(text);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submit();
    }
  };

  const chip = kind ? PASTE_CHIPS[kind] : null;
  const label = instruction
    ? tool === "writer"
      ? "What should I write?"
      : "What should I research?"
    : "Paste a link or text";
  const placeholder = instruction
    ? tool === "writer"
      ? "Describe what to write…"
      : "Describe what to research…"
    : sourceHint
      ? PASTE_PLACEHOLDER[sourceHint]
      : "Paste a link or text to start…";

  return (
    <div className="relative isolate">
      {/* The page's one gradient: a static glow behind the card (BRAND.md). */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-6 top-24 bottom-0 -z-10 rounded-[3rem] brand-glow"
      />
      <Tabs
        value={tool}
        onValueChange={(next) => {
          if (isHomeTool(next)) onToolChange(next);
        }}
        className="gap-0 rounded-2xl border border-border bg-card p-4 shadow-raised sm:p-6"
      >
        {/* Wraps instead of scrolling: on a phone the six tools sit on two rows, all visible. */}
        <TabsList
          variant="pills"
          aria-label="Tools"
          className="mx-auto max-w-full flex-wrap justify-center self-center p-1"
        >
          {TOOL_TABS.map((tab) => (
            <TabsTrigger key={tab.value} value={tab.value}>
              <tab.icon aria-hidden="true" />
              {tab.label}
            </TabsTrigger>
          ))}
        </TabsList>

        {/* Not a tab stop of its own: its first control (Upload) follows the tabs. */}
        <TabsContent value={tool} tabIndex={-1} className="mt-6 flex flex-col gap-5">
          <p className="text-center font-heading text-xl leading-tight font-semibold tracking-[-0.02em] text-foreground sm:text-2xl">
            {TOOL_LINES[tool]}
          </p>

          <div className="grid gap-4 md:grid-cols-2">
            {/* Dropzone. The Upload button is the keyboard path; dropping works anywhere in it. */}
            <div
              {...getRootProps({
                className: cn(
                  "flex min-h-44 flex-col items-center justify-center gap-3 rounded-2xl border-[1.5px] border-dashed border-primary-border p-6 text-center dropzone-fill transition-colors duration-150",
                  isDragActive && "border-solid border-ring bg-primary-soft",
                  (disabled || busy) && "opacity-60",
                ),
              })}
            >
              <input {...getInputProps({ "aria-label": "Choose files to upload" })} />
              <p className="flex flex-wrap items-center justify-center gap-2 type-ui text-foreground-soft">
                {isDragActive ? (
                  "Drop to add"
                ) : (
                  <>
                    Drop a file or
                    {/* Off while busy, but still focusable: a keyboard press keeps its place. */}
                    <Button
                      ref={uploadRef}
                      variant="outline"
                      onClick={open}
                      disabled={disabled || busy}
                      focusableWhenDisabled
                      aria-busy={pending === "files" || undefined}
                    >
                      Upload
                      {pending === "files" ? (
                        <LoaderCircleIcon
                          aria-hidden="true"
                          data-icon="inline-end"
                          className={SPINNER_CLASS}
                        />
                      ) : (
                        <UploadIcon aria-hidden="true" data-icon="inline-end" />
                      )}
                    </Button>
                  </>
                )}
              </p>
              <p className="type-ui-sm text-muted-foreground">{HOME_FILE_TYPES_LABEL}</p>
            </div>

            {/* Paste box, or the instruction box for writer and research. The box draws the focus
                ring for its text field only; the button inside it has a ring of its own. */}
            <div className="flex min-h-44 flex-col gap-3 rounded-2xl border border-input bg-input-background p-4 transition-colors duration-150 has-[textarea:focus-visible]:border-ring has-[textarea:focus-visible]:outline-2 has-[textarea:focus-visible]:outline-offset-2 has-[textarea:focus-visible]:outline-ring">
              <label htmlFor={`${ids}-paste`} className="sr-only">
                {label}
              </label>
              <textarea
                id={`${ids}-paste`}
                ref={pasteRef}
                name={instruction ? "instruction" : "source"}
                autoComplete="off"
                value={value}
                onChange={(event) => setValue(event.target.value)}
                onKeyDown={onKeyDown}
                placeholder={placeholder}
                disabled={disabled}
                rows={3}
                aria-describedby={`${ids}-paste-hint`}
                className="min-h-16 w-full flex-1 resize-none bg-transparent text-base text-foreground outline-none placeholder:text-muted-foreground focus-visible:outline-none pointer-fine:text-sm"
              />
              <div className="flex flex-wrap items-center gap-2">
                <p
                  id={`${ids}-paste-hint`}
                  className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 type-ui-sm text-muted-foreground"
                >
                  {instruction ? (
                    "Uses the documents in your library."
                  ) : chip ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-border-strong px-2 py-0.5 text-foreground-soft">
                      <chip.icon aria-hidden="true" className="size-3.5" />
                      {chip.label}
                    </span>
                  ) : (
                    // A keyboard shortcut: not shown where the main pointer is a finger.
                    <span className="flex flex-wrap items-center gap-1.5 pointer-coarse:hidden">
                      {appleKeys ? (
                        <Kbd>
                          <span aria-hidden="true">⌘</span>
                          <span className="sr-only">Command</span>
                        </Kbd>
                      ) : (
                        <Kbd>Ctrl</Kbd>
                      )}
                      <span aria-hidden="true">+</span>
                      <Kbd>V</Kbd>
                      <span>to paste text or links</span>
                    </span>
                  )}
                </p>
                <Button
                  size="sm"
                  onClick={submit}
                  disabled={disabled || busy || !value.trim()}
                  focusableWhenDisabled
                  aria-busy={pending === "paste" || undefined}
                >
                  {instruction ? (tool === "writer" ? "Write" : "Research") : "Start"}
                  {pending === "paste" ? (
                    <LoaderCircleIcon
                      aria-hidden="true"
                      data-icon="inline-end"
                      className={SPINNER_CLASS}
                    />
                  ) : (
                    <ArrowRightIcon aria-hidden="true" data-icon="inline-end" />
                  )}
                </Button>
              </div>
            </div>
          </div>

          {children}
        </TabsContent>
      </Tabs>

      {/* What is happening (polite) and what went wrong (at once). The status region is always
          in the page, so its changes are announced. A file name can be one long word: it wraps. */}
      <div className="mt-4 flex min-h-8 flex-col items-center type-ui-sm wrap-anywhere">
        <div role="status" aria-live="polite" className="flex max-w-full justify-center">
          {status ? (
            <p className={cn(LINE_CLASS, "text-foreground-soft")}>
              {busy ? (
                <LoaderCircleIcon
                  aria-hidden="true"
                  className={cn("mt-px size-4 shrink-0 text-link", SPINNER_CLASS)}
                />
              ) : null}
              <span className="min-w-0">{status}</span>
            </p>
          ) : null}
        </div>
        {error || notice ? (
          <div className={cn("flex max-w-full flex-col items-center gap-2", status && "mt-2")}>
            {error ? (
              <p role="alert" className={cn(LINE_CLASS, "text-foreground")}>
                {error}
              </p>
            ) : null}
            {notice ? (
              <p role="alert" className={cn(LINE_CLASS, "text-foreground")}>
                <CircleAlertIcon
                  aria-hidden="true"
                  className="mt-px size-4 shrink-0 text-status-error"
                />
                <span className="min-w-0">{notice}</span>
              </p>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
