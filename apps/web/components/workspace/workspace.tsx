"use client";

import { type DocumentDetail, youtubeVideoId } from "@sourcelens/shared";
import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import { cn } from "cn";
import {
  ArrowLeftIcon,
  BookOpenTextIcon,
  FileTextIcon,
  MessageCircleIcon,
  XIcon,
} from "lucide-react";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";

import { ErrorState } from "@/components/common/error-state";
import { StatusLine } from "@/components/common/status-line";
import { ConversationPanel } from "@/components/conversation/conversation-panel";
import { ToolPanel } from "@/components/tools/tool-panel";
import { useToolRuns } from "@/components/tools/use-tool-runs";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { BriefPanel } from "@/components/workspace/brief-panel";
import { hasSeenBrief, markBriefSeen } from "@/components/workspace/brief-seen";
import { useMediaQuery, useOnline } from "@/components/workspace/browser-state";
import { ChatHeader } from "@/components/workspace/chat-header";
import { DocumentHeader } from "@/components/workspace/document-header";
import { documentPhase, isChanging, isUuid } from "@/components/workspace/document-status";
import {
  PANEL_TABS,
  type PanelTab,
  panelTabParam,
  parsePanelTab,
  TOOL_PANEL_TABS,
  takePendingInstruction,
} from "@/components/workspace/panel-tabs";
import type { JumpRequest } from "@/components/workspace/reader/page-highlights";
import { isTextField, ReaderSkeleton } from "@/components/workspace/reader/reader-bar";
import { ReaderPane } from "@/components/workspace/reader/reader-pane";
import {
  parseScope,
  type ScopeSelection,
  scopeDocumentIds,
  scopeParam,
} from "@/components/workspace/scope";
import { ScopeSwitch } from "@/components/workspace/scope-switch";
import { useWorkspaceParams } from "@/components/workspace/use-workspace-params";
import {
  DocumentNotFound,
  FailedState,
  IndexingState,
  NoDocumentOpen,
  NoDocuments,
  OfflineBar,
  SessionExpired,
  StateFrame,
  UnfinishedState,
} from "@/components/workspace/workspace-states";
import { leadingTimestamp } from "@/components/workspace/youtube";
import { YoutubePlayer } from "@/components/workspace/youtube-player";
import { isApiError } from "@/lib/api/client";
import { getDocument, listConversations, listDocuments } from "@/lib/api/endpoints";
import { queryKeys } from "@/lib/api/query-keys";
import type { AskSignal, JumpTarget } from "@/lib/jump";

/** How often a document that is still changing (indexing, deleting, writing its brief) is read again. */
const POLL_MS = 4_000;

/** The right panel: about 420 px by default, never narrower than 340 px or wider than 60 %. */
const PANEL_DEFAULT_PX = 420;
const PANEL_MIN_PX = 340;
const PANEL_MAX_SHARE = "60%";
const VIEWER_MIN_PX = 320;

/** The browser tab reads "<document title> · SourceLens" (the root layout's title template). */
const TITLE_SUFFIX = " · SourceLens";

type MobileView = "document" | "panel";

/** Why the reader closed the document it was showing. */
interface ClosedNotice {
  title: string | null;
  reason: "deleting" | "deleted";
}

/** A document that is still changing, or whose brief is still being written. */
function needsPolling(detail: DocumentDetail): boolean {
  if (isChanging(detail, Date.now())) return true;
  return detail.activeVersion !== null && detail.brief?.status === "pending";
}

function isUnauthorized(error: unknown): boolean {
  return isApiError(error) && error.code === "unauthorized";
}

function closedText(notice: ClosedNotice): string {
  const subject = notice.title ? `“${notice.title}”` : "The document you were reading";
  return notice.reason === "deleting"
    ? `${subject} is being deleted, so it was closed.`
    : `${subject} was deleted, so it was closed.`;
}

/**
 * The workspace (DESIGN.md section 7). The app shell's sidebar lists documents and chats; here
 * are two panes filling the height under the top bar: the document (its header, a YouTube player
 * for videos, the PDF viewer) and, resizable at about 420 px, the right panel with Chat and the
 * tools (Summary, Flashcards, Slides, Writer, Research). Below 1024 px a segmented control
 * switches between Document and the panel. URL state: `doc`, `c`, `scope` and `tool`
 * (use-workspace-params.ts).
 */
