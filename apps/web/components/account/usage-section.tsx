"use client";

import NumberFlow from "@number-flow/react";
import { PLAN_LIMITS, type Usage } from "@sourcelens/shared";
import { GaugeIcon, PauseIcon } from "lucide-react";
import type { ReactNode } from "react";
import { SettingsCard } from "@/components/account/settings-card";
import { ErrorState } from "@/components/common/error-state";
import { LoadingRows } from "@/components/common/loading-rows";
import { MonoMeta } from "@/components/common/mono-meta";
import { StatusLine } from "@/components/common/status-line";
import { formatBytes, formatCount, formatDate, pluralize } from "@/lib/format";

/**
 * The house curve at the "small change" duration (DESIGN.md 7.1). NumberFlow does not animate
 * at all when the person asks for reduced motion (its `respectMotionPreference` default).
 */
const FLOW_TIMING = { duration: 180, easing: "cubic-bezier(0.22, 1, 0.36, 1)" };

/** A count that rolls to its new value. Its row hides it from screen readers and says the value. */
function Count({ value }: { value: number }) {
  return (
    <NumberFlow
      value={value}
      locales="en-GB"
      transformTiming={FLOW_TIMING}
      spinTiming={FLOW_TIMING}
      opacityTiming={FLOW_TIMING}
    />
  );
}

function LedgerRow({
  label,
  value,
  spoken,
  children,
}: {
  label: string;
  /** What is shown; hidden from screen readers, which hear `spoken`. */
  value: ReactNode;
  spoken: string;
  children?: ReactNode;
}) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-6 gap-y-1.5 border-b border-border py-4">
      <dt className="type-ui font-medium text-foreground">{label}</dt>
      <dd className="text-right type-meta text-foreground">
        <span className="sr-only">{spoken}</span>
        <span aria-hidden="true">{value}</span>
      </dd>
      {children && <dd className="col-span-2 flex flex-col gap-1.5">{children}</dd>}
    </div>
  );
}

function Hint({ children }: { children: ReactNode }) {
  return <p className="max-w-measure type-ui-sm text-muted-foreground">{children}</p>;
}

function UsageLedger({ usage }: { usage: Usage }) {
  const questionsLeft = Math.max(0, usage.questionsLimit - usage.questionsUsed);
  const questionsOut = usage.questionsUsed >= usage.questionsLimit;
  const documentsFull = usage.documents >= usage.documentsLimit;

  return (
    <dl className="flex flex-col border-t border-border">
      <LedgerRow
        label="Questions today"
        spoken={`${formatCount(usage.questionsUsed)} of ${formatCount(usage.questionsLimit)} used`}
        value={
          <>
            <Count value={usage.questionsUsed} /> of {formatCount(usage.questionsLimit)}
          </>
        }
      >
        {questionsOut ? (
          <StatusLine tone="caution" as="div">
            Daily limit reached. You have asked {pluralize(usage.questionsLimit, "question")} today.
            Asking resumes at 00:00 UTC; reading and deleting still work.
          </StatusLine>
        ) : (
          <Hint>{formatCount(questionsLeft)} left today. The count resets at 00:00 UTC.</Hint>
        )}
      </LedgerRow>

      <LedgerRow
        label="Documents"
        spoken={`${formatCount(usage.documents)} of ${formatCount(usage.documentsLimit)}`}
        value={
          <>
            <Count value={usage.documents} /> of {formatCount(usage.documentsLimit)}
          </>
        }
      >
        {documentsFull && (
          <StatusLine tone="caution" as="div">
            At your limit. Delete a document to add another, or upload a new version of one you
            have.
          </StatusLine>
        )}
        <Hint>Sample documents are not counted.</Hint>
      </LedgerRow>

      <LedgerRow
        label="Storage"
        spoken={`${formatBytes(usage.storageBytes)} of ${formatBytes(usage.storageLimit)} used`}
        value={`${formatBytes(usage.storageBytes)} of ${formatBytes(usage.storageLimit)}`}
      >
        {usage.uploadsPaused ? (
          <StatusLine tone="caution" icon={PauseIcon} as="div">
            Uploads are paused for everyone because shared storage is nearly full. Reading, asking
            and deleting still work.
          </StatusLine>
        ) : (
          <Hint>Every stored version of your own documents counts.</Hint>
        )}
      </LedgerRow>
    </dl>
  );
}

/**
 * Today's use against the plan: questions (rolling with NumberFlow), documents and storage, plus
 * the daily-limit and paused-upload states and, for guests, when the workspace expires.
 */
export function UsageSection({
  usage,
  error,
  isPending,
  onRetry,
  isGuest,
  keepWorkspaceId,
}: {
  usage: Usage | undefined;
  error: unknown;
  isPending: boolean;
  onRetry: () => void;
  isGuest: boolean;
  /** The guest "keep this workspace" heading, linked from the expiry note. */
  keepWorkspaceId?: string;
}) {
  let body: ReactNode;
  if (usage) {
    body = (
      <>
        <MonoMeta
          items={[
            `Today, ${formatDate(usage.date)}`,
            usage.isGuest ? "Guest limits" : "Google account limits",
          ]}
        />
        <UsageLedger usage={usage} />
      </>
    );
  } else if (isPending) {
    body = <LoadingRows rows={3} label="Loading your usage…" />;
  } else {
    body = <ErrorState error={error} onRetry={onRetry} />;
  }

  return (
    <SettingsCard id="usage-title" title="Today" icon={GaugeIcon}>
      {/* The ledger runs the width of the card, so its figures meet the card's right edge; only
          the sentences keep to the reading width. */}
      <div className="flex flex-col gap-4">
        {body}
        {isGuest && (
          <p className="max-w-measure type-ui-sm text-muted-foreground">
            Guest workspaces are deleted {PLAN_LIMITS.guest.workspaceDays} days after they were last
            used.{" "}
            {keepWorkspaceId && (
              <a
                href={`#${keepWorkspaceId}`}
                className="rounded-sm py-1 text-link underline decoration-1 underline-offset-3 hover:decoration-2 pointer-coarse:py-3.5"
              >
                Keep this one
              </a>
            )}
          </p>
        )}
      </div>
    </SettingsCard>
  );
}
