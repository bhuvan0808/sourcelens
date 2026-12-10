"use client";

import { cn } from "cn";
import { CircleCheckIcon } from "lucide-react";
import { motion, useInView, useReducedMotionConfig } from "motion/react";
import { type ReactNode, useCallback, useEffect, useId, useRef, useState } from "react";

import { MonoMeta } from "@/components/common/mono-meta";
import { pageList, pluralize } from "@/lib/format";
import { DURATION, EASE } from "@/lib/motion";

/*
 * The landing page's one standout moment (DESIGN.md 7.3, IMPLEMENTATION.md 14.2): a typeset
 * answer beside the page it cites. When the proof scrolls into view, citations 1, 2 and 3 take
 * their turn: the numeral is washed, a thin connector runs to the cited line and a highlighter
 * stroke sweeps across it. Then it stops. Pointing at, focusing or selecting a numeral replays its
 * own link. With reduced motion the proof is drawn in its finished state and nothing moves.
 *
 * The content is fictional and static, written by hand to be true to the page: every number in
 * the answer appears in the line it cites, as the numeric guard requires of real answers.
 */

type Cite = 1 | 2 | 3;
const CITES: readonly Cite[] = [1, 2, 3];

const DOCUMENT_TITLE = "Supplier Agreement";
const VERSION_NO = 2;
const PAGE_NO = 4;
const QUESTION = "When is a £30,000 invoice due, and what happens if we pay late?";

/** One sentence per paragraph, so each numeral ends its line and the connector crosses no words. */
const ANSWER: readonly { n: Cite; text: string }[] = [
  { n: 1, text: "Invoices from £10,001 to £50,000 are due within 45 days." },
  { n: 2, text: "The period runs from the day the invoice is received." },
  { n: 3, text: "Overdue amounts carry interest at 1.5% a month until they are paid." },
];

/** The stored passage text each citation quotes. A table row is stored with its headers. */
const QUOTES: Record<Cite, string> = {
  1: "Invoice value: £10,001 to £50,000; Payment period: 45 days; Early payment: 1% within 10 days",
  2: "Payment periods run from the day an invoice is received.",
  3: "Overdue amounts carry interest at 1.5% per month until paid.",
};

// ---------- Timing (DESIGN.md 7.1 and 7.3) ----------
// The stroke uses the 300 ms citation sweep (DURATION.sweep), as the landing brief and DESIGN.md
// 7.1 ask, rather than the 600 ms that DESIGN.md 7.3 lists for this moment.

/** The first numeral lights up this long after the page is in view. */
const START_DELAY_MS = 400;
/** The connector draws in 500 ms during the opening sequence, then in the sweep time on demand. */
const CONNECTOR_INTRO_S = 0.5;
/** Pause between one citation finishing and the next starting. */
const STEP_PAUSE_MS = 900;
const STEP_MS = (CONNECTOR_INTRO_S + DURATION.sweep) * 1000 + STEP_PAUSE_MS;
/** Pointer enter, focus and click arrive together on one tap: replay once, not three times. */
const REPLAY_GUARD_MS = 500;

const HIDDEN = "inset(0% 100% 0% 0%)";
const SHOWN = "inset(0% 0% 0% 0%)";

// ---------- Geometry ----------

/** Flag side and the gap between the cited text block and the 2 px indigo rule, in px. */
const FLAG_SIZE = 16;
const RULE_GAP = 6;
/** The columns count as side by side (connector shown) when this much space separates them. */
const MIN_GUTTER = 24;

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Point {
  x: number;
  y: number;
}

/** A connector from a numeral to its flag, in the figure's coordinates. */
interface Link {
  start: Point;
  /** Right edge of the answer column: the path bends only in the gutter beyond it. */
  columnEdge: number;
  /** Left edge of the page well. */
  wellEdge: number;
  end: Point;
}

interface Geometry {
  /** Line boxes of each cited passage, relative to the page sheet. */
  boxes: Record<Cite, Box[]>;
  /** Left edge of the indigo rule, relative to the page sheet, in the left margin. */
  ruleX: number;
  /** Null when the answer and the page are stacked; the connector is then left out. */
  links: Record<Cite, Link> | null;
}

