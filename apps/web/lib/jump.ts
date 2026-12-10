import type { Rect } from "@sourcelens/shared";

/** Where the reader should scroll and what it should highlight. */
export interface JumpTarget {
  documentId: string;
  versionId: string;
  page: number;
  /** Percentages (0..100) of the page at scale 1, top-left origin. */
  rects: Rect[];
  /**
   * Unique per source occurrence: messageId + ":" + n for answer citations, messageId +
   * ":closest:" + index for closest passages, "brief:" + statementIndex + ":" + n for brief
   * citations, "tool-" + runId + ":" + n for tool citations.
   */
  key: string;
  /**
   * The cited text as the database resolved it (a verified quote or a closest excerpt), when the
   * jump came from one. Used only to open a video at the timestamp the text begins with.
   */
  quote?: string;
}

/** A request from outside the conversation panel to ask a question now. A new id means a new request. */
export interface AskSignal {
  id: number;
  question: string;
}
