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
import { type ReactNode, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";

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

  useJump(request);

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
 * nonce runs it again. Two frames' wait lets a panel that just became visible report its size.
 */
function useJump(request: JumpRequest | null) {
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
    let second = 0;
    const first = window.requestAnimationFrame(() => {
      second = window.requestAnimationFrame(() => {
        const container = viewportRef.current;
        if (!container || container.clientHeight === 0) return;
        done.current = request.nonce;
        const behavior = reduceMotion ? "auto" : "smooth";
        const rects: HighlightRect[] = request.target.rects
          .filter((rect) => rect.w > 0 && rect.h > 0)
          .map((rect) => ({
            pageNumber: rect.page,
            left: rect.x,
            top: rect.y,
            width: rect.w,
            height: rect.h,
          }));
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
        if (!scrolled) jumpToPage(request.target.page, { align: "start", behavior });
      });
    });
    return () => {
      window.cancelAnimationFrame(first);
      window.cancelAnimationFrame(second);
    };
  }, [request, virtualizer, viewportRef, scrollToHighlightRects, jumpToPage, reduceMotion]);
}

/** "p. 14 / 214" in Geist Mono; type a number and press Enter to go there. */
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
  const [draft, setDraft] = useState<string | null>(null);

  const commit = () => {
    if (draft === null) return;
    const page = Number.parseInt(draft, 10);
    setDraft(null);
    if (Number.isInteger(page) && page >= 1 && page <= total && page !== current) onGo(page);
  };

  return (
    <div className="flex items-center gap-1 px-1 type-meta text-muted-foreground">
      <label htmlFor={id}>
        <span aria-hidden="true">p.</span>
        <span className="sr-only">Page</span>
      </label>
      <input
        id={id}
        inputMode="numeric"
        autoComplete="off"
        value={draft ?? String(current)}
        onFocus={(event) => {
          setDraft(String(current));
          event.currentTarget.select();
        }}
        onChange={(event) => setDraft(event.target.value.replace(/\D/g, "").slice(0, 5))}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            commit();
          } else if (event.key === "Escape") {
            event.preventDefault();
            setDraft(null);
          }
        }}
        aria-describedby={`${id}-total`}
        className="h-7 w-11 border border-input bg-surface text-center type-meta text-foreground focus-ring-inset pointer-coarse:h-9"
      />
      <span id={`${id}-total`}>
        <span aria-hidden="true">/ </span>
        <span className="sr-only">of </span>
        {total}
      </span>
    </div>
  );
}
