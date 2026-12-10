"use client";

import { youtubeVideoId } from "@sourcelens/shared";
import { cn } from "cn";
import {
  ArrowRightIcon,
  FileTextIcon,
  GlobeIcon,
  LayersIcon,
  ListChecksIcon,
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
  useId,
  useImperativeHandle,
  useRef,
  useState,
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
  /** Accepted files, in the order they were dropped or picked. */
  onFiles: (files: File[]) => void;
  /** The paste box was submitted (Enter or Start) in chat, summary, flashcards or slides. */
  onPaste: (value: string) => void;
  /** The instruction box was submitted in writer or research. */
  onInstruction: (text: string) => void;
  /** Work is in progress: inputs stay readable, submit buttons are disabled. */
  busy?: boolean;
  /** One line under the card, announced politely. */
  status?: ReactNode;
  /** One line under the card, announced at once. Say what happened and what to do. */
  error?: ReactNode;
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
  youtube: "Paste a YouTube link to start",
  web: "Paste a web page address to start",
  text: "Paste text to start",
};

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
 * never under its text.
 */
export function ToolCard({
  tool,
  onToolChange,
  onFiles,
  onPaste,
  onInstruction,
  busy = false,
  status,
  error,
  disabled = false,
  sourceHint = null,
  children,
  ref,
}: ToolCardProps) {
  const ids = useId();
  const pasteRef = useRef<HTMLTextAreaElement>(null);
  const uploadRef = useRef<HTMLButtonElement>(null);
  const [value, setValue] = useState("");
  const [rejected, setRejected] = useState<string | null>(null);
  const instruction = takesInstruction(tool);
  const kind = instruction ? null : detectPaste(value);

  const onDrop = useCallback(
    (accepted: File[], rejections: FileRejection[]) => {
      setRejected(
        rejections.length > 0
          ? `${rejections.length === 1 ? "One file was" : `${rejections.length} files were`} not added. Use ${HOME_FILE_TYPES_LABEL} files.`
          : null,
      );
      if (accepted.length > 0) onFiles(accepted);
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
  const placeholder = instruction
    ? tool === "writer"
      ? "What should I write?"
      : "What should I research?"
    : sourceHint
      ? PASTE_PLACEHOLDER[sourceHint]
      : "Paste a link or text to start";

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
        <TabsList
          variant="pills"
          aria-label="Tools"
          className="-mx-1 max-w-[calc(100%+0.5rem)] flex-nowrap justify-start self-center overflow-x-auto p-1 [scrollbar-width:none] sm:mx-auto sm:max-w-full sm:flex-wrap sm:justify-center"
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
                    <Button
                      ref={uploadRef}
                      variant="outline"
                      onClick={open}
                      disabled={disabled || busy}
                    >
                      Upload
                      <UploadIcon aria-hidden="true" data-icon="inline-end" />
                    </Button>
                  </>
                )}
              </p>
              <p className="type-ui-sm text-muted-foreground">{HOME_FILE_TYPES_LABEL}</p>
            </div>

            {/* Paste box, or the instruction box for writer and research. */}
            <div className="flex min-h-44 flex-col gap-3 rounded-2xl border border-input bg-input-background p-4 transition-colors duration-150 focus-within:border-ring focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring">
              <label htmlFor={`${ids}-paste`} className="sr-only">
                {instruction ? placeholder : "Paste a link or text"}
              </label>
              <textarea
                id={`${ids}-paste`}
                ref={pasteRef}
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
                    <>
                      <Kbd>Ctrl</Kbd>
                      <span aria-hidden="true">+</span>
                      <Kbd>V</Kbd>
                      <span>to paste text or links</span>
                    </>
                  )}
                </p>
                <Button size="sm" onClick={submit} disabled={disabled || busy || !value.trim()}>
                  {instruction ? (tool === "writer" ? "Write" : "Research") : "Start"}
                  <ArrowRightIcon aria-hidden="true" data-icon="inline-end" />
                </Button>
              </div>
            </div>
          </div>

          {children}
        </TabsContent>
      </Tabs>

      <div className="mt-4 min-h-5 text-center type-ui-sm">
        {error ? (
          <p role="alert" className="text-foreground">
            {error}
          </p>
        ) : rejected ? (
          <p role="alert" className="text-foreground">
            {rejected}
          </p>
        ) : (
          <p role="status" aria-live="polite" className="text-muted-foreground">
            {status}
          </p>
        )}
      </div>
    </div>
  );
}
