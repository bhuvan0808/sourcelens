import type { ToolKind } from "@sourcelens/shared";
import {
  LayersIcon,
  ListChecksIcon,
  type LucideIcon,
  MessageCircleIcon,
  PenLineIcon,
  PresentationIcon,
  TelescopeIcon,
} from "lucide-react";

/** The right panel's tabs, in the home tool card's order (DESIGN.md section 5 icons). */
export type PanelTab = "chat" | ToolKind;

export const PANEL_TABS: ReadonlyArray<{ value: PanelTab; label: string; icon: LucideIcon }> = [
  { value: "chat", label: "Chat", icon: MessageCircleIcon },
  { value: "summary", label: "Summary", icon: ListChecksIcon },
  { value: "flashcards", label: "Flashcards", icon: LayersIcon },
  { value: "slides", label: "Slides", icon: PresentationIcon },
  { value: "writer", label: "Writer", icon: PenLineIcon },
  { value: "research", label: "Research", icon: TelescopeIcon },
];

/** The tool tabs alone, typed by their tool. */
export const TOOL_PANEL_TABS = PANEL_TABS.filter(
  (tab): tab is { value: ToolKind; label: string; icon: LucideIcon } => tab.value !== "chat",
);

/** `?tool=` as a tab; anything else (absent, "chat", unknown) is Chat. */
export function parsePanelTab(raw: string | null): PanelTab {
  const found = PANEL_TABS.find((tab) => tab.value === raw);
  return found ? found.value : "chat";
}

/** The `tool` search param for a tab; Chat removes it. */
export function panelTabParam(tab: PanelTab): string | null {
  return tab === "chat" ? null : tab;
}

/** Where the home keeps an instruction typed for Writer or Research until the workspace reads it. */
export const PENDING_INSTRUCTION_KEY = "sourcelens.pendingInstruction";

/**
 * Reads and clears the instruction the home handed over: `{ tool, text }` in sessionStorage, for
 * Writer or Research only. Read once; anything malformed is dropped.
 */
export function takePendingInstruction(
  storage: Pick<Storage, "getItem" | "removeItem"> | null,
): { tool: "writer" | "research"; text: string } | null {
  if (!storage) return null;
  let raw: string | null = null;
  try {
    raw = storage.getItem(PENDING_INSTRUCTION_KEY);
    storage.removeItem(PENDING_INSTRUCTION_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== "object" || value === null) return null;
    const { tool, text } = value as { tool?: unknown; text?: unknown };
    if ((tool !== "writer" && tool !== "research") || typeof text !== "string") return null;
    const trimmed = text.trim();
    return trimmed ? { tool, text: trimmed } : null;
  } catch {
    return null;
  }
}
