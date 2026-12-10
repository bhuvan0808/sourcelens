import { describe, expect, it } from "vitest";

import {
  PENDING_INSTRUCTION_KEY,
  panelTabParam,
  parsePanelTab,
  TOOL_PANEL_TABS,
  takePendingInstruction,
} from "@/components/workspace/panel-tabs";

function storage(initial: Record<string, string>) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    removeItem: (key: string) => {
      values.delete(key);
    },
  };
}

describe("panel tabs", () => {
  it("reads ?tool= and falls back to chat", () => {
    expect(parsePanelTab("slides")).toBe("slides");
    expect(parsePanelTab("chat")).toBe("chat");
    expect(parsePanelTab(null)).toBe("chat");
    expect(parsePanelTab("detector")).toBe("chat");
  });

  it("writes chat as no param", () => {
    expect(panelTabParam("chat")).toBeNull();
    expect(panelTabParam("research")).toBe("research");
  });

  it("lists the five tools in the home's order", () => {
    expect(TOOL_PANEL_TABS.map((tab) => tab.value)).toEqual([
      "summary",
      "flashcards",
      "slides",
      "writer",
      "research",
    ]);
  });
});

describe("takePendingInstruction", () => {
  it("reads a writer or research instruction once and clears it", () => {
    const store = storage({
      [PENDING_INSTRUCTION_KEY]: JSON.stringify({
        tool: "research",
        text: "  Compare notice periods ",
      }),
    });
    expect(takePendingInstruction(store)).toEqual({
      tool: "research",
      text: "Compare notice periods",
    });
    expect(store.values.has(PENDING_INSTRUCTION_KEY)).toBe(false);
    expect(takePendingInstruction(store)).toBeNull();
  });

  it("drops anything malformed, and still clears it", () => {
    for (const raw of [
      "not json",
      "null",
      '{"tool":"summary","text":"x"}',
      '{"tool":"writer","text":"   "}',
      '{"tool":"writer"}',
    ]) {
      const store = storage({ [PENDING_INSTRUCTION_KEY]: raw });
      expect(takePendingInstruction(store)).toBeNull();
      expect(store.values.has(PENDING_INSTRUCTION_KEY)).toBe(false);
    }
  });

  it("copes with no storage", () => {
    expect(takePendingInstruction(null)).toBeNull();
  });
});
