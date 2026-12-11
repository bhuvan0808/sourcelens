"use client";

import type { Receipt, ReceiptList } from "@sourcelens/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleCheckIcon, HourglassIcon } from "lucide-react";
import Link from "next/link";
import { type ReactNode, useEffect, useRef } from "react";

import { EmptyState } from "@/components/common/empty-state";
import { ErrorState } from "@/components/common/error-state";
import { LoadingRows } from "@/components/common/loading-rows";
import { PageContainer, PageHeader } from "@/components/common/page-header";
import { StatusLine } from "@/components/common/status-line";
import { InlineError, isSessionEnded } from "@/components/library/inline-error";
import { OfflineNotice } from "@/components/library/offline-notice";
import { DeletionLimits } from "@/components/receipts/deletion-limits";
import { isLongPending, RECEIPT_POLL_MS } from "@/components/receipts/receipt-copy";
import { ReceiptSlip } from "@/components/receipts/receipt-slip";
import { Button } from "@/components/ui/button";
import { isApiError } from "@/lib/api/client";
import { getReceipt } from "@/lib/api/endpoints";
import { queryKeys } from "@/lib/api/query-keys";

function inProgressSentence(receipt: Receipt): string {
  return receipt.kind === "account"
    ? "Your documents stopped answering questions when you confirmed and are being removed now."
    : "The document stopped answering questions when you confirmed and is being removed now.";
}

/** The sentence a screen reader hears when the receipt changes: pending, then complete. */
function StatusSummary({ receipt, now }: { receipt: Receipt; now: number }) {
  if (receipt.status === "complete") {
    return (
      <StatusLine tone="verified" icon={CircleCheckIcon}>
        <span className="font-medium">Deletion complete.</span> Everything counted on this receipt
        was removed and checked.
      </StatusLine>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      <StatusLine tone="neutral" icon={HourglassIcon} className="text-foreground">
        <span className="font-medium">Deletion in progress.</span> {inProgressSentence(receipt)}{" "}
        This receipt updates by itself.
      </StatusLine>
      {isLongPending(receipt, now) && (
        <StatusLine tone="caution">
          This is taking longer than usual. Each part is retried until its removal is confirmed, so
          the receipt completes on its own. Nothing in it can be searched or opened meanwhile.
        </StatusLine>
      )}
    </div>
  );
}

/**
 * One deletion receipt (IMPLEMENTATION.md 9.2): the slip, its status, and what deletion cannot
 * reach. Polls every 3 seconds while the purge is pending.
 */
export function ReceiptScreen({ id }: { id: string }) {
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: queryKeys.receipt(id),
    queryFn: ({ signal }) => getReceipt(id, { signal }),
    // Opened from the list: show the row it already has, then refresh it.
    initialData: () =>
      queryClient
        .getQueryData<ReceiptList>(queryKeys.receipts)
        ?.receipts.find((receipt) => receipt.id === id),
    initialDataUpdatedAt: () => queryClient.getQueryState(queryKeys.receipts)?.dataUpdatedAt,
    refetchInterval: (q) =>
      q.state.data?.status === "pending" && !isSessionEnded(q.state.error)
        ? RECEIPT_POLL_MS
        : false,
  });

  const receipt = query.data;
  const status = receipt?.status;

  // When the purge completes, the list and the usage figures are out of date.
  const previousStatus = useRef(status);
  useEffect(() => {
    if (previousStatus.current === "pending" && status === "complete") {
      void queryClient.invalidateQueries({ queryKey: queryKeys.receipts, exact: true });
      void queryClient.invalidateQueries({ queryKey: queryKeys.usage });
    }
    previousStatus.current = status;
  }, [status, queryClient]);

  const notFound = !receipt && isApiError(query.error) && query.error.code === "not_found";

  let body: ReactNode;
  if (receipt) {
    body = (
      <div className="grid gap-8 lg:grid-cols-[minmax(0,28rem)_minmax(0,1fr)] lg:gap-10">
        <div className="flex flex-col gap-6">
          <div role="status" aria-live="polite">
            <StatusSummary receipt={receipt} now={query.dataUpdatedAt} />
          </div>
          {query.isRefetchError &&
            (isSessionEnded(query.error) ? (
              <InlineError error={query.error} />
            ) : (
              <StatusLine tone="caution">
                This receipt could not be refreshed. It shows what was last loaded.{" "}
                <Button variant="link" size="sm" onClick={() => void query.refetch()}>
                  Refresh now
                </Button>
              </StatusLine>
            ))}
          <ReceiptSlip receipt={receipt} headingId="receipt-slip-title" />
        </div>
        <DeletionLimits className="self-start rounded-2xl border border-border bg-card p-5 sm:p-6" />
      </div>
    );
  } else if (query.isPending) {
    body = <LoadingRows rows={5} label="Loading the receipt…" className="max-w-md" />;
  } else if (notFound) {
    body = (
      <EmptyState
        label="Receipt not found"
        action={
          <Button variant="outline" nativeButton={false} render={<Link href="/receipts" />}>
            See all receipts
          </Button>
        }
      >
        There is no receipt at this address in your account. Each receipt can be opened only by the
        account that made the deletion.
      </EmptyState>
    );
  } else {
    body = <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  }

  return (
    <PageContainer>
      <PageHeader
        className="border-b-0 pb-0"
        eyebrow="Receipts"
        title="Deletion receipt"
        description="What was removed and when. A receipt keeps counts and times only, never a title or any content."
        actions={
          <Button variant="outline" nativeButton={false} render={<Link href="/receipts" />}>
            All receipts
          </Button>
        }
      />
      <OfflineNotice className="mt-6">
        You are offline. This receipt will update when the connection returns.
      </OfflineNotice>
      <div className="mt-8">{body}</div>
    </PageContainer>
  );
}
