"use client";

import { parseAsString, useQueryStates } from "nuqs";

/**
 * The workspace's URL state (keep what a person would share or return to in the URL). `doc`: the
 * document in the viewer. `c`: the conversation. `scope`: "all" or comma-separated document ids;
 * absent means the document in the viewer, else all documents. `tool`: the right panel's tab
 * (absent or "chat" means Chat). Values are checked where they are used (document-status.ts
 * `isUuid`, scope.ts, panel-tabs.ts `parsePanelTab`).
 */
export const workspaceParsers = {
  doc: parseAsString,
  c: parseAsString,
  scope: parseAsString,
  tool: parseAsString,
};

export function useWorkspaceParams() {
  return useQueryStates(workspaceParsers);
}
