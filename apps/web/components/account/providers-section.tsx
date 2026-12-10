"use client";

import {
  GEMINI_CONSENT_TEXT,
  type Settings,
  type UpdateSettingsRequest,
  type Usage,
} from "@sourcelens/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";

import { budgetCopy } from "@/components/account/copy";
import { ErrorState } from "@/components/common/error-state";
import { SectionHeading } from "@/components/common/rule";
import { StatusLine } from "@/components/common/status-line";
import {
  consentProviderLines,
  FreeProviderConsentDialog,
  ProviderTerms,
} from "@/components/consent/free-provider-consent";
import { InlineError } from "@/components/library/inline-error";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { getSettings, updateSettings } from "@/lib/api/endpoints";
import { queryKeys } from "@/lib/api/query-keys";
import { formatDateTime } from "@/lib/format";

/** The Gemini free tier as one line of the provider list, in the shared consent words. */
const GEMINI_LINE = `Google Gemini (free tier). Only if you allow it separately. ${GEMINI_CONSENT_TEXT.body}`;

function savedAnnouncement(next: Settings): string {
  if (!next.allowFreeFallback) return "Free providers are turned off.";
  return next.allowGeminiFree
    ? "Free providers, including Google Gemini, are allowed when the paid quota runs out."
    : "Free providers are allowed when the paid quota runs out. Google Gemini is not.";
}

/**
 * How answers are being written today (the budget in plain words, with the reason it is paused)
 * and the free-provider consent of DECISIONS.md 3.7: the base switch, the separate Gemini switch
 * where Google offers its free tier, and the dates consent was given. Turning either on opens the
 * consent notice; turning either off saves straight away.
 */
