import type { Metadata } from "next";
import { Suspense } from "react";

import { ReaderSkeleton } from "@/components/workspace/reader/reader-bar";
import { Workspace } from "@/components/workspace/workspace";

export const metadata: Metadata = { title: "Workspace" };

/**
 * Read a document and work with it: the viewer, then Chat and the tools in the right panel. Data
 * loads in the browser through the API. The URL state (`doc`, `c`, `scope`, `tool`) is read with
 * nuqs, which reads the search params and so renders inside a Suspense boundary.
 */
export default function WorkspacePage() {
  return (
    <Suspense
      fallback={
        <div className="h-app">
          <ReaderSkeleton label="Loading the workspace" />
        </div>
      }
    >
      <Workspace />
    </Suspense>
  );
}
