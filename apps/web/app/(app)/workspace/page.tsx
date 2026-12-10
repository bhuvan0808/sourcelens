import type { Metadata } from "next";
import { Suspense } from "react";

import { ReaderSkeleton } from "@/components/workspace/reader/reader-bar";
import { Workspace } from "@/components/workspace/workspace";

export const metadata: Metadata = { title: "Workspace" };

/**
 * Read a document and ask about it: the rail, the reader and the conversation. Data loads in the
 * browser through the API. The URL state (`doc`, `c`, `scope`) is read with nuqs, which reads
 * the search params and so renders inside a Suspense boundary.
 */
export default function WorkspacePage() {
  return (
    <Suspense
      fallback={
        <div className="h-[calc(100dvh-3rem-1px)]">
          <ReaderSkeleton label="Loading the workspace" />
        </div>
      }
    >
      <Workspace />
    </Suspense>
  );
}
