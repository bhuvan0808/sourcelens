import type { SourceKind } from "@sourcelens/shared";
import {
  CodeIcon,
  FileCodeIcon,
  FileTextIcon,
  FileTypeIcon,
  GlobeIcon,
  type LucideIcon,
  MonitorPlayIcon,
  PresentationIcon,
  SheetIcon,
  TypeIcon,
} from "lucide-react";

/**
 * One lucide icon per source kind (DESIGN.md section 5). The only place this mapping lives: the
 * sidebar, the library, the workspace and the tool card all call `sourceIcon`.
 */
const SOURCE_ICONS: Record<SourceKind, LucideIcon> = {
  pdf: FileTextIcon,
  docx: FileTypeIcon,
  pptx: PresentationIcon,
  text: TypeIcon,
  markdown: FileCodeIcon,
  csv: SheetIcon,
  html: CodeIcon,
  web: GlobeIcon,
  youtube: MonitorPlayIcon,
};

/** Plain-language names for each kind, for labels and screen readers. */
export const SOURCE_LABELS: Record<SourceKind, string> = {
  pdf: "PDF",
  docx: "Word document",
  pptx: "PowerPoint deck",
  text: "Text",
  markdown: "Markdown",
  csv: "CSV table",
  html: "HTML file",
  web: "Web page",
  youtube: "YouTube video",
};

export function sourceIcon(kind: SourceKind): LucideIcon {
  return SOURCE_ICONS[kind] ?? FileTextIcon;
}

/** The icon as an element: decorative (aria-hidden), 16 px unless a size class is passed. */
export function SourceIcon({ kind, className }: { kind: SourceKind; className?: string }) {
  const Icon = sourceIcon(kind);
  return <Icon aria-hidden="true" className={className ?? "size-4"} />;
}
