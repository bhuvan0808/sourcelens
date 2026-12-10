"use client";

import { usePDFPageNumber, usePdf } from "@anaralabs/lector";
import type { Rect } from "@sourcelens/shared";
import { motion, useInView, useReducedMotion } from "motion/react";
import { createContext, useContext, useEffect, useRef, useState } from "react";

import { citationNumberFromKey } from "@/components/workspace/document-status";
import type { JumpTarget } from "@/lib/jump";
import { DURATION, EASE } from "@/lib/motion";

/** A citation jump. A new nonce means "jump again", even to the same target. */
export interface JumpRequest {
  target: JumpTarget;
  nonce: number;
}

interface HighlightState {
  /** The pinned highlight, only when it belongs to the version on screen. */
  request: JumpRequest | null;
  /** Jumps whose sweep has played, so a page that scrolls back into view does not replay it. */
  played: Set<string>;
}

export const HighlightContext = createContext<HighlightState>({
  request: null,
  played: new Set(),
});

/**
 * The pinned citation on one page (DESIGN.md section 11): the coral highlighter (`mark`) over each
 * cited line, a 2 px coral rule down the left edge of the block and a coral chip carrying the
 * citation number in night text. The rule and chip make it visible to someone who cannot see the
 * tint. Rects are percentages of the page at scale 1, top-left origin, the same box Lector's
 * <Page> lays out, so they line up at every zoom. The lines fade in, one after another; nothing
 * animates a clip-path or a blend mode (DESIGN.md section 9).
 */
export function PageHighlights() {
  const pageNumber = usePDFPageNumber();
  const { request, played } = useContext(HighlightContext);
  const zoom = usePdf((state) => state.zoom);
  if (!request) return null;

  const all = request.target.rects.filter((rect) => rect.w > 0 && rect.h > 0);
  const rects = all.filter((rect) => rect.page === pageNumber);
  if (rects.length === 0) return null;

  const firstPage = Math.min(...all.map((rect) => rect.page));
  const playKey = `${request.target.key}:${request.nonce}`;
  return (
    <HighlightBlock
      key={playKey}
      playKey={playKey}
      played={played}
      rects={rects}
      zoom={zoom}
      lineOffset={all.filter((rect) => rect.page < pageNumber).length}
      flag={pageNumber === firstPage ? citationNumberFromKey(request.target.key) : null}
    />
  );
}

function HighlightBlock({
  playKey,
  played,
  rects,
  zoom,
  lineOffset,
  flag,
}: {
  playKey: string;
  played: Set<string>;
  rects: Rect[];
  zoom: number;
  lineOffset: number;
  flag: number | null;
}) {
  const blockRef = useRef<HTMLDivElement>(null);
  // Any part in view: a passage taller than the reader is centred, so its ends may never show.
  const inView = useInView(blockRef, { once: true, amount: "some" });
  const reduceMotion = useReducedMotion() ?? false;
  // Under reduced motion, or when this sweep already played, the highlight appears at once.
  const [instant] = useState(() => reduceMotion || played.has(playKey));
  const shown = instant || inView;

  useEffect(() => {
    if (shown) played.add(playKey);
  }, [shown, played, playKey]);

  const lines = [...rects].sort((a, b) => a.y - b.y || a.x - b.x);
  const top = Math.min(...lines.map((rect) => rect.y));
  const bottom = Math.max(...lines.map((rect) => rect.y + rect.h));
  const left = Math.min(...lines.map((rect) => rect.x));
  /** Screen pixels at the current zoom: the page box is scaled, the rule and flag are not. */
  const px = (value: number) => `${value / zoom}px`;

  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-1">
      <div
        ref={blockRef}
        className="absolute"
        style={{ left: `${left}%`, top: `${top}%`, width: 1, height: `${bottom - top}%` }}
      />
      {lines.map((rect, index) => (
        <motion.div
          key={`${rect.x}:${rect.y}:${rect.w}`}
          className="highlighter absolute"
          style={{
            left: `${rect.x}%`,
            top: `${rect.y}%`,
            width: `${rect.w}%`,
            height: `${rect.h}%`,
          }}
          initial={instant ? false : { opacity: 0 }}
          animate={shown ? { opacity: 1 } : undefined}
          transition={{
            duration: DURATION.small,
            ease: EASE,
            delay: (lineOffset + index) * DURATION.stagger,
          }}
        />
      ))}
      <motion.div
        className="absolute bg-citation"
        style={{
          left: `calc(${left}% - ${px(6)})`,
          top: `${top}%`,
          width: px(2),
          height: `${bottom - top}%`,
        }}
        initial={instant ? false : { opacity: 0 }}
        animate={shown ? { opacity: 1 } : undefined}
        transition={{ duration: DURATION.small, ease: EASE }}
      />
      {flag !== null && (
        <span
          className="absolute"
          style={{
            right: `calc(${100 - left}% + ${px(4)})`,
            top: `${top}%`,
            transform: `scale(${1 / zoom})`,
            transformOrigin: "100% 0",
          }}
        >
          <motion.span
            className="block rounded-full bg-citation px-1.5 type-meta font-semibold text-citation-foreground"
            initial={instant ? false : { opacity: 0 }}
            animate={shown ? { opacity: 1 } : undefined}
            transition={{ duration: DURATION.small, ease: EASE }}
          >
            {flag}
          </motion.span>
        </span>
      )}
    </div>
  );
}