interface Elements {
  figure: HTMLElement | null;
  answer: HTMLElement | null;
  well: HTMLElement | null;
  sheet: HTMLElement | null;
  text: HTMLElement | null;
  cites: Partial<Record<Cite, HTMLElement>>;
  numerals: Partial<Record<Cite, HTMLButtonElement>>;
}

/** One box per rendered line, merged and sorted top to bottom, relative to `origin`. */
function lineBoxes(element: HTMLElement, origin: DOMRect): Box[] {
  const rects =
    element instanceof HTMLTableRowElement
      ? [element.getBoundingClientRect()]
      : Array.from(element.getClientRects());
  const lines: Box[] = [];
  for (const rect of rects) {
    if (rect.width < 1 || rect.height < 1) continue;
    const box = {
      x: rect.left - origin.left,
      y: rect.top - origin.top,
      w: rect.width,
      h: rect.height,
    };
    const line = lines.find((l) => Math.abs(l.y + l.h / 2 - (box.y + box.h / 2)) < 3);
    if (!line) {
      lines.push(box);
      continue;
    }
    const right = Math.max(line.x + line.w, box.x + box.w);
    const bottom = Math.max(line.y + line.h, box.y + box.h);
    line.x = Math.min(line.x, box.x);
    line.y = Math.min(line.y, box.y);
    line.w = right - line.x;
    line.h = bottom - line.y;
  }
  return lines.sort((a, b) => a.y - b.y);
}

function measure(el: Elements): Geometry | null {
  const { figure, answer, well, sheet, text } = el;
  if (!figure || !answer || !well || !sheet || !text) return null;
  const figureRect = figure.getBoundingClientRect();
  const sheetRect = sheet.getBoundingClientRect();
  const textRect = text.getBoundingClientRect();
  const answerRect = answer.getBoundingClientRect();
  const wellRect = well.getBoundingClientRect();

  const ruleX = textRect.left - sheetRect.left - RULE_GAP - 2;
  const boxes = {} as Record<Cite, Box[]>;
  for (const n of CITES) {
    const cited = el.cites[n];
    if (!cited) return null;
    const lines = lineBoxes(cited, sheetRect);
    if (lines.length === 0) return null;
    boxes[n] = lines;
  }

  let links: Record<Cite, Link> | null = null;
  if (wellRect.left - answerRect.right >= MIN_GUTTER) {
    links = {} as Record<Cite, Link>;
    for (const n of CITES) {
      const numeral = el.numerals[n];
      if (!numeral) return null;
      const r = numeral.getBoundingClientRect();
      const first = boxes[n][0];
      links[n] = {
        start: { x: r.right - figureRect.left + 3, y: r.top + r.height / 2 - figureRect.top },
        columnEdge: answerRect.right - figureRect.left,
        wellEdge: wellRect.left - figureRect.left,
        end: {
          x: sheetRect.left - figureRect.left + ruleX - FLAG_SIZE,
          y: sheetRect.top - figureRect.top + first.y + first.h / 2,
        },
      };
    }
  }

  return { boxes, ruleX, links };
}

// ---------- Marks ----------

interface Play {
  n: Cite;
  /** Increments on every play, so a replay remounts the marks and runs again. */
  key: number;
  mode: "intro" | "point";
}

/** The highlighter: coral at 35%, multiplied, with a slightly uneven hand-drawn edge. */
function MarkerStroke() {
  return (
    <svg
      viewBox="0 0 200 20"
      preserveAspectRatio="none"
      aria-hidden="true"
      focusable="false"
      className="block size-full fill-mark"
    >
      <path d="M2 3.6C38 2.1 74 4.3 112 2.9S170 2.2 198.4 3.3L199.2 16.6C165 18.3 128 16.2 92 17.5S30 17.1 0.8 16.9Z" />
    </svg>
  );
}

