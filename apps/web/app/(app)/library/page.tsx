import type { Metadata } from "next";

import { LibraryScreen } from "@/components/library/library-screen";

export const metadata: Metadata = { title: "Library" };

/** The caller's documents, uploads and deletions. Data loads in the browser through the API. */
export default function LibraryPage() {
  return <LibraryScreen />;
}