export function Workspace() {
  const [params, setParams] = useWorkspaceParams();
  const queryClient = useQueryClient();
  const isDesktop = useMediaQuery("(min-width: 64rem)");
  const online = useOnline();
  const rootRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<HTMLElement>(null);
  const briefToggleRef = useRef<HTMLButtonElement>(null);
  const runs = useToolRuns();

  const docId = params.doc && isUuid(params.doc) ? params.doc : null;
  const docInvalid = params.doc !== null && docId === null;
  const conversationId = params.c && isUuid(params.c) ? params.c : null;
  const panelTab = parsePanelTab(params.tool);

  // ---------- Data ----------

  const documentsQuery = useQuery({
    queryKey: queryKeys.documents,
    queryFn: ({ signal }) => listDocuments({ signal }),
    refetchInterval: (query) =>
      query.state.data?.documents.some((doc) => isChanging(doc, Date.now())) ? POLL_MS : false,
  });
  const allDocuments = documentsQuery.data?.documents;
  // A document being deleted leaves the workspace at once; the library shows the deletion.
  const documents = useMemo(
    () => allDocuments?.filter((doc) => doc.status !== "deleting"),
    [allDocuments],
  );
  const known = useMemo(
    () => (documents ? new Set(documents.map((doc) => doc.id)) : null),
    [documents],
  );
  const summary = docId ? allDocuments?.find((doc) => doc.id === docId) : undefined;

  const detailQuery = useQuery({
    queryKey: queryKeys.document(docId ?? "none"),
    queryFn: docId ? ({ signal }) => getDocument(docId, { signal }) : skipToken,
    refetchInterval: (query) =>
      query.state.data && needsPolling(query.state.data) ? POLL_MS : false,
  });
  const detail = docId ? detailQuery.data : undefined;

  const conversationsQuery = useQuery({
    queryKey: queryKeys.conversations,
    queryFn: ({ signal }) => listConversations({ signal }),
  });
  const conversations = conversationsQuery.data?.conversations;

  // Which version's bytes the reader has on screen, as the reader reports it.
  const [shown, setShown] = useState<{ documentId: string; versionId: string | null } | null>(null);
  const onShownVersion = useCallback(
    (documentId: string, versionId: string | null) => setShown({ documentId, versionId }),
    [],
  );
  const shownVersionId = shown && shown.documentId === docId ? shown.versionId : null;

  // ---------- Scope ----------

  const selection = useMemo(() => parseScope(params.scope, docId), [params.scope, docId]);
  const scopeIds = useMemo(
    () => scopeDocumentIds(selection, docId, known),
    [selection, docId, known],
  );
  const setScope = useCallback(
    (next: ScopeSelection) => void setParams({ scope: scopeParam(next) }),
    [setParams],
  );

  // ---------- Panel tab and the small-screen switch ----------

  const setPanelTab = useCallback(
    (tab: PanelTab) => void setParams({ tool: panelTabParam(tab) }, { history: "replace" }),
    [setParams],
  );
  const [mobileView, setMobileView] = useState<MobileView>(() =>
    params.tool !== null || params.doc === null ? "panel" : "document",
  );

  // An instruction typed on the home for Writer or Research: read once, then cleared.
  const [pending, setPending] = useState<{ tool: "writer" | "research"; text: string } | null>(
    null,
  );
  useEffect(() => {
    const handed = takePendingInstruction(
      typeof window === "undefined" ? null : window.sessionStorage,
    );
    if (!handed) return;
    setPending(handed);
    setMobileView("panel");
    void setParams({ tool: handed.tool }, { history: "replace" });
  }, [setParams]);

  // ---------- Reader and panel state ----------

  const [jump, setJump] = useState<JumpRequest | null>(null);
  const jumpRef = useRef<JumpRequest | null>(null);
  useEffect(() => {
    jumpRef.current = jump;
  }, [jump]);
  const nonce = useRef(0);
  const [briefOpen, setBriefOpen] = useState(false);
  const briefOpenRef = useRef(false);
  useEffect(() => {
    briefOpenRef.current = briefOpen;
  }, [briefOpen]);
  const [returnTo, setReturnTo] = useState<"brief" | "panel" | null>(null);
  const [askSignal, setAskSignal] = useState<AskSignal | null>(null);
  const askId = useRef(0);
  const [closed, setClosed] = useState<ClosedNotice | null>(null);
  const [announcement, setAnnouncement] = useState("");
  // The YouTube player of the open video document: open or not, and where it starts.
  const [video, setVideo] = useState<{ documentId: string; open: boolean; start: number | null }>({
    documentId: "",
    open: false,
    start: null,
  });

  // The open document's title, kept so a document that has gone can still be named.
  const liveTitle = detail?.title ?? summary?.title ?? null;
  const [remembered, setRemembered] = useState<{ id: string; title: string } | null>(null);
  if (docId && liveTitle && (remembered?.id !== docId || remembered.title !== liveTitle)) {
    setRemembered({ id: docId, title: liveTitle });
  }
  const title = liveTitle ?? (docId && remembered?.id === docId ? remembered.title : null);

  // The browser tab names the open document. The title is the API's value, read from the
  // database, never model output. Checked on every render, so a navigation that re-applies the
  // page's own title ("Workspace") is corrected by the next one.
  useEffect(() => {
    const wanted = `${title ?? "Workspace"}${TITLE_SUFFIX}`;
    if (document.title !== wanted) document.title = wanted;
  });

  // ---------- The open document is deleted ----------

  const deleting = summary?.status === "deleting" || detail?.status === "deleting";
  const notFound =
    docId !== null && isApiError(detailQuery.error) && detailQuery.error.code === "not_found";
  const wasOpen = notFound && title !== null;

  useEffect(() => {
    if (!docId || !(deleting || wasOpen)) return;
    // Close it and say why. Its bytes leave memory too.
    setClosed({ title, reason: deleting ? "deleting" : "deleted" });
    setBriefOpen(false);
    setReturnTo(null);
    if (jumpRef.current?.target.documentId === docId) setJump(null);
    queryClient.removeQueries({ queryKey: queryKeys.documentFile(docId), exact: true });
    const remaining = selection.kind === "chosen" ? selection.ids.filter((id) => id !== docId) : [];
    const scope =
      selection.kind === "all" ? "all" : remaining.length > 0 ? remaining.join(",") : null;
    void setParams({ doc: null, scope }, { history: "replace" });
  }, [docId, deleting, wasOpen, title, selection, queryClient, setParams]);

  // The list no longer has the open document: ask about it again, once per list update.
  const listUpdatedAt = documentsQuery.dataUpdatedAt;
  const checkedAt = useRef(0);
  useEffect(() => {
    if (!docId || !known || known.has(docId) || !detail || deleting) return;
    if (checkedAt.current === listUpdatedAt) return;
    checkedAt.current = listUpdatedAt;
    void queryClient.invalidateQueries({ queryKey: queryKeys.document(docId), exact: true });
  }, [docId, known, detail, deleting, listUpdatedAt, queryClient]);

  // Chosen documents that are gone leave the scope (judged on a list fetched since mounting).
  const listFresh = documentsQuery.isFetchedAfterMount;
  useEffect(() => {
    if (selection.kind !== "chosen" || !known || !listFresh) return;
    const kept = selection.ids.filter((id) => known.has(id));
    if (kept.length === selection.ids.length) return;
    void setParams({ scope: kept.length > 0 ? kept.join(",") : null }, { history: "replace" });
  }, [selection, known, listFresh, setParams]);

  // ---------- The brief opens by itself the first time a version is ready ----------

  const readyVersionId = detail?.status === "active" ? (detail.activeVersion?.id ?? null) : null;
  // Only a brief that exists or is being written: a document without one (the samples) opens on
  // its pages, not on an empty panel.
  const briefStatus = detail?.brief?.status ?? null;
  const hasBrief = briefStatus === "ready" || briefStatus === "pending";
  useEffect(() => {
    if (!readyVersionId || !hasBrief || hasSeenBrief(readyVersionId)) return;
    markBriefSeen(readyVersionId);
    // Never over a passage the person has just asked to see.
    if (jumpRef.current?.target.versionId === readyVersionId) return;
    setBriefOpen(true);
  }, [readyVersionId, hasBrief]);

  // Say once when the open document becomes ready.
  const phaseKind = detail ? documentPhase(detail).kind : null;
  const previousPhase = useRef<string | null>(null);
  useEffect(() => {
    const before = previousPhase.current;
    previousPhase.current = phaseKind;
    if (before === "indexing" && phaseKind === "ready" && liveTitle) {
      setAnnouncement(`${liveTitle} is ready. You can read it and ask about it.`);
    }
  }, [phaseKind, liveTitle]);

  // ---------- Actions ----------

  const openDocument = useCallback(
    (id: string) => {
      setClosed(null);
      if (isDesktop === false) setMobileView("document");
      if (id === docId) return;
      setReturnTo(null);
      setBriefOpen(false);
      // When the scope follows the reader, keep the open conversation only if it is about the
      // newly opened document too, or about every document.
      const current = conversationId
        ? conversations?.find((item) => item.id === conversationId)
        : undefined;
      const keep =
        params.scope !== null ||
        !current ||
        current.documentIds.length === 0 ||
        current.documentIds.includes(id);
      void setParams(keep ? { doc: id } : { doc: id, c: null }, { history: "push" });
    },
    [docId, isDesktop, conversationId, conversations, params.scope, setParams],
  );

  const closeDocument = useCallback(() => {
    setBriefOpen(false);
    setReturnTo(null);
    void setParams({ doc: null }, { history: "replace" });
  }, [setParams]);

  const jumpTo = useCallback(
    (target: JumpTarget, from: "panel" | "brief" | "reader") => {
      nonce.current += 1;
      setJump({ target, nonce: nonce.current });
      setClosed(null);
      setBriefOpen(false);
      // A cited line of a video transcript that begins with "[1:05]" opens the player there.
      const kind = allDocuments?.find((doc) => doc.id === target.documentId)?.sourceKind;
      const start = kind === "youtube" && target.quote ? leadingTimestamp(target.quote) : null;
      if (start !== null) setVideo({ documentId: target.documentId, open: true, start });
      if (target.documentId !== docId) {
        // Following a source into another document keeps the conversation's scope as it was.
        void setParams(
          params.scope === null
            ? { doc: target.documentId, scope: docId ?? "all" }
            : { doc: target.documentId },
          { history: "push" },
        );
      }
      if (from === "brief") {
        setReturnTo("brief");
      } else if (from === "panel" && isDesktop === false) {
        setMobileView("document");
        setReturnTo("panel");
      } else {
        setReturnTo(null);
      }
    },
    [allDocuments, docId, isDesktop, params.scope, setParams],
  );

  const onPanelJump = useCallback((target: JumpTarget) => jumpTo(target, "panel"), [jumpTo]);
  const onBriefJump = useCallback((target: JumpTarget) => jumpTo(target, "brief"), [jumpTo]);
  /** A page named in a flag ("See p. 9"): the reader goes there, with nothing highlighted. */
  const openPage = useCallback(
    (versionId: string, page: number, from: "brief" | "reader") => {
      if (!docId) return;
      jumpTo({ documentId: docId, versionId, page, rects: [], key: `page:${page}` }, from);
    },
    [docId, jumpTo],
  );
  const activeVersionId = detail?.activeVersion?.id ?? null;
  const onBriefPage = useCallback(
    (page: number) => {
      // The brief describes the active version.
      if (activeVersionId) openPage(activeVersionId, page, "brief");
    },
    [activeVersionId, openPage],
  );
  const onReaderPage = useCallback(
    (versionId: string, page: number) => openPage(versionId, page, "reader"),
    [openPage],
  );

  const clearPin = useCallback(() => setJump(null), []);

  const closeBrief = useCallback(() => {
    setBriefOpen(false);
    // The close button disappears with the brief: focus goes back to the toggle.
    window.requestAnimationFrame(() => briefToggleRef.current?.focus());
  }, []);

  const scopeKind = selection.kind;
  const ask = useCallback(
    (question: string) => {
      askId.current += 1;
      setAskSignal({ id: askId.current, question });
      setPanelTab("chat");
      // A suggested question is about the open document. Asked in a wider scope it would search
      // other documents too: ask it about this document, in a new conversation.
      if (docId && scopeKind !== "document") {
        void setParams({ scope: null, c: null }, { history: "push" });
      }
      if (isDesktop === false) setMobileView("panel");
    },
    [docId, scopeKind, isDesktop, setParams, setPanelTab],
  );

  const selectConversation = useCallback(
    (id: string | null) => {
      if (isDesktop === false) setMobileView("panel");
      const found = id ? conversations?.find((item) => item.id === id) : undefined;
      if (!found) {
        void setParams({ c: id, tool: null }, { history: "push" });
        return;
      }
      // Follow-up questions search what the conversation searched when it began.
      const ids = found.documentIds;
      const only = ids.length === 1 ? ids[0] : undefined;
      const openDoc = docId ?? only ?? null;
      const scope = ids.length === 0 ? "all" : only && only === openDoc ? null : ids.join(",");
      void setParams({ c: id, scope, doc: openDoc, tool: null }, { history: "push" });
    },
    [conversations, docId, isDesktop, setParams],
  );

  const onConversationChange = useCallback(
    (id: string | null) => void setParams({ c: id }, { history: "replace" }),
    [setParams],
  );

  // Esc closes the brief while it covers the reader (from the document pane, or with nothing
  // focused); otherwise it clears the pinned highlight, from inside the workspace or with nothing
  // focused. Never while typing and never inside a popup.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || isTextField(event.target)) return;
      const target = event.target;
      const nothingFocused = target === document.body;
      const viewer = viewerRef.current;
      if (
        briefOpenRef.current &&
        viewer !== null &&
        viewer.getClientRects().length > 0 &&
        (nothingFocused || (target instanceof Element && viewer.contains(target)))
      ) {
        event.preventDefault();
        closeBrief();
        return;
      }
      if (!jumpRef.current) return;
      const inside =
        nothingFocused ||
        (target instanceof Element && (rootRef.current?.contains(target) ?? false));
      if (!inside) return;
      event.preventDefault();
      setJump(null);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [closeBrief]);

  // ---------- Rendering ----------

  if ([documentsQuery.error, detailQuery.error, conversationsQuery.error].some(isUnauthorized)) {
    return (
      <div className="flex flex-1 flex-col px-gutter py-14">
        <h1 className="sr-only">Workspace</h1>
        <SessionExpired />
      </div>
    );
  }

  const ready = detail?.status === "active" && detail.activeVersion !== null;
  const pinnedHere =
    jump !== null && jump.target.documentId === docId && jump.target.rects.length > 0;
  const active = detail?.activeVersion ?? null;
  const onScreen =
    detail && shownVersionId
      ? (detail.versions.find((version) => version.id === shownVersionId) ?? null)
      : null;
  const headerVersion = onScreen ?? active ?? detail?.pendingVersion ?? null;
  const stale = onScreen !== null && active !== null && onScreen.id !== active.id;
  const panelLabel = PANEL_TABS.find((tab) => tab.value === panelTab)?.label ?? "Chat";

  const videoId =
    detail?.sourceKind === "youtube" && detail.sourceUrl ? youtubeVideoId(detail.sourceUrl) : null;
  const videoState =
    video.documentId === docId ? video : { documentId: docId ?? "", open: false, start: null };

  const scopeSwitch = (
    <ScopeSwitch selection={selection} docId={docId} documents={documents} onChange={setScope} />
  );
  const briefToggle = (
    <Button
      ref={briefToggleRef}
      variant="outline"
      size="sm"
      aria-pressed={briefOpen}
      disabled={!ready}
      onClick={() => {
        setBriefOpen((open) => !open);
        setReturnTo(null);
      }}
      className="aria-pressed:bg-primary-soft"
    >
      <BookOpenTextIcon aria-hidden="true" />
      Brief
    </Button>
  );

  const toolbarStart = (
    <>
      {isDesktop === false && returnTo === "panel" && (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            setMobileView("panel");
            setReturnTo(null);
          }}
        >
          <ArrowLeftIcon aria-hidden="true" />
          {`Back to ${panelLabel.toLowerCase()}`}
        </Button>
      )}
      {returnTo === "brief" && (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            setBriefOpen(true);
            setReturnTo(null);
          }}
        >
          <ArrowLeftIcon aria-hidden="true" />
          Back to brief
        </Button>
      )}
      {pinnedHere && (
        <Button variant="ghost" size="sm" onClick={clearPin}>
          <XIcon aria-hidden="true" />
          <span className="sr-only sm:not-sr-only">Clear highlight</span>
          <Kbd className="pointer-coarse:hidden">Esc</Kbd>
        </Button>
      )}
    </>
  );

  const closedNotice = closed ? (
    <div role="status">
      <StatusLine tone="neutral">{closedText(closed)}</StatusLine>
    </div>
  ) : null;

  const reader = (): ReactNode => {
    if (docInvalid) return <DocumentNotFound onClose={closeDocument} />;
    if (!docId) {
      return (
        <NoDocumentOpen
          notice={closedNotice}
          documents={documents}
          onOpen={openDocument}
          toolHint={panelTab === "writer" || panelTab === "research" ? panelLabel : null}
        />
      );
    }
    // The effect above closes it on this render.
    if (deleting || wasOpen) return <ReaderSkeleton label="Closing the document" />;
    if (!detail) {
      if (notFound) return <DocumentNotFound onClose={closeDocument} />;
      if (detailQuery.isError) {
        return (
          <StateFrame>
            <ErrorState error={detailQuery.error} onRetry={() => void detailQuery.refetch()} />
          </StateFrame>
        );
      }
      return <ReaderSkeleton label="Loading the document" start={toolbarStart} />;
    }
    const phase = documentPhase(detail);
    switch (phase.kind) {
      case "indexing":
        return <IndexingState document={detail} version={phase.version} />;
      case "failed":
        return <FailedState document={detail} version={phase.version} />;
      case "unfinished":
        return <UnfinishedState document={detail} />;
      default:
        return (
          <div className="relative h-full min-h-0">
            {/* Covered by the brief, the reader is inert: Tab does not walk through controls
                nobody can see, and assistive technology skips them. */}
            <div inert={briefOpen} className="h-full min-h-0">
              <ReaderPane
                document={detail}
                request={jump}
                toolbarStart={toolbarStart}
                onShownVersion={onShownVersion}
                onOpenPage={onReaderPage}
              />
            </div>
            <BriefPanel
              hidden={!briefOpen}
              document={detail}
              activeJumpKey={jump?.target.key ?? null}
              onJump={onBriefJump}
              onJumpToPage={onBriefPage}
              onAsk={ask}
              onClose={closeBrief}
            />
          </div>
        );
    }
  };

  const heading = <h1 className="sr-only">{title ? `Workspace: ${title}` : "Workspace"}</h1>;
  const live = (
    <p role="status" className="sr-only">
      {announcement}
    </p>
  );

  // First visit, or the last document was just deleted: nothing to read or ask about.
  if (documents && documents.length === 0 && !docId) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        {heading}
        {!online && <OfflineBar />}
        {closedNotice && <div className="px-gutter pt-10">{closedNotice}</div>}
        <NoDocuments />
      </div>
    );
  }

  // The layout depends on the viewport, which the server cannot know: wait one render.
  if (isDesktop === null) {
    return (
      <div className="flex h-app min-h-0 flex-col">
        {heading}
        <ReaderSkeleton label="Loading the workspace" />
      </div>
    );
  }

  const viewerPane = (
    <section ref={viewerRef} aria-label="Document" className="flex h-full min-h-0 flex-col bg-card">
      {detail ? (
        <DocumentHeader
          document={detail}
          version={headerVersion}
          stale={stale}
          onOpenPage={(page) => {
            const versionId = onScreen?.id ?? active?.id;
            if (versionId) openPage(versionId, page, "reader");
          }}
          actions={briefToggle}
        />
      ) : null}
      {videoId && detail ? (
        <YoutubePlayer
          videoId={videoId}
          title={detail.title}
          open={videoState.open}
          start={videoState.start}
          onOpenChange={(open) =>
            setVideo({ documentId: detail.id, open, start: videoState.start })
          }
        />
      ) : null}
      <div className="relative min-h-0 flex-1">{reader()}</div>
    </section>
  );

  const toolProps = {
    document: detail ?? null,
    documentPending: docId !== null && !detail && !detailQuery.isError,
    documents,
    runs,
    activeJumpKey: jump?.target.key ?? null,
    onJump: onPanelJump,
  };

  const panelPane = (
    <section
      aria-label="Chat and tools"
      className="@container/panel flex h-full min-h-0 flex-col bg-background"
    >
      <Tabs
        value={panelTab}
        onValueChange={(value: PanelTab) => setPanelTab(value)}
        className="min-h-0 flex-1 gap-0"
      >
        <div className="shrink-0 border-b border-border px-1 py-1">
          {/* One row at every width: below 38rem of panel the tabs that are not selected show
              their icon only (the name stays for screen readers and in a tooltip). The row
              scrolls sideways only if even that does not fit (a 320 px phone); its 4 px padding
              keeps the focus ring inside the scroll box, which would otherwise clip it. */}
          <TabsList
            variant="pills"
            aria-label="Chat and tools"
            className="w-full flex-nowrap justify-start overflow-x-auto p-1 [scrollbar-width:none]"
          >
            {PANEL_TABS.map((tab) => (
              <Tooltip key={tab.value}>
                <TooltipTrigger
                  render={
                    <TabsTrigger
                      value={tab.value}
                      className="h-8 min-w-9 px-2.5 type-ui-sm pointer-coarse:min-w-11"
                    />
                  }
                >
                  <tab.icon aria-hidden="true" />
                  <span
                    className={cn(tab.value !== panelTab && "sr-only @[38rem]/panel:not-sr-only")}
                  >
                    {tab.label}
                  </span>
                </TooltipTrigger>
                <TooltipContent side="bottom">{tab.label}</TooltipContent>
              </Tooltip>
            ))}
          </TabsList>
        </div>
        {/* A tab panel is a Tab stop and fills its pane, so its focus ring is drawn inside it. */}
        <TabsContent value="chat" keepMounted className="flex min-h-0 flex-col focus-ring-inset">
          <ChatHeader
            conversations={conversations}
            scopeIds={scopeIds}
            activeId={conversationId}
            onSelect={selectConversation}
          />
          <ConversationPanel
            documentIds={scopeIds}
            conversationId={conversationId}
            onConversationChange={onConversationChange}
            onJump={onPanelJump}
            activeJumpKey={jump?.target.key ?? null}
            askSignal={askSignal}
            scopeControl={scopeSwitch}
            className="min-h-0 flex-1"
          />
        </TabsContent>
        {TOOL_PANEL_TABS.map((tab) => (
          <TabsContent
            key={tab.value}
            value={tab.value}
            keepMounted
            className="flex min-h-0 flex-col focus-ring-inset"
          >
            <ToolPanel
              kind={tab.value}
              icon={tab.icon}
              label={tab.label}
              initialInstruction={pending?.tool === tab.value ? pending.text : null}
              {...toolProps}
            />
          </TabsContent>
        ))}
      </Tabs>
    </section>
  );

  if (!isDesktop) {
    return (
      <div ref={rootRef} className="flex h-app min-h-0 flex-col">
        {heading}
        {live}
        {!online && <OfflineBar />}
        <Tabs
          value={mobileView}
          onValueChange={(value: MobileView) => {
            setMobileView(value);
            setReturnTo(null);
          }}
          className="min-h-0 flex-1 gap-0"
        >
          <div className="shrink-0 border-b border-border px-3 py-2">
            <TabsList variant="segmented" className="w-full">
              <TabsTrigger value="document">
                <FileTextIcon aria-hidden="true" />
                Document
              </TabsTrigger>
              <TabsTrigger value="panel">
                <MessageCircleIcon aria-hidden="true" />
                Chat and tools
              </TabsTrigger>
            </TabsList>
          </div>
          <TabsContent
            value="document"
            keepMounted
            className="flex min-h-0 flex-col focus-ring-inset"
          >
            {viewerPane}
          </TabsContent>
          <TabsContent value="panel" keepMounted className="flex min-h-0 flex-col focus-ring-inset">
            {panelPane}
          </TabsContent>
        </Tabs>
      </div>
    );
  }

  return (
    <div ref={rootRef} className="flex h-app min-h-0 flex-col">
      {heading}
      {live}
      {!online && <OfflineBar />}
      <div className="min-h-0 min-w-0 flex-1">
        <ResizablePanelGroup orientation="horizontal">
          <ResizablePanel id="viewer" minSize={VIEWER_MIN_PX}>
            {viewerPane}
          </ResizablePanel>
          <ResizableHandle withHandle aria-label="Resize the document and the panel" />
          <ResizablePanel
            id="panel"
            defaultSize={PANEL_DEFAULT_PX}
            minSize={PANEL_MIN_PX}
            maxSize={PANEL_MAX_SHARE}
          >
            {panelPane}
          </ResizablePanel>
        </ResizablePanelGroup>
      </div>
    </div>
  );
}
