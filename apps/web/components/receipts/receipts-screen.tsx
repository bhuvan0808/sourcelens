"use client";

import type { Receipt } from "@sourcelens/shared";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import type { ReactNode } from "react";

import { EmptyState } from "@/components/common/empty-state";
import { ErrorState } from "@/components/common/error-state";
import { LoadingRows } from "@/components/common/loading-rows";
import { MonoMeta } from "@/components/common/mono-meta";
import { PageContainer, PageHeader } from "@/components/common/page-header";
import { StatusLine } from "@/components/common/status-line";
import { InlineError, isSessionEnded } from "@/components/library/inline-error";
import { OfflineNotice } from "@/components/library/offline-notice";
import {
  kindLabel,
  RECEIPT_POLL_MS,
  receiptNumber,
  receiptSummary,
} from "@/components/receipts/receipt-copy";
import { ReceiptStatus } from "@/components/receipts/receipt-slip";
import { Button } from "@/components/ui/button";
import { listReceipts } from "@/lib/api/endpoints";
import { queryKeys } from "@/lib/api/query-keys";
import { formatCount, formatDateTime, pluralize } from "@/lib/format";

function hasPending(receipts: readonly Receipt[] | undefined): boolean {
  return receipts?.some((receipt) => receipt.status === "pending") ?? false;
}

function ReceiptRow({ receipt }: { receipt: Receipt }) {
  const titleId = `receipt-${receipt.id}`;
  const { counts } = receipt;
  return (
    <li aria-labelledby={titleId} className="flex flex-col gap-1.5 py-5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 type-meta">
        <h2 id={titleId} className="min-w-0">
          <Link
            href={`/receipts/${encodeURIComponent(receipt.id)}`}
            className="inline-flex min-h-6 items-center text-primary underline decoration-1 underline-offset-3 hover:decoration-2"
          >
            {kindLabel(receipt.kind)}, {formatDateTime(receipt.requestedAt)}
          </Link>
        </h2>
        <ReceiptStatus status={receipt.status} />
      </div>
      <MonoMeta
        items={[
          `No. ${receiptNumber(receipt.id)}`,
          receipt.completedAt
            ? `Completed ${formatDateTime(receipt.completedAt)}`
            : "Not completed yet",
        ]}
      />
      <p className="type-meta text-foreground">
        {receipt.status === "pending"
          ? "Removing now. The counts are printed when every part has been removed and checked."
          : counts
            ? `${receiptSummary(counts, receipt.kind)}.`
            : "The counts could not be read."}
      </p>
    </li>
  );
}

/**
 * Every deletion receipt in the account, newest first, like a roll of till slips. Pending ones
 * update by themselves every 3 seconds. Receipts never show a title or any content.
 */
export function ReceiptsScreen() {
  const query = useQuery({
    queryKey: queryKeys.receipts,
    queryFn: ({ signal }) => listReceipts({ signal }),
    refetchInterval: (q) =>
      hasPending(q.state.data?.receipts) && !isSessionEnded(q.state.error)
        ? RECEIPT_POLL_MS
        : false,
  });

  const receipts = query.data?.receipts;
  const pending = receipts?.filter((receipt) => receipt.status === "pending").length ?? 0;

  let body: ReactNode;
  if (receipts && receipts.length > 0) {
    body = (
      <div className="flex flex-col gap-4">
        <MonoMeta
          items={[
            pluralize(receipts.length, "receipt"),
            pending > 0 && `${formatCount(pending)} still removing`,
            pending > 0 && "updates by itself",
          ]}
        />
        <p role="status" aria-live="polite" className="sr-only">
          {pending > 0
            ? `${pluralize(pending, "deletion")} still in progress.`
            : "Every deletion is complete."}
        </p>
        {query.isRefetchError &&
          (isSessionEnded(query.error) ? (
            <InlineError error={query.error} />
          ) : (
            <StatusLine tone="caution">
              The list could not be refreshed. It shows what was last loaded.{" "}
              <Button variant="link" size="sm" onClick={() => void query.refetch()}>
                Refresh now
              </Button>
            </StatusLine>
          ))}
        <ol className="flex max-w-3xl flex-col divide-y divide-dashed divide-rule-strong border-y border-dashed border-rule-strong">
          {receipts.map((receipt) => (
            <ReceiptRow key={receipt.id} receipt={receipt} />
          ))}
        </ol>
      </div>
    );
  } else if (receipts) {
    body = (
      <EmptyState
        label="No receipts yet"
        action={
          <Button variant="outline" nativeButton={false} render={<Link href="/library" />}>
            Go to your library
          </Button>
        }
      >
        When you delete a document, a receipt here records what was removed and when.
      </EmptyState>
    );
  } else if (query.isPending) {
    body = <LoadingRows rows={3} label="Loading your receipts" className="max-w-3xl" />;
  } else {
    body = <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  }

  return (
    <PageContainer>
      <PageHeader
        title="Deletion receipts"
        description="A record of each deletion and what it removed. Receipts keep counts and times only, never a title or any content."
      />
      <OfflineNotice className="mt-6">
        You are offline. Receipts will update when the connection returns.
      </OfflineNotice>
      <div className="mt-10">{body}</div>
    </PageContainer>
  );
}
