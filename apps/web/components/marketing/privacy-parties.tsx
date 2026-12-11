import { cn } from "cn";

import { MonoMeta } from "@/components/common/mono-meta";

/*
 * Every party that receives data, from DECISIONS.md 2.6 (which replaces IMPLEMENTATION.md 11.2),
 * with the consent rules of DECISIONS.md 3.5 and 3.7. Nothing here goes beyond the decision
 * record: no retention period, region or certification it does not state. When 2.6 changes,
 * change this list in the same commit.
 */

interface Party {
  name: string;
  /** What the party does for SourceLens, and the region when the record names one. */
  role: readonly string[];
  /** When the party receives anything. */
  when?: string;
  receives: string;
  terms?: string;
  afterDeletion?: string;
}

interface PartyGroup {
  title: string;
  parties: readonly Party[];
}

const FREE_FALLBACK = "Only if you allow free providers, or for the sample documents.";

const GROUPS: readonly PartyGroup[] = [
  {
    title: "Storage, hosting and search",
    parties: [
      {
        name: "Supabase",
        role: ["Database, file storage and sign-in", "Tokyo (ap-northeast-1)"],
        receives:
          "Your files and their extracted text, passages and embeddings, your conversations and your account.",
        terms:
          "Free plan: no backups are taken. API and database logs are kept for 1 day. SourceLens never puts document text or questions in URLs.",
        afterDeletion: "Nothing, once the purge completes.",
      },
      {
        name: "Vercel",
        role: ["Hosting for the web app and the API", "Tokyo (hnd1)"],
        receives: "Everything the API processes, in memory only, and the pages you load.",
        terms:
          "Runtime logs are kept for a limited time set by Vercel’s plan. SourceLens writes no document text, questions or answers to its logs.",
        afterDeletion: "Nothing. It stores none of your data.",
      },
      {
        name: "Cloudflare Workers AI",
        role: ["Turns passages and searches into vectors"],
        receives: "Every passage when a document is indexed, and the text of every search.",
        terms: "Keeps none of these requests and does not train on them.",
        afterDeletion: "Nothing. It stores none of your data.",
      },
    ],
  },
  {
    title: "AI models",
    parties: [
      {
        name: "OpenRouter",
        role: ["Routes requests to the models that plan, write and check answers"],
        when: "For every question while the paid quota lasts, and for a document’s brief.",
        receives:
          "Your question, recent turns of the conversation, the passages selected to answer it, and draft sentences for the judge. For a brief, a sample of the document’s passages.",
        terms:
          "No prompt logging and no training; requests are screened in transit for child sexual abuse material. OpenRouter passes each request to a company that hosts the model: OpenAI, Microsoft Azure or Google Vertex. Some keep nothing. Others may keep requests to detect abuse, and Google keeps prompts its safety checks flag for up to 90 days.",
        afterDeletion: "Requests a host kept to detect abuse stay with that host.",
      },
      {
        name: "OpenRouter free models",
        role: ["A free fallback"],
        when: FREE_FALLBACK,
        receives:
          "Your question, recent turns of the conversation, the passages selected to answer it, and draft sentences for the judge.",
        terms:
          "Served by Google Vertex, which does not train on it and keeps prompts its safety checks flag for up to 90 days.",
        afterDeletion: "Requests the host kept to detect abuse stay with it.",
      },
      {
        name: "Groq",
        role: ["A free fallback"],
        when: FREE_FALLBACK,
        receives:
          "Your question, recent turns of the conversation (only with your permission), shortened passages and draft sentences.",
        terms:
          "No training. Requests may be logged for up to 30 days for reliability and abuse checks.",
        afterDeletion: "Those logs, until they expire.",
      },
      {
        name: "Google Gemini API, free tier",
        role: ["A free fallback", "YouTube transcripts"],
        when: "Only with its own separate permission, or for the sample documents once you have confirmed you are 18 or older. Adding a YouTube video needs the same permission. Offered only in some countries, never in the EEA, Switzerland or the UK.",
        receives:
          "Your question and the document excerpts used to answer it. For a YouTube video you add, the video’s public link: Gemini watches the video and writes the transcript.",
        terms:
          "Google may use it to improve its products, and human reviewers may read it. Abuse-monitoring logs are kept for 55 days.",
        afterDeletion:
          "Everything sent. Google’s licence to use it survives deletion in SourceLens.",
      },
    ],
  },
  {
    title: "Signing in",
    parties: [
      {
        name: "Cloudflare Turnstile",
        role: ["Bot check"],
        when: "When you try SourceLens as a guest.",
        receives: "A bot-check token. No document data.",
      },
      {
        name: "Google",
        role: ["Sign-in"],
        when: "When you continue with Google.",
        receives: "The sign-in request. No document data.",
      },
    ],
  },
];

function Fact({ term, children }: { term: string; children: string }) {
  return (
    <div className="grid gap-1 sm:grid-cols-[10rem_minmax(0,1fr)] sm:gap-4">
      <dt className="pt-0.5 type-label text-muted-foreground">{term}</dt>
      <dd className="max-w-measure type-ui text-foreground">{children}</dd>
    </div>
  );
}

/** The parties, grouped, each with what it receives, its terms and what deleting cannot undo. */
export function PrivacyParties({ className }: { className?: string }) {
  return (
    <div className={cn("flex flex-col gap-12", className)}>
      {GROUPS.map((group) => (
        <div key={group.title}>
          <h3 className="type-title text-foreground">{group.title}</h3>
          <ul className="mt-3 flex flex-col gap-3">
            {group.parties.map((party) => (
              <li
                key={party.name}
                className="grid gap-4 rounded-2xl border border-border bg-card p-5 lg:grid-cols-12"
              >
                <div className="lg:col-span-4">
                  <h4 className="type-ui font-medium text-foreground">{party.name}</h4>
                  <MonoMeta className="mt-1" items={[...party.role]} />
                  {party.when && (
                    <p className="mt-2 max-w-measure type-ui-sm text-muted-foreground">
                      {party.when}
                    </p>
                  )}
                </div>
                <dl className="flex flex-col gap-3 lg:col-span-8">
                  <Fact term="Receives">{party.receives}</Fact>
                  {party.terms && <Fact term="Terms">{party.terms}</Fact>}
                  {party.afterDeletion && (
                    <Fact term="Left after you delete">{party.afterDeletion}</Fact>
                  )}
                </dl>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
