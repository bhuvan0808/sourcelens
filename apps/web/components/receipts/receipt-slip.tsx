import type { Receipt } from "@sourcelens/shared";
import { cn } from "cn";
import { CircleCheckIcon, HourglassIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Logo } from "@/components/brand/logo";
import { Rule } from "@/components/common/rule";
import {
  countLines,
  kindLabel,
  receiptSummary,
  recipientLines,
  recipientsHeading,
} from "@/components/receipts/receipt-copy";
import { formatCount, formatDateTime } from "@/lib/format";

/** Status in words with an icon, never colour alone (DESIGN.md section 9). */
export function ReceiptStatus({ status }: { status: Receipt["status"] }) {
  const complete = status === "complete";
  const Icon = complete ? CircleCheckIcon : HourglassIcon;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5",
        complete ? "text-status-success" : "text-muted-foreground",
      )}
    >
      <Icon aria-hidden="true" className="size-3.5 shrink-0" />
      {complete ? "Complete" : "Pending"}
    </span>
  );
}

/** One line of the slip: label, dotted leader, value on the right. */
function SlipLine({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline gap-2">
      <dt className="flex min-w-0 flex-1 items-baseline gap-2 text-muted-foreground after:min-w-4 after:flex-1 after:border-b after:border-dotted after:border-border-strong after:content-['']">
        {label}
      </dt>
      <dd className="max-w-[70%] text-right text-foreground wrap-anywhere">{children}</dd>
    </div>
  );
}

/**
 * A deletion receipt set like a till slip, in a card: the logo, dashed rules, counts
 * right-aligned in tabular figures. Counts and UTC times only; never a title or any content.
 */
export function ReceiptSlip({
  receipt,
  headingId,
  className,
}: {
  receipt: Receipt;
  headingId: string;
  className?: string;
}) {
  const { counts, kind } = receipt;
  const complete = receipt.status === "complete";

  return (
    <article
      aria-labelledby={headingId}
      className={cn(
        "w-full max-w-md rounded-2xl border border-border bg-card px-5 py-6 shadow-card sm:px-7",
        className,
      )}
    >
      <header className="flex flex-col items-center gap-2 text-center">
        <Logo variant="on-dark" height={24} />
        <h2 id={headingId} className="type-label text-muted-foreground">
          Deletion receipt
        </h2>
      </header>

      <Rule variant="dashed" className="my-5" />

      <dl className="flex flex-col gap-1.5 type-meta">
        {/* The id is as wide as the slip, so it sits under its label and never wraps one character. */}
        <div className="flex flex-col gap-0.5">
          <dt className="text-muted-foreground">Receipt</dt>
          <dd translate="no" className="break-all text-foreground">
            {receipt.id}
          </dd>
        </div>
        <SlipLine label="Kind">{kindLabel(kind)}</SlipLine>
        <SlipLine label="Status">
          <ReceiptStatus status={receipt.status} />
        </SlipLine>
        <SlipLine label="Requested">{formatDateTime(receipt.requestedAt)}</SlipLine>
        <SlipLine label="Completed">
          {receipt.completedAt ? formatDateTime(receipt.completedAt) : "Not yet"}
        </SlipLine>
      </dl>

      <Rule variant="dashed" className="my-5" />

      <h3 className="mb-3 type-label text-muted-foreground">Removed</h3>
      {complete && counts ? (
        <dl className="flex flex-col gap-1.5 type-meta">
          {countLines(counts, kind).map((line) => (
            <SlipLine key={line.label} label={line.label}>
              {formatCount(line.value)}
            </SlipLine>
          ))}
        </dl>
      ) : complete ? (
        <p className="type-meta text-foreground">
          The deletion completed, but its counts could not be read.
        </p>
      ) : (
        <p className="type-meta text-muted-foreground">
          Counts are printed once every part has been removed and checked.
        </p>
      )}

      {complete && (
        <>
          <Rule variant="dashed" className="my-5" />
          <p className="type-meta text-foreground">
            {counts ? `${receiptSummary(counts, kind)}. ` : ""}
            {receipt.completedAt ? `Removed ${formatDateTime(receipt.completedAt)}.` : "Removed."}
          </p>
        </>
      )}

      {complete && counts && (
        <>
          <Rule variant="dashed" className="my-5" />
          <h3 className="mb-3 type-label text-muted-foreground">{recipientsHeading(kind)}</h3>
          <ul className="flex flex-col gap-1.5 type-meta text-foreground">
            {recipientLines(counts).map((line) => (
              <li key={line} className="wrap-anywhere">
                {line}
              </li>
            ))}
          </ul>
          <p className="mt-3 type-meta text-muted-foreground">
            What these companies kept under their own terms is not reached by this deletion.
          </p>
        </>
      )}

      <Rule variant="dashed" className="my-5" />
      <p className="text-center type-meta text-muted-foreground">
        Counts, times and company names only. A receipt never keeps a title or any content.
      </p>
    </article>
  );
}