/**
 * The cited lines on the page: one stroke per line swept left to right (40 ms apart), a 2 px
 * indigo rule down the block's left edge and a numbered indigo flag in the margin. The rule and
 * flag are what make the mark visible to someone who cannot see the tint (DESIGN.md 5).
 */
function PageMark({
  n,
  geometry,
  animate,
  delay,
}: {
  n: Cite;
  geometry: Geometry;
  animate: boolean;
  delay: number;
}) {
  const boxes = geometry.boxes[n];
  const first = boxes[0];
  const last = boxes[boxes.length - 1];
  const fade = {
    initial: animate ? { opacity: 0 } : false,
    animate: { opacity: 1 },
    transition: { duration: DURATION.small, ease: EASE, delay },
  } as const;

  return (
    <>
      {boxes.map((box, index) => (
        <motion.div
          // biome-ignore lint/suspicious/noArrayIndexKey: line boxes are positional and remeasured together.
          key={index}
          aria-hidden="true"
          className="pointer-events-none absolute mix-blend-multiply"
          style={{ left: box.x - 2, top: box.y - 1, width: box.w + 4, height: box.h + 2 }}
          initial={animate ? { clipPath: HIDDEN } : false}
          animate={{ clipPath: SHOWN }}
          transition={{
            duration: DURATION.sweep,
            ease: EASE,
            delay: delay + index * DURATION.stagger,
          }}
        >
          <MarkerStroke />
        </motion.div>
      ))}
      <motion.div
        aria-hidden="true"
        className="pointer-events-none absolute w-0.5 bg-indigo"
        style={{ left: geometry.ruleX, top: first.y - 1, height: last.y + last.h - first.y + 2 }}
        {...fade}
      />
      <motion.span
        aria-hidden="true"
        className="pointer-events-none absolute flex items-center justify-center bg-indigo type-cite text-primary-foreground"
        style={{
          left: geometry.ruleX - FLAG_SIZE,
          top: first.y + first.h / 2 - FLAG_SIZE / 2,
          width: FLAG_SIZE,
          height: FLAG_SIZE,
        }}
        {...fade}
      >
        {n}
      </motion.span>
    </>
  );
}

/**
 * A thin indigo leader from the numeral to its flag. It runs right through the empty end of the
 * numeral's line, bends only in the gutter, then enters the page margin, so it never strikes
 * through words. Drawn with a clip-path sweep (DESIGN.md 7.1: opacity, transform, clip-path only).
 */
function Connector({
  link,
  animate,
  duration,
}: {
  link: Link;
  animate: boolean;
  duration: number;
}) {
  const { start, end } = link;
  const bendFrom = Math.max(link.columnEdge, start.x);
  const bendTo = Math.min(Math.max(link.wellEdge, bendFrom), end.x);
  const middle = (bendFrom + bendTo) / 2;
  const left = start.x;
  const top = Math.min(start.y, end.y) - 2;
  const width = Math.max(end.x - left, 1);
  const height = Math.abs(end.y - start.y) + 4;
  const x = (value: number) => (value - left).toFixed(1);
  const y = (value: number) => (value - top).toFixed(1);
  const path = [
    `M${x(start.x)} ${y(start.y)}`,
    `H${x(bendFrom)}`,
    `C${x(middle)} ${y(start.y)} ${x(middle)} ${y(end.y)} ${x(bendTo)} ${y(end.y)}`,
    `H${x(end.x)}`,
  ].join("");

  return (
    <motion.div
      aria-hidden="true"
      className="pointer-events-none absolute"
      style={{ left, top, width, height }}
      initial={animate ? { clipPath: HIDDEN } : false}
      animate={{ clipPath: SHOWN }}
      transition={{ duration, ease: EASE }}
    >
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        fill="none"
        aria-hidden="true"
        focusable="false"
        className="block"
      >
        <path d={path} className="stroke-indigo" strokeWidth={1.25} />
      </svg>
    </motion.div>
  );
}

// ---------- The page facsimile ----------

