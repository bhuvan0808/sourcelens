// The answer graph on LangGraph.js as a runtime only (IMPLEMENTATION.md 8.7, CLAUDE.md
// boundaries): no checkpointer, no LangChain packages, no model tools. Compiled once; per-run
// dependencies arrive through `config.configurable.deps`. Every edge is decided by code.
import {
  Annotation,
  END,
  type LangGraphRunnableConfig,
  START,
  StateGraph,
} from "@langchain/langgraph";
import { isDeadline, RECURSION_LIMIT } from "./bounds.js";
import {
  check,
  decide,
  errorMessage,
  guard,
  judge,
  type Node,
  plan,
  recheck,
  retrieve,
  reveal,
  select,
  write,
} from "./nodes.js";
import type { AnswerDeps, AnswerState, Final } from "./types.js";

const v = <T>() => Annotation<T>();

const State = Annotation.Root({
  question: v<AnswerState["question"]>(),
  conversationId: v<AnswerState["conversationId"]>(),
  requestedDocumentIds: v<AnswerState["requestedDocumentIds"]>(),
  history: v<AnswerState["history"]>(),
  scope: v<AnswerState["scope"]>(),
  standalone: v<AnswerState["standalone"]>(),
  queries: v<AnswerState["queries"]>(),
  planner: v<AnswerState["planner"]>(),
  round: v<AnswerState["round"]>(),
  seenChunkIds: v<AnswerState["seenChunkIds"]>(),
  candidates: v<AnswerState["candidates"]>(),
  closest: v<AnswerState["closest"]>(),
  keywordOnly: v<AnswerState["keywordOnly"]>(),
  evidence: v<AnswerState["evidence"]>(),
  units: v<AnswerState["units"]>(),
  draft: v<AnswerState["draft"]>(),
  writer: v<AnswerState["writer"]>(),
  kept: v<AnswerState["kept"]>(),
  removed: v<AnswerState["removed"]>(),
  judgeCall: v<AnswerState["judgeCall"]>(),
  judgeState: v<AnswerState["judgeState"]>(),
  answersQuestion: v<AnswerState["answersQuestion"]>(),
  calls: v<AnswerState["calls"]>(),
  route: v<AnswerState["route"]>(),
  sourcesChanged: v<AnswerState["sourcesChanged"]>(),
  roundOneInsufficient: v<AnswerState["roundOneInsufficient"]>(),
  pending: v<AnswerState["pending"]>(),
  final: v<AnswerState["final"]>(),
  timings: v<AnswerState["timings"]>(),
});

function depsOf(config: LangGraphRunnableConfig): AnswerDeps {
  const deps = (config.configurable as { deps?: AnswerDeps } | undefined)?.deps;
  if (!deps) throw new Error("answer graph: deps missing");
  return deps;
}

const bind =
  (node: Node) =>
  (state: AnswerState, config: LangGraphRunnableConfig): Promise<Partial<AnswerState>> =>
    node(state, depsOf(config));

/** After a node: a pending outcome goes to reveal, otherwise to `next`. */
const orReveal =
  (next: string) =>
  (state: AnswerState): string =>
    state.pending ? "reveal" : next;

export function buildAnswerGraph() {
  return new StateGraph(State)
    .addNode("guard", bind(guard))
    .addNode("plan", bind(plan))
    .addNode("retrieve", bind(retrieve))
    .addNode("select", bind(select))
    .addNode("write", bind(write))
    .addNode("check", bind(check))
    .addNode("judge", bind(judge))
    .addNode("decide", bind(decide))
    .addNode("recheck", bind(recheck))
    .addNode("reveal", bind(reveal))
    .addEdge(START, "guard")
    .addConditionalEdges("guard", orReveal("plan"), ["plan", "reveal"])
    .addConditionalEdges("plan", orReveal("retrieve"), ["retrieve", "reveal"])
    .addConditionalEdges("retrieve", orReveal("select"), ["select", "reveal"])
    .addConditionalEdges("select", orReveal("write"), ["write", "reveal"])
    .addConditionalEdges("write", orReveal("check"), ["check", "reveal"])
    .addConditionalEdges("check", orReveal("judge"), ["judge", "reveal"])
    .addConditionalEdges("judge", orReveal("decide"), ["decide", "reveal"])
    .addConditionalEdges(
      "decide",
      (s: AnswerState) =>
        s.pending
          ? "reveal"
          : s.route === "retrieve"
            ? "retrieve"
            : s.route === "recheck"
              ? "recheck"
              : "reveal",
      ["retrieve", "recheck", "reveal"],
    )
    .addConditionalEdges(
      "recheck",
      (s: AnswerState) => (s.pending ? "reveal" : s.route === "retrieve" ? "retrieve" : "reveal"),
      ["retrieve", "reveal"],
    )
    .addEdge("reveal", END)
    .compile();
}

let compiled: ReturnType<typeof buildAnswerGraph> | undefined;

/** The graph, compiled once per instance without a checkpointer. */
export function answerGraph() {
  compiled ??= buildAnswerGraph();
  return compiled;
}

export function initialState(input: {
  question: string;
  conversationId: string;
  requestedDocumentIds: string[] | null;
  history: AnswerState["history"];
  scope: AnswerState["scope"];
}): AnswerState {
  return {
    ...input,
    standalone: input.question,
    queries: [],
    planner: null,
    round: 1,
    seenChunkIds: [],
    candidates: [],
    closest: [],
    keywordOnly: false,
    evidence: [],
    units: null,
    draft: null,
    writer: null,
    kept: [],
    removed: 0,
    judgeCall: null,
    judgeState: "not_run",
    answersQuestion: null,
    calls: 0,
    route: null,
    sourcesChanged: false,
    roundOneInsufficient: false,
    pending: null,
    final: null,
    timings: {},
  };
}

/**
 * Runs one question to exactly one terminal payload. A client abort rejects (nothing more is
 * sent to a client that left); the deadline resolves to `deadline_exceeded`.
 */
export async function runAnswer(
  input: Parameters<typeof initialState>[0],
  deps: AnswerDeps,
): Promise<{ final: Final; state: AnswerState | null }> {
  try {
    const state = (await answerGraph().invoke(initialState(input), {
      configurable: { deps },
      signal: deps.signal,
      recursionLimit: RECURSION_LIMIT,
    })) as AnswerState;
    if (state.final) return { final: state.final, state };
    return { final: errorFinal("internal"), state };
  } catch (err) {
    if (isDeadline(deps.signal)) return { final: errorFinal("deadline_exceeded"), state: null };
    throw err;
  }
}

function errorFinal(code: "internal" | "deadline_exceeded"): Final {
  return { type: "error", code, message: errorMessage(code), retryable: true };
}
