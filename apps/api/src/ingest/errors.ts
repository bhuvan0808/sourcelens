import type { Coverage } from "@sourcelens/shared";
import type { ParsedPage } from "./types.js";

export type IngestErrorCode =
  | "not_pdf"
  | "encrypted_pdf"
  | "too_many_pages"
  | "parse_timeout"
  | "corrupt_pdf"
  | "no_text";

const MESSAGES: Record<IngestErrorCode, string> = {
  not_pdf: "The file is not a PDF.",
  encrypted_pdf: "The PDF is protected by a password.",
  too_many_pages: "The PDF has more pages than your plan allows.",
  parse_timeout: "Reading the PDF took too long.",
  corrupt_pdf: "The PDF is damaged and could not be read.",
  no_text: "No readable text was found in the PDF.",
};

/**
 * A typed ingestion failure. `code` is stored as the version's error code and the message is safe
 * to show. Neither carries document content: the underlying pdf.js error is kept only by class
 * name, because its message can quote bytes from the file.
 */
export class IngestError extends Error {
  readonly code: IngestErrorCode;
  /** Set for too_many_pages: the document's page count. */
  readonly numPages: number | undefined;
  /** Set for parse_timeout: the pages finished before the deadline, so a caller can resume. */
  readonly partial: { numPages: number; pages: ParsedPage[] } | undefined;
  /** Class name of the pdf.js error behind corrupt_pdf or encrypted_pdf, for logs. */
  readonly causeName: string | undefined;
  /** Set for no_text: what each page turned out to be (scanned, empty), for the user's message. */
  readonly coverage: Coverage | undefined;

  constructor(
    code: IngestErrorCode,
    options: {
      numPages?: number;
      partial?: { numPages: number; pages: ParsedPage[] };
      causeName?: string;
      coverage?: Coverage;
    } = {},
  ) {
    super(MESSAGES[code]);
    this.name = "IngestError";
    this.code = code;
    this.numPages = options.numPages;
    this.partial = options.partial;
    this.causeName = options.causeName;
    this.coverage = options.coverage;
  }
}

export function isIngestError(value: unknown): value is IngestError {
  return value instanceof IngestError;
}
