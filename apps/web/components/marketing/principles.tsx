import { SectionHeading } from "@/components/common/rule";

/** IMPLEMENTATION.md 2.1, principles 1, 2 and 4, in the landing page's words. */
const PRINCIPLES = [
  {
    title: "No source, no sentence.",
    body: "Every sentence of an answer cites the passage it rests on. A sentence that fails its checks is removed, and the answer says how many were.",
  },
  {
    title: "Code decides, not the model.",
    body: "Whose documents are searched, which version is current, whether a citation is real and whether a number matches its source are all decided in code. Models write and judge sentences; they never make those calls.",
  },
  {
    title: "Say what was not read.",
    body: "Scanned pages, tables read with low confidence and removed statements are reported, never hidden.",
  },
] as const;

export function Principles() {
  return (
    <section aria-labelledby="principles-title">
      <SectionHeading number="01" id="principles-title">
        Three principles
      </SectionHeading>
      <div className="mt-6 grid gap-8 lg:grid-cols-12 lg:gap-12">
        <p className="max-w-measure type-reading text-muted-foreground lg:col-span-4">
          Each one is enforced in code, so it holds whichever model writes the answer.
        </p>
        <ol className="border-b border-rule lg:col-span-8">
          {PRINCIPLES.map((principle, index) => (
            <li
              key={principle.title}
              className="grid grid-cols-[2rem_minmax(0,1fr)] gap-x-4 border-t border-rule py-6"
            >
              <span aria-hidden="true" className="type-title text-muted-foreground">
                {index + 1}
              </span>
              <div className="min-w-0">
                <h3 className="type-title text-foreground">{principle.title}</h3>
                <p className="mt-2 max-w-measure type-reading text-muted-foreground">
                  {principle.body}
                </p>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