/** A numbered clause with a hanging number. `cite` wraps the clause text so it can be measured. */
function Clause({
  no,
  children,
  citeRef,
}: {
  no: string;
  children: ReactNode;
  citeRef?: (element: HTMLElement | null) => void;
}) {
  return (
    <p className="grid grid-cols-[2.5em_minmax(0,1fr)]">
      <span>{no}</span>
      <span>{citeRef ? <span ref={citeRef}>{children}</span> : children}</span>
    </p>
  );
}

// ---------- The proof ----------

export function LiveProof({ className }: { className?: string }) {
  const reduced = useReducedMotionConfig() === true;
  const baseId = useId();
  const captionId = `${baseId}-caption`;
  const quoteId = (n: Cite) => `${baseId}-quote-${n}`;

  const figureRef = useRef<HTMLElement>(null);
  const answerRef = useRef<HTMLDivElement>(null);
  const wellRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const citeRefs = useRef<Partial<Record<Cite, HTMLElement>>>({});
  const numeralRefs = useRef<Partial<Record<Cite, HTMLButtonElement>>>({});

  const [geometry, setGeometry] = useState<Geometry | null>(null);
  const [active, setActive] = useState<Cite | null>(null);
  const [drawn, setDrawn] = useState<readonly Cite[]>([]);
  const [play, setPlay] = useState<Play | null>(null);

  const timers = useRef<number[]>([]);
  const interacted = useRef(false);
  const playCount = useRef(0);
  const lastPlay = useRef<{ n: Cite; at: number } | null>(null);

  const inView = useInView(sheetRef, { once: true, amount: 0.4 });

  // Measure the cited lines and the numerals; again whenever the layout or the fonts change.
  useEffect(() => {
    let frame = 0;
    let cancelled = false;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (cancelled) return;
        setGeometry(
          measure({
            figure: figureRef.current,
            answer: answerRef.current,
            well: wellRef.current,
            sheet: sheetRef.current,
            text: textRef.current,
            cites: citeRefs.current,
            numerals: numeralRefs.current,
          }),
        );
      });
    };
    update();
    const observer = new ResizeObserver(update);
    for (const element of [figureRef.current, answerRef.current, sheetRef.current]) {
      if (element) observer.observe(element);
    }
    document.fonts?.ready.then(update).catch(() => undefined);
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, []);

  const show = useCallback((n: Cite, mode: Play["mode"]) => {
    const now = performance.now();
    const last = lastPlay.current;
    if (mode === "point" && last && last.n === n && now - last.at < REPLAY_GUARD_MS) return;
    lastPlay.current = { n, at: now };
    playCount.current += 1;
    setActive(n);
    setDrawn((current) => (current.includes(n) ? current : [...current, n]));
    setPlay({ n, key: playCount.current, mode });
  }, []);

  /** A person took over: stop the opening sequence and show their citation. */
  const point = useCallback(
    (n: Cite) => {
      interacted.current = true;
      for (const id of timers.current) window.clearTimeout(id);
      timers.current = [];
      show(n, "point");
    },
    [show],
  );

  const select = (n: Cite) => {
    point(n);
    // Stacked on a narrow screen, the cited line can be off screen: bring it into view.
    const cited = citeRefs.current[n];
    if (!cited) return;
    const rect = cited.getBoundingClientRect();
    if (rect.top < 0 || rect.bottom > window.innerHeight) {
      cited.scrollIntoView({ block: "center", behavior: reduced ? "auto" : "smooth" });
    }
  };

  // The opening sequence: 1, 2 and 3 in turn, once, when the page is in view.
  useEffect(() => {
    if (!inView || reduced || interacted.current) return;
    const ids = CITES.map((n, index) =>
      window.setTimeout(
        () => {
          if (!interacted.current) show(n, "intro");
        },
        START_DELAY_MS + index * STEP_MS,
      ),
    );
    timers.current = ids;
    return () => {
      for (const id of ids) window.clearTimeout(id);
    };
  }, [inView, reduced, show]);

  // Reduced motion: the finished state, drawn at once.
  useEffect(() => {
    if (!reduced) return;
    setDrawn(CITES);
    setActive((current) => current ?? CITES[CITES.length - 1]);
  }, [reduced]);

  const animate = (n: Cite) => !reduced && play !== null && play.n === n;
  const connectorDuration = play?.mode === "intro" ? CONNECTOR_INTRO_S : DURATION.sweep;
  // The stroke waits for the connector when there is one to wait for.
  const sweepDelay =
    geometry?.links && play ? (play.mode === "intro" ? CONNECTOR_INTRO_S : DURATION.hover) : 0;
  const activeLink = active && geometry?.links ? geometry.links[active] : null;

  return (
    <figure ref={figureRef} aria-labelledby={captionId} className={cn("relative", className)}>
      <div className="grid gap-10 lg:grid-cols-12 lg:gap-12">
        {/* The answer, set as the product sets it (DESIGN.md 5, "Answer"). */}
        <div ref={answerRef} className="min-w-0 lg:col-span-5">
          <p className="type-label text-muted-foreground">You asked</p>
          <p className="mt-2 type-ui font-medium text-foreground">{QUESTION}</p>

          <div className="mt-6 typeset-answer">
            {ANSWER.map((sentence) => (
              <p key={sentence.n}>
                <span
                  className={cn(
                    "decoration-2 underline-offset-[0.3em]",
                    active === sentence.n && "underline decoration-coral",
                  )}
                >
                  {sentence.text}
                </span>
                <button
                  ref={(element) => {
                    if (element) numeralRefs.current[sentence.n] = element;
                    else delete numeralRefs.current[sentence.n];
                  }}
                  type="button"
                  aria-label={`Source ${sentence.n}: ${DOCUMENT_TITLE}, page ${PAGE_NO}`}
                  aria-describedby={quoteId(sentence.n)}
                  data-active={active === sentence.n || undefined}
                  onPointerEnter={() => point(sentence.n)}
                  onFocus={() => point(sentence.n)}
                  onClick={() => select(sentence.n)}
                  className="relative ml-0.5 inline-flex min-w-[1.4em] cursor-pointer items-center justify-center px-0.5 type-cite text-primary transition-colors after:absolute after:-inset-x-1.5 after:-inset-y-2 after:content-[''] hover:bg-accent data-active:bg-accent"
                >
                  {sentence.n}
                </button>
              </p>
            ))}
          </div>

          <p className="mt-8 type-label text-muted-foreground">Sources</p>
          <ol className="mt-3 border-b border-rule">
            {CITES.map((n) => (
              <li
                key={n}
                className="grid grid-cols-[1.75rem_minmax(0,1fr)] border-t border-rule py-3"
              >
                <span aria-hidden="true" className="pt-px type-meta text-muted-foreground">
                  {n}
                </span>
                <div className="min-w-0">
                  <MonoMeta items={[DOCUMENT_TITLE, `v${VERSION_NO}`, pageList([PAGE_NO])]} />
                  <p id={quoteId(n)} className="mt-1 type-quote text-foreground">
                    “{QUOTES[n]}”
                  </p>
                </div>
              </li>
            ))}
          </ol>

          <p className="mt-3 flex items-start gap-1.5 type-meta text-muted-foreground">
            <CircleCheckIcon aria-hidden="true" className="size-3.5 shrink-0" />
            <span>
              {pluralize(ANSWER.length, "statement")} checked against{" "}
              {pluralize(CITES.length, "passage")} · 0 removed
            </span>
          </p>
        </div>

        {/* The cited page: white on the canvas well, as in the reader. */}
        <div ref={wellRef} className="@container min-w-0 bg-canvas p-4 sm:p-6 lg:col-span-7 lg:p-8">
          <div
            ref={sheetRef}
            className="relative mx-auto aspect-[8.5/11] w-full max-w-xl bg-surface px-[9%] pt-[7%] pb-[6%] shadow-page"
          >
            <p className="sr-only">
              Page {PAGE_NO} of the fictional {DOCUMENT_TITLE}:
            </p>
            {/*
              A facsimile of a PDF page. Its type belongs to the document, not to SourceLens, so it
              scales with the page (like the reader's fit-to-width) instead of using the type scale.
            */}
            <div
              ref={textRef}
              className="font-serif text-[length:clamp(11px,2.7cqi,15px)] leading-[1.5] text-foreground"
            >
              <div className="flex items-baseline justify-between gap-4 border-b border-rule pb-[0.5em] text-[0.8em] text-muted-foreground">
                <span className="italic">{DOCUMENT_TITLE}</span>
                <span>Version {VERSION_NO}</span>
              </div>

              <div className="mt-[1.4em] flex flex-col gap-[0.6em]">
                <Clause no="6.3">
                  Title to the goods passes to the Customer on payment in full.
                </Clause>
                <p className="pt-[0.8em] font-medium">
                  <span className="inline-block w-[2.5em]">7</span>Payment
                </p>
                <Clause no="7.1">The Supplier invoices the Customer monthly in arrears.</Clause>
                <Clause
                  no="7.2"
                  citeRef={(element) => {
                    if (element) citeRefs.current[2] = element;
                  }}
                >
                  Payment periods run from the day an invoice is received.
                </Clause>
                <Clause
                  no="7.3"
                  citeRef={(element) => {
                    if (element) citeRefs.current[3] = element;
                  }}
                >
                  Overdue amounts carry interest at 1.5% per month until paid.
                </Clause>
                <Clause no="7.4">
                  Early-payment discounts apply only if the whole invoice is paid within the stated
                  period.
                </Clause>

                <p className="pt-[0.6em] text-[0.9em] italic">
                  Table 3. Payment periods by invoice value
                </p>
                <table className="w-full border-collapse text-left text-[0.9em]">
                  <thead>
                    <tr className="border-b border-rule-strong">
                      <th scope="col" className="py-[0.3em] pr-[0.8em] font-medium">
                        Invoice value
                      </th>
                      <th scope="col" className="py-[0.3em] pr-[0.8em] font-medium">
                        Payment period
                      </th>
                      <th scope="col" className="py-[0.3em] font-medium">
                        Early payment
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr className="border-b border-rule">
                      <td className="py-[0.3em] pr-[0.8em] align-top">Up to £10,000</td>
                      <td className="py-[0.3em] pr-[0.8em] align-top">30 days</td>
                      <td className="py-[0.3em] align-top">None</td>
                    </tr>
                    <tr
                      ref={(element) => {
                        if (element) citeRefs.current[1] = element;
                      }}
                      className="border-b border-rule"
                    >
                      <td className="py-[0.3em] pr-[0.8em] align-top">£10,001 to £50,000</td>
                      <td className="py-[0.3em] pr-[0.8em] align-top">45 days</td>
                      <td className="py-[0.3em] align-top">1% within 10 days</td>
                    </tr>
                    <tr className="border-b border-rule">
                      <td className="py-[0.3em] pr-[0.8em] align-top">Over £50,000</td>
                      <td className="py-[0.3em] pr-[0.8em] align-top">60 days</td>
                      <td className="py-[0.3em] align-top">2% within 15 days</td>
                    </tr>
                  </tbody>
                </table>

                <Clause no="7.5">
                  The Customer may withhold an amount it disputes in good faith if it gives written
                  notice within 10 days of receiving the invoice.
                </Clause>
              </div>

              <p className="mt-[2.2em] text-center text-[0.8em] text-muted-foreground">{PAGE_NO}</p>
            </div>

            {geometry &&
              drawn.map((n) => (
                <PageMark
                  key={animate(n) && play ? `${n}-${play.key}` : `${n}-still`}
                  n={n}
                  geometry={geometry}
                  animate={animate(n)}
                  delay={animate(n) ? sweepDelay : 0}
                />
              ))}
          </div>
        </div>
      </div>

      {active && activeLink && (
        <Connector
          key={play && play.n === active ? `${active}-${play.key}` : `${active}-still`}
          link={activeLink}
          animate={animate(active)}
          duration={connectorDuration}
        />
      )}

      <figcaption id={captionId} className="mt-6 max-w-measure type-ui-sm text-muted-foreground">
        Select a citation number to see the line it cites. The agreement is fictional, and the
        answer was written by hand to show the format.
      </figcaption>
    </figure>
  );
}
