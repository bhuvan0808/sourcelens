import type { Notice } from "@sourcelens/shared";
import Link from "next/link";

import { noticeLines } from "@/components/answer/copy";
import { StatusLine } from "@/components/common/status-line";

/**
 * What the checks changed or could not do, one line each with an icon and words: statements
 * removed, low-confidence tables, documents that disagree, a free provider, keyword-only search.
 */
export function AnswerNotices({ notices }: { notices: readonly Notice[] }) {
  const lines = noticeLines(notices);
  if (lines.length === 0) return null;

  return (
    <ul className="flex max-w-measure flex-col gap-2">
      {lines.map((line) => (
        <li key={line.key}>
          <StatusLine tone={line.tone} as="div">
            {line.text}
            {line.link ? (
              <>
                {" "}
                <Link
                  href={line.link.href}
                  className="text-primary underline decoration-1 underline-offset-3 hover:decoration-2"
                >
                  {line.link.label}
                </Link>
              </>
            ) : null}
          </StatusLine>
        </li>
      ))}
    </ul>
  );
}
