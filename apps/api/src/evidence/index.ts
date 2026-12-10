// Evidence module (docs/DECISIONS.md section 5): units and IDs, writer and judge prompts and
// schemas, Layer 1 mechanical checks, the judge's family rule and verdicts, decide, highlight
// rectangles and the not_verified abstention. Pure code: no database, network or model calls.
export { closestPassages, NOT_VERIFIED_MESSAGE, notVerified } from "./abstain.js";
export { type Canon, canon, canonSlice, toOriginal } from "./canon.js";
export { decide, ROUND2_MIN_MS, round2Queries } from "./decide.js";
export { type ApproxMatch, approxSearch } from "./fuzzy.js";
export { citationFor, citationsFor, highlight } from "./highlight.js";
export {
  applyVerdicts,
  excludedJudgeFamilies,
  familyOfModel,
  isIndependentJudge,
  parseJudgeOutput,
} from "./judge.js";
export {
  checkIds,
  checkSentence,
  formatOk,
  MAX_KEPT_SENTENCES,
  matchQuote,
  numbersOk,
  runLayer1,
  usableQuote,
} from "./layer1.js";
export { extractNumbers, type NumberToken, numberMultiset, numbersSupported } from "./numbers.js";
export {
  type BuiltText,
  buildBriefPrompt,
  buildJudgePrompt,
  buildWriterPrompt,
  estimateTokens,
  INSTRUCTIONS,
  newNonce,
  passagesBlock,
} from "./prompts.js";
export {
  BriefWriterOutputZ,
  briefSchema,
  JudgeOutputZ,
  judgeSchema,
  WriterOutputZ,
  writerSchema,
} from "./schema.js";
export { briefWriterTask, judgeTask, writerTask } from "./tasks.js";
export type * from "./types.js";
export {
  buildUnits,
  enumIds,
  proseUnitRanges,
  selectPassages,
  tableUnitRanges,
  unitText,
} from "./units.js";
