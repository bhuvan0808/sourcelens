// AI_MOCK=1 support for the document tools (tests and local agents only; config/env.ts refuses
// AI_MOCK in production). The AI_MOCK chain (llm/mock.ts) answers every writer call in the
// answer's shape, so for a tool's writer call this wrapper replaces the raw output with a
// deterministic tool output built from the attempt's own units, then runs the tool's real parse.
// Everything else is the real mock chain: slot order, attempts, model_usage rows, the hooks
// [mock:fail] and [mock:slow], and the mock judge. The outputs then pass through the real checks.
//   summary     the first unit of up to 16 passages spread over the attempt's passages, in up
//               to 4 sections
//   flashcards  front "What does the document say about <first four words>?", back = that unit,
//               from passages spread the same way
//   slides      a slide per spread passage: its heading (or first words) and its first two units
//   writer      the top-ranked passages' first units, in two paragraphs
//   research    a section per top-ranked passage: its heading (or first words) and first units
// [mock:unsupported] in the prompt makes every sentence a claim no passage supports.
import type { ToolKind } from "@sourcelens/shared";
import { formatOk } from "../evidence/layer1.js";
import type { Unit, UnitSet } from "../evidence/types.js";
import { MOCK_HOOKS, quoteFrom } from "../llm/mock.js";
import type { BuiltPrompt, ProviderChain, StructuredTask } from "../llm/types.js";
import { spreadIndexes } from "./passages.js";
import type { ToolWriterTask } from "./tasks.js";

const UNSUPPORTED = {
  cite: [] as string[],
  quote: "the committee approved a budget of 999 moon credits",
  text: "The committee approved a budget of 999 moon credits last spring.",
};

type Sentence = { cite: string[]; quote: string; text: string };

function textOf(set: UnitSet, u: Unit): string {
  const p = set.passages[u.passage];
  return p ? p.content.slice(u.start, u.end).replace(/\s+/gu, " ").trim() : "";
}

function sentenceOf(set: UnitSet, u: Unit): Sentence {
  const t = textOf(set, u);
  return { cite: [u.id], quote: quoteFrom(t), text: t.length <= 400 ? t : quoteFrom(t) };
}

/** Units of each passage, in order, preferring ones whose text passes the format check. */
function unitsByPassage(set: UnitSet): Unit[][] {
  return set.passages.map((_, i) => {
    const all = set.units.filter((u) => u.passage === i);
    const good = all.filter((u) => {
      const t = textOf(set, u);
      return t.length >= 20 && formatOk(t);
    });
    return good.length > 0 ? good : all;
  });
}

function firstWords(text: string, n = 4): string {
  return text
    .split(/\s+/u)
    .slice(0, n)
    .join(" ")
    .replace(/[\p{P}\s]+$/u, "");
}

function headingOf(set: UnitSet, passage: number): string | null {
  const h = set.passages[passage]?.headingPath ?? [];
  const last = h.at(-1)?.trim();
  return last ? last : null;
}

/** Splits `items` into at most `parts` consecutive groups of near-equal size. */
function groups<T>(items: readonly T[], parts: number): T[][] {
  const n = Math.max(1, Math.min(parts, items.length));
  const size = Math.ceil(items.length / n);
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** The deterministic raw output of a tool writer for one attempt's units (see the file header). */
export function toolMockOutput(
  kind: ToolKind,
  set: UnitSet,
  opts: { count?: number | null; unsupported?: boolean } = {},
): unknown {
  const byPassage = unitsByPassage(set);
  const firsts = byPassage.flatMap((units, passage) => {
    const u = units[0];
    return u ? [{ passage, unit: u }] : [];
  });
  const s = (u: Unit): Sentence =>
    opts.unsupported ? { ...UNSUPPORTED, cite: [u.id] } : sentenceOf(set, u);
  // Single-document tools cover the whole spread, not only its start.
  const spread = (k: number) => spreadIndexes(firsts.length, k).flatMap((i) => firsts[i] ?? []);

  switch (kind) {
    case "summary": {
      const picked = spread(16);
      return {
        sections: groups(picked, 4).map((g) => ({
          heading: (g[0] && headingOf(set, g[0].passage)) ?? "",
          sentences: g.map((f) => s(f.unit)),
        })),
      };
    }
    case "flashcards": {
      const n = opts.count ?? 8;
      return {
        cards: spread(n).map((f) => ({
          front: `What does the document say about ${firstWords(textOf(set, f.unit))}?`,
          back: [s(f.unit)],
        })),
      };
    }
    case "slides": {
      const n = opts.count ?? 6;
      const first = firsts[0];
      return {
        title: (first && headingOf(set, first.passage)) ?? "Overview",
        slides: spread(n).map((f) => ({
          title: headingOf(set, f.passage) ?? firstWords(textOf(set, f.unit)),
          bullets: (byPassage[f.passage] ?? []).slice(0, 2).map(s),
        })),
      };
    }
    case "writer": {
      const top = firsts.slice(0, 4).map((f) => s(f.unit));
      return { paragraphs: groups(top, 2) };
    }
    case "research":
      return {
        title: "Research notes",
        sections: firsts.slice(0, 3).map((f) => ({
          heading: headingOf(set, f.passage) ?? firstWords(textOf(set, f.unit)),
          sentences: (byPassage[f.passage] ?? []).slice(0, 2).map(s),
        })),
      };
  }
}

function countFrom(prompt: string): number | null {
  const m = /^(?:CARDS|SLIDES): (\d+)$/mu.exec(prompt);
  return m?.[1] ? Number(m[1]) : null;
}

/**
 * Wraps the AI_MOCK chain for the tools: a tool writer call runs through the chain as usual, and
 * its raw output is replaced by toolMockOutput before the tool's own parse. `hooks` is
 * llmConfig().mockHooks (AI_MOCK=1 outside production).
 */
export function withToolMock(chain: ProviderChain, hooks: boolean): ProviderChain {
  return {
    slotsFor: (role, e) => chain.slotsFor(role, e),
    run<T, C>(task: StructuredTask<T, C>, ctx: Parameters<ProviderChain["run"]>[1]) {
      const kind = (task as Partial<ToolWriterTask>).toolKind;
      if (task.role !== "writer" || !kind) return chain.run(task, ctx);
      const wrapped: StructuredTask<T, C> = {
        role: task.role,
        build: (slot, level, shrink) => task.build(slot, level, shrink),
        parse: (_raw: unknown, built: BuiltPrompt<C>) =>
          task.parse(
            toolMockOutput(kind, built.context as unknown as UnitSet, {
              count: countFrom(built.prompt),
              unsupported: hooks && built.prompt.includes(MOCK_HOOKS.unsupported),
            }),
            built,
          ),
      };
      return chain.run(wrapped, ctx);
    },
  };
}
