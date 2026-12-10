import type { Rect } from "@sourcelens/shared";

/** Where the reader should scroll and what it should highlight. */
export interface JumpTarget {
  documentId: string;
  versionId: string;
  page: number;
  /** Percentages (0..100) of the page at scale 1, top-left origin. */
  rects: Rect[];
  /** Unique per source occurrence: messageId + ":" + n for answer citations, messageId + ":closest:" + index for closest passages, "brief:" + statementIndex + ":" + n for brief citations. */
  key: string;
}

/** A request from outside the conversation panel to ask a question now. A new id means a new request. */
export interface AskSignal {
  id: number;
  question: string;
}
