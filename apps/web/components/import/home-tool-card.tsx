"use client";

import { FlaskConicalIcon, LoaderCircleIcon } from "lucide-react";
import { parseAsStringLiteral, useQueryState } from "nuqs";
import { useEffect, useRef } from "react";

import { FreeProviderConsentDialog } from "@/components/consent/free-provider-consent";
import {
  type HomeTool,
  type PasteKind,
  TOOL_TABS,
  ToolCard,
  type ToolCardHandle,
} from "@/components/home/tool-card";
import { GuestCaptcha, type GuestCaptchaHandle } from "@/components/import/guest-captcha";
import { ImportErrorMessage } from "@/components/import/import-error";
import { Button } from "@/components/ui/button";
import { AuthActionError } from "@/lib/auth/client";
import { useOptionalViewer } from "@/lib/auth/viewer-context";
import { useImportSource } from "@/lib/import/use-import-source";

const TOOL_VALUES = TOOL_TABS.map((tab) => tab.value) as HomeTool[];
const SOURCE_VALUES: PasteKind[] = ["youtube", "web", "text"];

/**
 * The home's tool card, wired (DESIGN.md section 7):
 * - `?tool=` selects the tab (and changing the tab writes it back; "chat" removes it);
 * - `?source=youtube|web|text` puts the paste box in focus with a matching placeholder;
 * - `?new=1` (the top bar's "New", the sidebar's "New chat") focuses the Upload button, then
 *   clears itself so the next click works again.
 * Dropped files, pasted links and text go through `useImportSource`, which signs a signed-out
 * person in as a guest first (the Turnstile check renders in the card, invisible unless
 * Cloudflare needs an interaction) and opens the workspace with the new document and the tool.
 */
export function HomeToolCard() {
  const [tool, setTool] = useQueryState(
    "tool",
    parseAsStringLiteral(TOOL_VALUES).withDefault("chat"),
  );
  const [source] = useQueryState("source", parseAsStringLiteral(SOURCE_VALUES));
  const [fresh, setFresh] = useQueryState("new");
  const cardRef = useRef<ToolCardHandle>(null);
  const captchaRef = useRef<GuestCaptchaHandle>(null);
  const viewer = useOptionalViewer();

  const importer = useImportSource({
    tool,
    getCaptchaToken: async () => {
      const captcha = captchaRef.current;
      if (!captcha) {
        throw new AuthActionError(
          "The security check could not run. Reload the page, or sign in with Google.",
        );
      }
      return captcha.getToken();
    },
  });

  useEffect(() => {
    if (fresh !== "1") return;
    cardRef.current?.focusDropzone();
    void setFresh(null);
  }, [fresh, setFresh]);

  useEffect(() => {
    if (source) cardRef.current?.focusPaste();
  }, [source]);

  // On a small screen the status line sits under the card, below the fold: bring it into view
  // when work starts or fails, so the person sees what is happening.
  const statusEndRef = useRef<HTMLDivElement>(null);
  const { error: errorView, status: statusText, rejected, busyWith } = importer;
  useEffect(() => {
    if (!errorView && !statusText && !rejected) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    statusEndRef.current?.scrollIntoView({
      block: "nearest",
      behavior: reduce ? "auto" : "smooth",
    });
  }, [errorView, statusText, rejected]);

  // The button that was pressed shows the spinner; the others only switch off.
  const samplesPending = busyWith === "samples";

  return (
    <div className="flex flex-col gap-6">
      <ToolCard
        ref={cardRef}
        tool={tool}
        onToolChange={(next) => {
          importer.clearError();
          void setTool(next === "chat" ? null : next);
        }}
        sourceHint={source}
        onFiles={importer.importFiles}
        onPaste={importer.importPaste}
        onInstruction={(text) => {
          if (tool === "writer" || tool === "research") importer.startInstruction(tool, text);
        }}
        busy={importer.busy}
        pending={
          busyWith === "files"
            ? "files"
            : busyWith === "paste" || busyWith === "instruction"
              ? "paste"
              : null
        }
        status={importer.status}
        notice={rejected}
        error={
          importer.error ? (
            <ImportErrorMessage error={importer.error} onRetry={importer.retry} />
          ) : null
        }
      >
        {/* Signed out only: a guest session needs a Turnstile token. */}
        {viewer ? null : <GuestCaptcha ref={captchaRef} />}
      </ToolCard>
      <div ref={statusEndRef} aria-hidden="true" className="-mt-6 h-0" />
      <div className="flex flex-col items-center gap-2 text-center">
        <Button
          variant="outline"
          size="lg"
          onClick={importer.addSamples}
          disabled={importer.busy}
          focusableWhenDisabled
          aria-busy={samplesPending || undefined}
        >
          {samplesPending ? (
            <LoaderCircleIcon
              aria-hidden="true"
              data-icon="inline-start"
              className="animate-spin motion-reduce:animate-none"
            />
          ) : (
            <FlaskConicalIcon aria-hidden="true" data-icon="inline-start" />
          )}
          Try it with sample documents
        </Button>
        <p className="max-w-md type-ui-sm text-muted-foreground">
          Two public documents, a supplier agreement and an annual report, that do not count towards
          your limits.
        </p>
      </div>
      <FreeProviderConsentDialog {...importer.consentDialog} />
    </div>
  );
}
