"use client";

import "@/components/workspace/reader/text-layer.css";

import {
  CanvasLayer,
  type HighlightRect,
  Page,
  Pages,
  Root,
  TextLayer,
  usePdf,
  usePdfJump,
} from "@anaralabs/lector";
import {
  ChevronDownIcon,
  ChevronUpIcon,
  MinusIcon,
  MoveHorizontalIcon,
  PlusIcon,
} from "lucide-react";
import { useReducedMotion } from "motion/react";
import {
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";

import { Separator } from "@/components/ui/separator";
import {
  HighlightContext,
  type JumpRequest,
  PageHighlights,
} from "@/components/workspace/reader/page-highlights";
import { pdfDocumentOptions } from "@/components/workspace/reader/pdfjs";
import {
  isTextField,
  ReaderBar,
  ReaderSkeleton,
  ToolButton,
} from "@/components/workspace/reader/reader-bar";

/** If pdf.js has not opened the file by then, the worker most likely failed to start. */
const LOAD_TIMEOUT_MS = 20_000;
const ZOOM_STEP = 1.2;
const ZOOM_OPTIONS = { minZoom: 0.5, maxZoom: 3 };
/** The canvas well's padding above the first page (Tailwind py-6). */
const WELL_PADDING_PX = 24;
/** How often a citation jump looks at the reader while it settles. */
const JUMP_POLL_MS = 60;
/** Looks in a row without a change before the layout, or the scroll position, counts as settled. */
const JUMP_SETTLED_POLLS = 3;
/** A smooth scroll gets this long to start before its position is judged. */
const JUMP_SMOOTH_GRACE_MS = 300;
/** A jump stops correcting itself this long after the reader came into view. */
const JUMP_DEADLINE_MS = 5_000;
/** Two scroll positions this close are the same place. */
const JUMP_TOLERANCE_PX = 2;

/** Thrown to the caller when pdf.js never answered. */
export class ViewerTimeoutError extends Error {
  constructor() {
    super("The PDF viewer did not start in time.");
    this.name = "ViewerTimeoutError";
  }
}

export interface PdfViewerProps {
  /** The PDF bytes. The viewer works on a copy, so the cached download stays whole. */
  data: ArrayBuffer;
  /** The pinned jump, only when it belongs to these bytes' version. */
  request: JumpRequest | null;
  /** Names the scrolling page view for assistive technology. */
  label: string;
  toolbarStart?: ReactNode;
  /** Lines under the bar: version changes, the earlier-version notice, coverage warnings. */
  notices?: ReactNode;
  onLoadError: (error: unknown) => void;
}

/**
 * The PDF pane: Lector's Root, Pages, Page, CanvasLayer and TextLayer, with our highlight layer,
 * a toolbar (page, zoom, shortcuts shown with Kbd) and the citation jump. Load it with
 * `next/dynamic` and `ssr: false`: pdf.js needs the browser.
 */
export default function PdfViewer({
  data,
  request,
  label,
  toolbarStart,
  notices,
  onLoadError,
}: PdfViewerProps) {
  // pdf.js transfers the bytes it is given to its worker, which empties that buffer.
  const source = useMemo(() => new Uint8Array(data.slice(0)), [data]);
  const documentOptions = useMemo(() => pdfDocumentOptions(), []);
  const [played] = useState(() => new Set<string>());
  const highlight = useMemo(() => ({ request, played }), [request, played]);

  const onLoadErrorRef = useRef(onLoadError);
  useEffect(() => {
    onLoadErrorRef.current = onLoadError;
  });

  const timer = useRef<number | null>(null);
  const clearTimer = useCallback(() => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: restart the watchdog for every new source.
  useEffect(() => {
    timer.current = window.setTimeout(() => {
      timer.current = null;
      onLoadErrorRef.current(new ViewerTimeoutError());
    }, LOAD_TIMEOUT_MS);
    return clearTimer;
  }, [source, clearTimer]);

  const handleError = useCallback(
    ({ error }: { error: unknown }) => {
      clearTimer();
      onLoadErrorRef.current(error);
    },
    [clearTimer],
  );

  return (
    <Root
      source={source}
      documentOptions={documentOptions}
      isZoomFitWidth
      zoomOptions={ZOOM_OPTIONS}
      onDocumentLoad={clearTimer}
      onError={handleError}
      loader={<ReaderSkeleton label="Opening the PDF" start={toolbarStart} />}
      className="flex h-full min-h-0 flex-col"
    >
      <HighlightContext.Provider value={highlight}>
        <ReaderSurface
          label={label}
          toolbarStart={toolbarStart}
          notices={notices}
          request={request}
        />
      </HighlightContext.Provider>
    </Root>
  );
}

function ReaderSurface({
  label,
  toolbarStart,
  notices,
  request,
}: {
  label: string;
  toolbarStart?: ReactNode;
  notices?: ReactNode;
  request: JumpRequest | null;
}) {
  const zoom = usePdf((state) => state.zoom);
  const updateZoom = usePdf((state) => state.updateZoom);
  const currentPage = usePdf((state) => state.currentPage);
  const numPages = usePdf((state) => state.pdfDocumentProxy.numPages);
  const viewports = usePdf((state) => state.viewports);
  const viewportRef = usePdf((state) => state.viewportRef);
  const { jumpToPage } = usePdfJump();
  const reduceMotion = useReducedMotion() ?? false;
  const surfaceRef = useRef<HTMLDivElement>(null);

  useJump(request, surfaceRef);

  const zoomBy = useCallback(
    (factor: number) => updateZoom((value) => Math.round(value * factor * 100) / 100),
    [updateZoom],
  );

  /** Fit the widest page to the well, inside its padding, and keep fitting as it resizes. */
  const fitWidth = useCallback(() => {
    const container = viewportRef.current;
    if (!container) return;
    const style = window.getComputedStyle(container);
    const width =
      container.clientWidth -
      Number.parseFloat(style.paddingLeft) -
      Number.parseFloat(style.paddingRight);
    const widest = Math.max(0, ...viewports.map((viewport) => viewport.width));
    if (width > 0 && widest > 0) updateZoom(width / widest, true);
  }, [viewportRef, viewports, updateZoom]);

  const goToPage = useCallback(
    (page: number) => {
      const target = Math.min(Math.max(1, page), numPages);
      jumpToPage(target, { align: "start", behavior: reduceMotion ? "auto" : "smooth" });
    },
    [jumpToPage, numPages, reduceMotion],
  );

  // Shortcuts while focus is inside the reader, never while typing.
  useEffect(() => {
    const surface = surfaceRef.current;
    if (!surface) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
      if (isTextField(event.target)) return;
      switch (event.key) {
        case "+":
        case "=":
          zoomBy(ZOOM_STEP);
          break;
        case "-":
        case "_":
          zoomBy(1 / ZOOM_STEP);
          break;
        case "0":
          fitWidth();
          break;
        case "n":
        case "N":
          goToPage(currentPage + 1);
          break;
        case "p":
        case "P":
          goToPage(currentPage - 1);
          break;
        default:
          return;
      }
      event.preventDefault();
    };
    surface.addEventListener("keydown", onKeyDown);
    return () => surface.removeEventListener("keydown", onKeyDown);
  }, [zoomBy, fitWidth, goToPage, currentPage]);

  const controls = (
    <>
      <span className="hidden sm:contents">
        <ToolButton
          label="Previous page"
          shortcut="P"
          onClick={() => goToPage(currentPage - 1)}
          disabled={currentPage <= 1}
        >
          <ChevronUpIcon aria-hidden="true" />
        </ToolButton>
      </span>
      <PageField current={currentPage} total={numPages} onGo={goToPage} />
      <span className="hidden sm:contents">
        <ToolButton
          label="Next page"
          shortcut="N"
          onClick={() => goToPage(currentPage + 1)}
          disabled={currentPage >= numPages}
        >
          <ChevronDownIcon aria-hidden="true" />
        </ToolButton>
      </span>
      <Separator
        orientation="vertical"
        className="mx-1 data-vertical:h-5 data-vertical:self-center"
      />
      <ToolButton
        label="Zoom out"
        shortcut="-"
        onClick={() => zoomBy(1 / ZOOM_STEP)}
        disabled={zoom <= ZOOM_OPTIONS.minZoom}
      >
        <MinusIcon aria-hidden="true" />
      </ToolButton>
      <span className="hidden w-11 text-center type-meta text-muted-foreground sm:inline">
        {Math.round(zoom * 100)}%
      </span>
      <ToolButton
        label="Zoom in"
        shortcut="+"
        onClick={() => zoomBy(ZOOM_STEP)}
        disabled={zoom >= ZOOM_OPTIONS.maxZoom}
      >
        <PlusIcon aria-hidden="true" />
      </ToolButton>
      <ToolButton label="Fit to width" shortcut="0" onClick={fitWidth}>
        <MoveHorizontalIcon aria-hidden="true" />
      </ToolButton>
    </>
  );

  return (
    <div ref={surfaceRef} className="flex min-h-0 flex-1 flex-col">
      <ReaderBar start={toolbarStart} end={controls} />
      {notices}
      <div className="min-h-0 flex-1">
        <Pages
          role="region"
          aria-label={label}
          gap={16}
          className="sl-pdf-pages bg-canvas px-4 py-6 focus-ring-inset"
        >
          <Page className="shadow-page">
            <CanvasLayer />
            <TextLayer />
            <PageHighlights />
          </Page>
        </Pages>
      </div>
    </div>
  );
}

/**
 * The citation jump (DESIGN.md 7.2): scroll so the cited block is centred, then the highlight
 * sweeps in (page-highlights.tsx). Instant under reduced motion. Each request runs once; a new
 * nonce runs it again.
 *
 * The jump checks that it arrived. Below 1024 px the reader is hidden (`display: none`) while the
 * chat shows; a tap on a citation shows it, the bar grows a "Back to chat" row and Lector fits
 * the zoom again, all of which move the pages after the scroll was asked for. So the jump:
 * 1. waits until the reader is visible and measured, and, if it has only just appeared, until its
 *    layout has stopped changing;
 * 2. scrolls (smoothly unless motion is reduced);
 * 3. once the layout and the position are still, asks for the same place again, instantly. If
 *    that moves the pages, the first scroll was cut short or aimed at a stale layout, and step 3
 *    repeats; if nothing moves, the reader is where the citation is.
 * It gives up after JUMP_DEADLINE_MS, and at once when the person scrolls, taps or types in the
 * reader: from then on the reader is theirs.
 */
function useJump(request: JumpRequest | null, surfaceRef: RefObject<HTMLElement | null>) {
  const virtualizer = usePdf((state) => state.virtualizer);
  const viewportRef = usePdf((state) => state.viewportRef);
  const zoom = usePdf((state) => state.zoom);
  const { scrollToHighlightRects, jumpToPage } = usePdfJump();
  const reduceMotion = useReducedMotion() ?? false;
  const done = useRef<number | null>(null);
  const zoomRef = useRef(zoom);
  useEffect(() => {
    zoomRef.current = zoom;
  }, [zoom]);

  useEffect(() => {
    if (!request || !virtualizer || done.current === request.nonce) return;
    const nonce = request.nonce;
    const page = request.target.page;
    const rects: HighlightRect[] = request.target.rects
      .filter((rect) => rect.w > 0 && rect.h > 0)
      .map((rect) => ({
        pageNumber: rect.page,
        left: rect.x,
        top: rect.y,
        width: rect.w,
        height: rect.h,
      }));

    /** Visible, and measured by the virtualizer (its box is 0 by 0 while the reader is hidden). */
    const measured = (): HTMLDivElement | null => {
      const container = viewportRef.current;
      if (!container || container.clientHeight === 0) return null;
      return (virtualizer.scrollRect?.height ?? 0) > 0 ? container : null;
    };

    // A reader that has only just appeared settles first; one already on screen scrolls after
    // two frames, as it always did.
    let appeared = measured() === null;
    let visibleSince: number | null = null;
    let scrolls = 0;
    let scrolledAt = 0;
    let signature = "";
    let settled = 0;
    let lastTop = Number.NaN;
    let still = 0;
    /** Where the pages were when the same place was asked for again, or null. */
    let verifyFrom: number | null = null;
    let timer = 0;
    let firstFrame = 0;
    let secondFrame = 0;
    let finished = false;

    const scroll = (behavior: "auto" | "smooth") => {
      // Lector measures in unscaled page units; the well's top padding is in screen pixels.
      const scrolled =
        rects.length > 0 &&
        scrollToHighlightRects(
          rects,
          "percent",
          "center",
          WELL_PADDING_PX / zoomRef.current,
          behavior,
        );
      if (!scrolled) jumpToPage(page, { align: "start", behavior });
      scrolls += 1;
      scrolledAt = performance.now();
    };

    const surface = surfaceRef.current;
    const stop = () => {
      finished = true;
      window.clearTimeout(timer);
      window.cancelAnimationFrame(firstFrame);
      window.cancelAnimationFrame(secondFrame);
      surface?.removeEventListener("wheel", finish);
      surface?.removeEventListener("touchstart", finish);
      surface?.removeEventListener("pointerdown", finish);
      surface?.removeEventListener("keydown", finish);
    };
    function finish() {
      done.current = nonce;
      stop();
    }
    const again = () => {
      if (!finished) timer = window.setTimeout(step, JUMP_POLL_MS);
    };

    function step() {
      if (finished) return;
      const container = measured();
      if (!container) {
        // Hidden (another tab of the small-screen layout shows): wait, with no deadline.
        appeared = true;
        signature = "";
        settled = 0;
        again();
        return;
      }
      const now = performance.now();
      visibleSince ??= now;
      if (now - visibleSince > JUMP_DEADLINE_MS) {
        finish();
        return;
      }

      const next = `${zoomRef.current}:${container.clientWidth}:${container.clientHeight}:${container.scrollHeight}`;
      settled = next === signature ? settled + 1 : 0;
      signature = next;
      const top = container.scrollTop;
      still = Math.abs(top - lastTop) <= JUMP_TOLERANCE_PX ? still + 1 : 0;
      lastTop = top;

      if (scrolls === 0) {
        if (!appeared || settled >= JUMP_SETTLED_POLLS) {
          scroll(reduceMotion ? "auto" : "smooth");
        }
        again();
        return;
      }

      if (verifyFrom !== null) {
        // The look after asking again: nothing moved, so the reader is in place.
        if (Math.abs(top - verifyFrom) <= JUMP_TOLERANCE_PX && settled > 0) {
          finish();
          return;
        }
        verifyFrom = null;
        again();
        return;
      }

      const quiet =
        settled >= JUMP_SETTLED_POLLS &&
        still >= JUMP_SETTLED_POLLS &&
        now - scrolledAt >= JUMP_SMOOTH_GRACE_MS;
      if (quiet) {
        verifyFrom = top;
        scroll("auto");
      }
      again();
    }

    surface?.addEventListener("wheel", finish, { passive: true });
    surface?.addEventListener("touchstart", finish, { passive: true });
    surface?.addEventListener("pointerdown", finish, { passive: true });
    surface?.addEventListener("keydown", finish);
    firstFrame = window.requestAnimationFrame(() => {
      secondFrame = window.requestAnimationFrame(step);
    });
    return stop;
  }, [
    request,
    virtualizer,
    viewportRef,
    surfaceRef,
    scrollToHighlightRects,
    jumpToPage,
    reduceMotion,
  ]);
}

/**
 * "p. 14 / 214" in Geist Mono; type a number and press Enter to go there. While the field has
 * focus and nothing is being typed, its number stays selected, so the next digits replace it. A
 * number the document does not have stays in the field, and a note under it says which pages
 * there are.
 */
function PageField({
  current,
  total,
  onGo,
}: {
  current: number;
  total: number;
  onGo: (page: number) => void;
}) {
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  /** What is being typed; null shows the page on screen. */
  const [draft, setDraft] = useState<string | null>(null);
  /** Enter was pressed on a number the document does not have. */
  const [outOfRange, setOutOfRange] = useState(false);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reselect whenever the number shown changes.
  useEffect(() => {
    const input = inputRef.current;
    if (input && draft === null && window.document.activeElement === input) input.select();
  }, [current, draft]);

  const commit = (byEnter: boolean) => {
    if (draft === null) return;
    const page = Number.parseInt(draft, 10);
    const valid = Number.isInteger(page) && page >= 1 && page <= total;
    if (!valid && byEnter && draft !== "") {
      // Keep what was typed, selected, and say which pages there are.
      setOutOfRange(true);
      inputRef.current?.select();
      return;
    }
    setOutOfRange(false);
    setDraft(null);
    if (valid && page !== current) onGo(page);
  };

  return (
    <div className="relative flex items-center gap-1 px-1 type-meta text-muted-foreground">
      <label htmlFor={id}>
        <span aria-hidden="true">p.</span>
        <span className="sr-only">Page</span>
      </label>
      <input
        ref={inputRef}
        id={id}
        name="page"
        inputMode="numeric"
        autoComplete="off"
        value={draft ?? String(current)}
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => {
          setOutOfRange(false);
          setDraft(event.target.value.replace(/\D/g, "").slice(0, 5));
        }}
        onBlur={() => commit(false)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            commit(true);
          } else if (event.key === "Escape") {
            event.preventDefault();
            setOutOfRange(false);
            setDraft(null);
          }
        }}
        aria-invalid={outOfRange ? true : undefined}
        aria-describedby={outOfRange ? `${id}-total ${id}-range` : `${id}-total`}
        className="h-7 w-11 border border-input bg-surface text-center type-meta text-foreground focus-ring-inset pointer-coarse:h-9 pointer-coarse:text-base"
      />
      <span id={`${id}-total`}>
        <span aria-hidden="true">/ </span>
        <span className="sr-only">of </span>
        {total}
      </span>
      <span
        id={`${id}-range`}
        role="status"
        className="absolute top-full right-0 z-10 mt-1.5 rounded-md border border-border bg-popover px-2 py-1 whitespace-nowrap text-foreground shadow-card empty:hidden"
      >
        {outOfRange
          ? total === 1
            ? "This document has one page."
            : `Enter a page from 1 to ${total}.`
          : null}
      </span>
    </div>
  );
}
