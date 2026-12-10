// Types shared by the ingestion stages. Pure data: no database rows, no pdf.js objects.
import type { Coverage } from "@sourcelens/shared";

/** Direction text runs in on screen: 0 left to right, 90 downwards, 180 upside down, 270 upwards. */
export type TextDirection = 0 | 90 | 180 | 270;

/**
 * One text run from pdf.js. Positions are percentages (0..100) of the page's rotated viewport at
 * scale 1, with a top-left origin: the same space the viewer draws highlights in.
 */
export interface TextRun {
  /** Text as extracted, before normalisation. */
  str: string;
  /** Bounding box. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Start of the baseline. */
  bx: number;
  by: number;
  /** Font size in points. */
  size: number;
  /** Font face id. Runs in the same face share it; a bold face has a different id. */
  font: string;
  dir: TextDirection;
  /** pdf.js reported a line break after this run. */
  eol: boolean;
}

export interface ParsedPage {
  pageNo: number;
  /** Size of the rotated viewport at scale 1, in points. */
  width: number;
  height: number;
  /** The page's /Rotate, normalised to 0, 90, 180 or 270. */
  rotation: number;
  runs: TextRun[];
  /** Non-whitespace characters across all runs. */
  charCount: number;
  /**
   * Whether the page paints an image. Inspected only on pages with little text (where it tells a
   * scanned page from an empty one); null when not inspected.
   */
  hasImage: boolean | null;
}

/** A rectangle in percentages of the rotated viewport, top-left origin. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * One line of a chunk's content: [s, e) offsets into `content`, page, and its box. Table chunks
 * have one entry per row (the box covers the row's cells).
 */
export interface LayoutEntry {
  s: number;
  e: number;
  p: number;
  x: number;
  y: number;
  w: number;
  h: number;
  /**
   * Direction of the text on screen when it is not left to right (90 downwards, 180 upside down,
   * 270 upwards), so a partial line is cut along the right axis. Absent for ordinary text.
   */
  d?: 90 | 180 | 270;
}

export type ChunkKind = "prose" | "table_rows";

export interface ChunkDraft {
  ordinal: number;
  pageNo: number;
  pageEnd: number;
  kind: ChunkKind;
  headingPath: string[];
  /** The only citable text. */
  content: string;
  /** "<title> (v<n>) › <headings> › p. <page>", plus caption and columns for tables. Never cited. */
  context: string;
  layout: LayoutEntry[];
  tokenCount: number;
  tableConfidence: number | null;
}

export type PageKind = "text" | "table" | "mixed" | "scanned" | "empty";

export interface PageSummary {
  pageNo: number;
  width: number;
  height: number;
  rotation: number;
  kind: PageKind;
  /** Non-whitespace characters of indexed text (running headers and footers excluded). */
  charCount: number;
  /** Lowest confidence of the tables on the page, or null when it has none. */
  tableConfidence: number | null;
}

export interface DocumentAnalysis {
  pages: PageSummary[];
  chunks: ChunkDraft[];
  coverage: Coverage;
  /** Pages with text that addresses an AI assistant. Reported in the brief; never acted on. */
  flaggedPages: number[];
}
