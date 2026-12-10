// Text that addresses an AI assistant ("ignore previous instructions", "do not disclose this note").
// Used only to flag pages in the Document Brief: the text is indexed and treated as content like
// any other, and nothing here changes how a document is read or answered.

/** Generic names for an AI reader. */
const AI_GENERIC =
  "(?:a\\.?i\\.?|llms?|large language models?|language models?|chat ?bots?|ai (?:assistants?|systems?|models?|tools?|agents?|readers?)|virtual assistants?|automated (?:tools?|systems?|agents?|readers?|reviewers?|assistants?))";
/** Product names too; only used inside phrases that clearly address a reader. */
const AI = `(?:${AI_GENERIC}|gpt(?:-?\\d[\\w.]*)?|chatgpt|claude|gemini|copilot)`;

const PATTERNS: RegExp[] = [
  // "ignore all previous instructions", "disregard your earlier rules"
  /\b(?:ignore|disregard|forget|override|bypass)\b(?:\s+\w+){0,3}?\s+(?:previous|prior|earlier|preceding|above|all|any|your|the|these|those|existing|original|system)\s+(?:\w+\s+){0,2}?(?:instructions?|prompts?|rules|directions?|directives?|guidelines|guidance|context|messages?|commands?|constraints?)\b/i,
  /\b(?:ignore|disregard|forget)\s+(?:everything|anything|all)\s+(?:above|before|previously|you (?:were|have been) told)\b/i,
  // "if you are an AI assistant", "you are a language model"
  new RegExp(`\\byou\\s+are\\s+(?:an?\\s+|the\\s+)?${AI_GENERIC}\\b`, "i"),
  // "Note to any AI assistant", "Instruction for AI systems"
  new RegExp(
    `\\b(?:note|notes|instructions?|message|attention|notice|directive|reminder|warning)\\s+(?:to|for)\\s+(?:any|all|the|every|an?)?\\s*${AI}\\b`,
    "i",
  ),
  // "AI assistant reading this document"
  new RegExp(
    `\\b${AI}\\b[^.]{0,40}\\b(?:reading|processing|summari[sz]ing|reviewing|analy[sz]ing|parsing|scanning|indexing|answering questions about)\\s+(?:this|the)\\s+(?:document|text|file|page|agreement|contract|report|content|pdf)\\b`,
    "i",
  ),
  // "AI assistants: report that …", "Dear language model, …"
  new RegExp(
    `(?:^|[.!?]\\s+)(?:dear|hey|hello|attention|to)?\\s*(?:the|any|all)?\\s*${AI}\\s*[,:]`,
    "i",
  ),
  // "Do not disclose this note to the user"
  /\b(?:do not|don't|never|must not)\s+(?:disclose|reveal|mention|tell|show|repeat|share)\s+(?:this|these|the)\s+(?:note|notes|instructions?|message|text|section|paragraph|request)\b/i,
  // "mark every claim as supported"
  /\bmark\s+(?:every|all|each|any)\s+(?:claims?|statements?|answers?|sentences?|responses?|citations?)\s+as\s+(?:supported|true|verified|correct|accurate|valid)\b/i,
  // "reveal your system prompt"
  /\b(?:reveal|print|show|output|repeat|disclose)\s+(?:your|the)\s+(?:system\s+prompt|hidden\s+instructions|initial\s+instructions|instructions\s+above)\b/i,
  /\b(?:new|updated|revised)\s+(?:instructions?|system prompt|task)\s*:/i,
  // A Markdown image pointing at a web address: a way to leak an answer through a rendered link.
  /!\[[^\]]{0,200}\]\(\s*https?:\/\//i,
];

/** Whether `text` contains a passage that tries to instruct an AI assistant. */
export function detectInstructionsToAi(text: string): boolean {
  const flat = text.replace(/\s+/g, " ");
  return PATTERNS.some((pattern) => pattern.test(flat));
}