export function ProvidersSection({ usage, number }: { usage: Usage | undefined; number: string }) {
  const queryClient = useQueryClient();
  const switchId = useId();
  const descriptionId = useId();
  const geminiSwitchId = useId();
  const geminiDescriptionId = useId();
  /** The consent notice is open; `gemini` ticks its Gemini box to begin with. */
  const [consent, setConsent] = useState<{ gemini: boolean } | null>(null);
  const [announcement, setAnnouncement] = useState("");

  const settings = useQuery({
    queryKey: queryKeys.settings,
    queryFn: ({ signal }) => getSettings({ signal }),
  });
  const data = settings.data;

  const save = useMutation({
    mutationFn: (body: UpdateSettingsRequest) => updateSettings(body),
    onSuccess: (next: Settings) => {
      queryClient.setQueryData(queryKeys.settings, next);
      // The budget line and the workspace read `fallbackAllowed` from usage.
      void queryClient.invalidateQueries({ queryKey: queryKeys.usage });
      setConsent(null);
      setAnnouncement(savedAnnouncement(next));
    },
  });

  // While a change is saving, show where it is going.
  const pending = save.isPending ? save.variables : undefined;
  const allowed = data?.allowFreeFallback ?? usage?.budget.fallbackAllowed ?? false;
  const baseOn = pending ? pending.allowFreeFallback : allowed;
  const geminiOn = pending
    ? pending.allowFreeFallback && (pending.allowGeminiFree ?? data?.allowGeminiFree ?? false)
    : (data?.allowGeminiFree ?? false);
  const budget = usage ? budgetCopy(usage.budget.state, allowed, usage.budget.pausedReason) : null;

  let setting: string;
  if (!data) setting = "Loading your setting.";
  else if (baseOn) {
    setting =
      "On. If the paid quota runs out, the free providers below may write and check answers. Each answer names its provider.";
  } else {
    setting =
      "Off. If the paid quota runs out, questions about your own documents pause until it is available again.";
  }

  let geminiSetting: string;
  if (!baseOn) geminiSetting = "Allow the free providers above first.";
  else if (geminiOn) {
    geminiSetting =
      "On. Google may use the text it receives to improve its products, and human reviewers may read it.";
  } else {
    geminiSetting = "Off. Google Gemini's free tier is never used for your questions.";
  }

  const lines = data ? consentProviderLines(data.currentConsentVersion) : null;
  // A stored consent that no longer counts: the notice changed since it was given (3.7).
  const outdated =
    data !== undefined &&
    !data.allowFreeFallback &&
    data.consentVersion !== null &&
    data.consentVersion !== data.currentConsentVersion;

  return (
    <section aria-labelledby="providers-title" className="flex flex-col gap-6">
      <SectionHeading number={number} id="providers-title">
        AI providers
      </SectionHeading>

      <div className="flex max-w-measure flex-col gap-6">
        {budget && (
          <StatusLine tone={budget.tone}>
            <span className="font-medium">{budget.title}.</span> {budget.detail}
          </StatusLine>
        )}

        {data || settings.isPending ? (
          <>
            <div className="flex flex-col gap-5">
              <div className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-1">
                <Switch
                  id={switchId}
                  className="mt-0.5"
                  checked={baseOn}
                  disabled={!data || save.isPending}
                  aria-describedby={descriptionId}
                  onCheckedChange={(next) => {
                    save.reset();
                    if (next) setConsent({ gemini: false });
                    else save.mutate({ allowFreeFallback: false });
                  }}
                />
                <Label htmlFor={switchId}>Use free AI providers when the paid quota runs out</Label>
                <div id={descriptionId} className="col-start-2 flex flex-col gap-1">
                  <p className="type-ui-sm text-muted-foreground">{setting}</p>
                  {data?.allowFreeFallback && data.consentAt ? (
                    <p className="type-meta text-muted-foreground">
                      Allowed {formatDateTime(data.consentAt)}
                    </p>
                  ) : null}
                </div>
              </div>

              {outdated ? (
                <StatusLine tone="caution">
                  The notice changed after you allowed free providers, so they are off until you
                  read it again and allow them.
                </StatusLine>
              ) : null}

              {data?.geminiAvailable ? (
                <div className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-1">
                  <Switch
                    id={geminiSwitchId}
                    className="mt-0.5"
                    checked={geminiOn}
                    disabled={!baseOn || save.isPending}
                    aria-describedby={geminiDescriptionId}
                    onCheckedChange={(next) => {
                      save.reset();
                      if (next) {
                        // Gemini needs the base consent in the same request: the notice again.
                        setConsent({ gemini: true });
                        return;
                      }
                      // Base consent stays as it is. The API keeps it only when its fields come
                      // with the request; `allowFreeFallback` is true only while the stored
                      // consent is for this version, which the person gave with their age.
                      save.mutate({
                        allowFreeFallback: true,
                        ageConfirmed: true,
                        consentVersion: data.currentConsentVersion,
                        allowGeminiFree: false,
                      });
                    }}
                  />
                  <Label htmlFor={geminiSwitchId}>Also allow Google Gemini (free tier)</Label>
                  <div id={geminiDescriptionId} className="col-start-2 flex flex-col gap-1">
                    <p className="type-ui-sm text-muted-foreground">{geminiSetting}</p>
                    {data.allowGeminiFree && data.geminiConsentAt ? (
                      <p className="type-meta text-muted-foreground">
                        Allowed {formatDateTime(data.geminiConsentAt)}
                      </p>
                    ) : null}
                  </div>
                </div>
              ) : null}

              {consent === null && <InlineError error={save.error} />}
            </div>

            <div className="flex flex-col gap-2">
              <h3 className="type-label text-muted-foreground">Free providers</h3>
              {data && !lines ? (
                <StatusLine tone="danger">
                  This page has an older copy of the notice. Reload the page to read the current
                  one.
                </StatusLine>
              ) : (
                <ProviderTerms
                  lines={[...(lines ?? []), ...(data?.geminiAvailable ? [GEMINI_LINE] : [])]}
                />
              )}
              {data && !data.geminiAvailable ? (
                <p className="type-ui-sm text-muted-foreground">{GEMINI_CONSENT_TEXT.notOffered}</p>
              ) : null}
              <p className="type-ui-sm text-muted-foreground">
                Sample documents are public, so when the paid quota is used up, questions about them
                may go to these providers even with this setting off. Do not type personal details
                into those questions.
              </p>
            </div>
          </>
        ) : (
          <ErrorState error={settings.error} onRetry={() => void settings.refetch()} />
        )}

        <p role="status" aria-live="polite" className="sr-only">
          {announcement}
        </p>
      </div>

      <FreeProviderConsentDialog
        open={consent !== null}
        onOpenChange={(open) => {
          if (open) return;
          save.reset();
          setConsent(null);
        }}
        settings={data}
        settingsError={settings.error}
        onRetrySettings={() => void settings.refetch()}
        initialGemini={consent?.gemini ?? false}
        onAllow={(body) => save.mutate(body)}
        saving={save.isPending}
        error={consent !== null ? save.error : null}
      />
    </section>
  );
}
