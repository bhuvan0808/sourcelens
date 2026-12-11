"use client";

import {
  CONSENT_TEXT,
  CONSENT_VERSION_GROQ_30D,
  CONSENT_VERSION_GROQ_ZDR,
  GEMINI_CONSENT_TEXT,
  GEMINI_CONSENT_VERSION,
  type Settings,
  type UpdateSettingsRequest,
} from "@sourcelens/shared";
import { cn } from "cn";
import { LoaderCircleIcon } from "lucide-react";
import { type ReactNode, useId, useRef, useState } from "react";

import { ErrorState } from "@/components/common/error-state";
import { LoadingRows } from "@/components/common/loading-rows";
import { StatusLine } from "@/components/common/status-line";
import { InlineError } from "@/components/library/inline-error";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";

/**
 * The free providers the base consent names, in the words packages/shared exports for the consent
 * version the server renders now (DECISIONS.md 3.7). Null for a version this page has no text
 * for: consent is then never sent, because the person would not have read that version.
 */
export function consentProviderLines(version: string): string[] | null {
  if (version === CONSENT_VERSION_GROQ_30D)
    return [CONSENT_TEXT.groq30d, CONSENT_TEXT.openrouterFree];
  if (version === CONSENT_VERSION_GROQ_ZDR)
    return [CONSENT_TEXT.groqZdr, CONSENT_TEXT.openrouterFree];
  return null;
}

