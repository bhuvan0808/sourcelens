/**
 * The answer workflow as the public pages describe it: the nodes of the API's answer graph in run
 * order (IMPLEMENTATION.md 8.2, with DECISIONS.md section 5). `apps/web` cannot import the graph
 * from `apps/api`, so this list is written by hand and must change when the graph does. The
 * diagram and the step list on the how-it-works page both read it, so they cannot disagree.
 */

export type StepKind = "Code" | "Model";

export type AnswerStepId =
  | "guard"
  | "plan"
  | "retrieve"
  | "select"
  | "write"
  | "check"
  | "judge"
  | "decide"
  | "recheck"
  | "reveal";

export interface AnswerStep {
  id: AnswerStepId;
  /** The name in the step list. */
  title: string;
  /** A one-word name for the diagram, where space is short. */
  label: string;
  kind: StepKind;
  /** Set on the three checks: 1 code checks, 2 the independent judge, 3 the lifecycle recheck. */
  layer?: 1 | 2 | 3;
  body: string;
}

export const ANSWER_STEPS: readonly AnswerStep[] = [
  {
    id: "guard",
    title: "Guard",
    label: "Guard",
    kind: "Code",
    body: "Reads who you are from your sign-in token, limits the question to your own documents and checks today’s quota. The scope is fixed here, and no later step can widen it.",
  },
  {
    id: "plan",
    title: "Plan",
    label: "Plan",
    kind: "Model",
    body: "Turns a follow-up into a question that stands on its own and proposes up to three searches. It can change what is searched for, never whose documents are searched. A short first question skips this step.",
  },
  {
    id: "retrieve",
    title: "Retrieve",
    label: "Retrieve",
    kind: "Code",
    body: "Searches as you, so the database’s row-level security applies. It matches meaning and exact words, in the current version of each document only.",
  },
  {
    id: "select",
    title: "Select",
    label: "Select",
    kind: "Code",
    body: "Drops overlapping passages, adds a neighbour when a passage stops mid-thought and keeps table rows with their headers, up to about 6,000 tokens of evidence.",
  },
  {
    id: "write",
    title: "Write",
    label: "Write",
    kind: "Model",
    body: "Drafts the answer from those passages alone. Each sentence must cite the passage it rests on and copy numbers exactly as written. If the passages do not answer the question, the model says what is missing instead.",
  },
  {
    id: "check",
    title: "Code checks",
    label: "Check",
    kind: "Code",
    layer: 1,
    body: "Each citation must point to a passage sent in this run, and every number in a sentence must appear in the text it cites. Links and markup are refused. A sentence that fails is removed and counted.",
  },
  {
    id: "judge",
    title: "Independent judge",
    label: "Judge",
    kind: "Model",
    layer: 2,
    body: "A model from a different company receives the question and each sentence with the text it cites, and nothing else: no other passages, no conversation. A sentence it finds unsupported, or only partly supported, is removed.",
  },
  {
    id: "decide",
    title: "Decide",
    label: "Decide",
    kind: "Code",
    body: "Keeps the sentences that passed both checks. If none did and there is time, it searches once more for what was missing. Otherwise you see “Not found in your documents” with the closest passages, or, if no independent judge was available, that the answer could not be checked.",
  },
  {
    id: "recheck",
    title: "Lifecycle recheck",
    label: "Recheck",
    kind: "Code",
    layer: 3,
    body: "Just before anything is shown, confirms that every cited passage still exists, belongs to the current version and is not being deleted. If a document changed meanwhile, it searches again or tells you so.",
  },
  {
    id: "reveal",
    title: "Reveal",
    label: "Reveal",
    kind: "Code",
    body: "Sends the answer in one piece. Titles, page numbers and quotes are read from the database, not from model output, and each citation opens the page with the cited lines highlighted.",
  },
];
