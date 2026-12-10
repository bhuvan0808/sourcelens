"use client";

import { parseAsString, useQueryStates } from "nuqs";

/**
 * The workspace's URL state (DESIGN.md 11: keep what a person would share or return to in the
 * URL). `doc`: the document in the reader. `c`: the conversation. `scope`: "all" or
 * comma-separated document ids; absent means the document in the reader, else all documents.
 * Values are checked where they are used (see document-status.ts `isUuid` and scope.ts).
 */
export const workspaceParsers = {
  doc: parseAsString,
  c: parseAsString,
  scope: parseAsString,
};

export function useWorkspaceParams() {
  return useQueryStates(workspaceParsers);
}