/** One provider per ruled line: its name ("Groq (free tier).") in ink, then its terms. */
export function ProviderTerms({
  lines,
  className,
}: {
  lines: readonly string[];
  className?: string;
}) {
  return (
    <ul className={cn("flex flex-col border-t border-border", className)}>
      {lines.map((line) => {
        const cut = line.indexOf(". ");
        const name = cut > 0 ? line.slice(0, cut + 1) : line;
        const terms = cut > 0 ? line.slice(cut + 2) : "";
        return (
          <li key={line} className="border-b border-border py-2.5 type-ui text-muted-foreground">
            <span className="font-medium text-foreground">{name}</span> {terms}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * The free-provider consent notice of DECISIONS.md 3.7, shared by the account page and the
 * consent prompt that POST /ask can trigger. It renders the text packages/shared exports for the
 * version the server renders now, and the Gemini part only where Gemini is offered. "Allow these
 * providers" stays off until the person confirms they are 18 or older; it then hands the caller
 * the PATCH /settings body with that version (the API refuses any other). Focus starts on
 * "Not now", so Enter never consents by accident.
 */
export function FreeProviderConsentDialog({
  open,
  onOpenChange,
  settings,
  settingsError,
  onRetrySettings,
  lead,
  initialGemini = false,
  onAllow,
  saving,
  error,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The caller's settings: the consent version to render and whether Gemini is offered. */
  settings: Settings | undefined;
  settingsError?: unknown;
  onRetrySettings?: () => void;
  /** Why the notice is shown now, such as the paused message that stopped a question. */
  lead?: ReactNode;
  /** Tick "Allow Google Gemini" when the notice opens (the account page's Gemini switch). */
  initialGemini?: boolean;
  onAllow: (body: UpdateSettingsRequest) => void;
  saving: boolean;
  /** Why saving failed, if it did. */
  error: unknown;
}) {
  const ageId = useId();
  const geminiId = useId();
  const hintId = useId();
  const notNowRef = useRef<HTMLButtonElement>(null);
  const [ageConfirmed, setAgeConfirmed] = useState(false);
  const [gemini, setGemini] = useState(initialGemini);

  // Every opening starts unticked: consent is given each time, never carried over by the form.
  const [shownOpen, setShownOpen] = useState(open);
  if (open !== shownOpen) {
    setShownOpen(open);
    if (open) {
      setAgeConfirmed(false);
      setGemini(initialGemini);
    }
  }

  const lines = settings ? consentProviderLines(settings.currentConsentVersion) : null;
  const geminiOffered = settings?.geminiAvailable === true;
  const canAllow = settings !== undefined && lines !== null && ageConfirmed && !saving;
  /** The notice is readable and the only thing missing is the age box. */
  const needsAge = lines !== null && !ageConfirmed;

  const allow = () => {
    if (!settings || !lines || !ageConfirmed) return;
    const body: UpdateSettingsRequest = {
      allowFreeFallback: true,
      ageConfirmed: true,
      consentVersion: settings.currentConsentVersion,
    };
    if (geminiOffered) {
      body.allowGeminiFree = gemini;
      if (gemini) body.geminiConsentVersion = GEMINI_CONSENT_VERSION;
    }
    onAllow(body);
  };

  let notice: ReactNode;
  if (!settings) {
    notice = settingsError ? (
      <ErrorState error={settingsError} onRetry={onRetrySettings} />
    ) : (
      <LoadingRows rows={3} label="Loading the notice…" />
    );
  } else if (!lines) {
    notice = (
      <div role="alert">
        <StatusLine tone="danger">
          This page has an older copy of the notice. Reload the page to read the current one.
        </StatusLine>
      </div>
    );
  } else {
    notice = (
      <>
        <ProviderTerms lines={lines} />
        <div className="flex items-center gap-3">
          <Checkbox
            id={ageId}
            checked={ageConfirmed}
            onCheckedChange={(checked) => setAgeConfirmed(checked)}
            disabled={saving}
          />
          <Label htmlFor={ageId}>{CONSENT_TEXT.age}</Label>
        </div>

        {geminiOffered ? (
          <div className="flex flex-col gap-3 border-t border-border pt-4">
            <h3 className="type-ui font-medium text-foreground">{GEMINI_CONSENT_TEXT.title}</h3>
            <p className="type-ui text-muted-foreground">{GEMINI_CONSENT_TEXT.body}</p>
            <div className="flex items-center gap-3">
              <Checkbox
                id={geminiId}
                checked={gemini}
                onCheckedChange={(checked) => setGemini(checked)}
                disabled={saving}
              />
              <Label htmlFor={geminiId}>{GEMINI_CONSENT_TEXT.toggle}</Label>
            </div>
          </div>
        ) : (
          <p className="type-ui-sm text-muted-foreground">{GEMINI_CONSENT_TEXT.notOffered}</p>
        )}

        <p className="type-ui-sm text-muted-foreground">{CONSENT_TEXT.footer}</p>
      </>
    );
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!saving) onOpenChange(next);
      }}
    >
      {/* The notice is taller than a phone screen. Only the notice scrolls: the title, a saving
          error and the buttons (where focus starts) stay in view. */}
      <DialogContent initialFocus={notNowRef} className="flex flex-col overflow-hidden sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{CONSENT_TEXT.title}</DialogTitle>
          {lead ? (
            <DialogDescription>{lead}</DialogDescription>
          ) : (
            <DialogDescription>{CONSENT_TEXT.intro}</DialogDescription>
          )}
        </DialogHeader>

        {/* As wide as the dialog, so the scrollbar sits at its edge and focus rings are not cut. */}
        <div
          data-slot="consent-notice"
          className="-mx-6 flex min-h-0 flex-col gap-6 overflow-y-auto overscroll-contain px-6 py-1 scrollbar-thin"
        >
          {lead ? <p className="type-ui text-foreground">{CONSENT_TEXT.intro}</p> : null}

          {notice}
        </div>

        <InlineError error={error} />

        <DialogFooter className="-mx-6 -mb-6 border-t border-border px-6 pt-4 pb-6">
          <Button
            ref={notNowRef}
            variant="outline"
            disabled={saving}
            onClick={() => onOpenChange(false)}
          >
            {CONSENT_TEXT.notNow}
          </Button>
          <Button
            disabled={!canAllow}
            focusableWhenDisabled
            aria-busy={saving || undefined}
            aria-describedby={needsAge ? hintId : undefined}
            onClick={allow}
          >
            {saving && (
              <LoaderCircleIcon
                aria-hidden="true"
                data-icon="inline-start"
                className="animate-spin motion-reduce:animate-none"
              />
            )}
            {CONSENT_TEXT.allow}
          </Button>
          {/* Why "Allow" is off, in sight: above the buttons on a phone, beside them on wider
              screens. It keeps its place when it no longer applies, so nothing moves on ticking. */}
          <p
            id={hintId}
            className={cn(
              "type-ui-sm text-muted-foreground sm:order-first sm:mr-auto sm:self-center",
              !needsAge && "invisible",
            )}
          >
            Confirm your age first.
          </p>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
