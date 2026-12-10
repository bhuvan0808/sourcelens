"use client";

import type { DocumentDetail } from "@sourcelens/shared";
import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeftIcon, BookOpenTextIcon, ListIcon, XIcon } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";

import { ErrorState } from "@/components/common/error-state";
import { StatusLine } from "@/components/common/status-line";
import { ConversationList } from "@/components/conversation/conversation-list";
import { ConversationPanel } from "@/components/conversation/conversation-panel";
import { HeaderSlot } from "@/components/shell/header-slot";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { BriefPanel } from "@/components/workspace/brief-panel";
import { hasSeenBrief, markBriefSeen } from "@/components/workspace/brief-seen";
import { useFitsWidth, useMediaQuery, useOnline } from "@/components/workspace/browser-state";
import { DocumentListBody, DocumentRail } from "@/components/workspace/document-rail";
import {
  coverageReport,
  documentPhase,
  isChanging,
  isUuid,
} from "@/components/workspace/document-status";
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
import { WorkspaceHeader } from "@/components/workspace/workspace-header";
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
import { isApiError } from "@/lib/api/client";
import { getDocument, listConversations, listDocuments } from "@/lib/api/endpoints";
import { queryKeys } from "@/lib/api/query-keys";
import type { AskSignal, JumpTarget } from "@/lib/jump";

/** How often a document that is still changing (indexing, deleting, writing its brief) is read again. */
const POLL_MS = 4_000;

/** DESIGN.md section 4: the reader and the conversation are at least 420 and 360 px wide. */
const READER_MIN_PX = 420;
const CONVERSATION_MIN_PX = 360;
/**
 * When the split is too narrow for both (768 to about 840 px, or the rail opened on a tablet),
 * shares that never conflict. At 1440 px with the rail open they come to about 420 and 360 px.
 */
const READER_MIN_SHARE = "35%";
const CONVERSATION_MIN_SHARE = "30%";

/** The 48 px site header and its 1 px rule; the workspace fills the rest of the viewport. */
const FILL_HEIGHT = "h-[calc(100dvh-3rem-1px)]";

type Tab = "reader" | "conversation";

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
 * The workspace (IMPLEMENTATION 14.3, DESIGN.md sections 4 and 8): documents and conversations
 * on the left, the reader on the canvas well, the conversation on the right, reader and
 * conversation resizable 56 / 44. Below 768 px: Reader and Conversation tabs, documents in a
 * bottom sheet. URL state: `doc`, `c` and `scope` (use-workspace-params.ts).
 */
export function Workspace() {
  const [params, setParams] = useWorkspaceParams();
  const queryClient = useQueryClient();
  const isDesktop = useMediaQuery("(min-width: 48rem)");
  const isWide = useMediaQuery("(min-width: 64rem)");
  const online = useOnline();
  const rootRef = useRef<HTMLDivElement>(null);
  const briefToggleRef = useRef<HTMLButtonElement>(null);
  const [splitBox, setSplitBox] = useState<HTMLDivElement | null>(null);
  const roomy = useFitsWidth(splitBox, READER_MIN_PX + CONVERSATION_MIN_PX + 1) === true;

  const docId = params.doc && isUuid(params.doc) ? params.doc : null;
  const docInvalid = params.doc !== null && docId === null;
  const conversationId = params.c && isUuid(params.c) ? params.c : null;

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

  // ---------- Reader and panel state ----------

  const [jump, setJump] = useState<JumpRequest | null>(null);
  const jumpRef = useRef<JumpRequest | null>(null);
  useEffect(() => {
    jumpRef.current = jump;
  }, [jump]);
  const nonce = useRef(0);
  const [briefOpen, setBriefOpen] = useState(false);
  const [returnTo, setReturnTo] = useState<"brief" | "answer" | null>(null);
  const [tab, setTab] = useState<Tab>("reader");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [askSignal, setAskSignal] = useState<AskSignal | null>(null);
  const askId = useRef(0);
  const [railPreference, setRailPreference] = useState<boolean | null>(null);
  const railCollapsed = railPreference ?? !(isWide ?? true);
  const [closed, setClosed] = useState<ClosedNotice | null>(null);
  const [announcement, setAnnouncement] = useState("");

  // The open document's title, kept so a document that has gone can still be named.
  const liveTitle = detail?.title ?? summary?.title ?? null;
  const [remembered, setRemembered] = useState<{ id: string; title: string } | null>(null);
  if (docId && liveTitle && (remembered?.id !== docId || remembered.title !== liveTitle)) {
    setRemembered({ id: docId, title: liveTitle });
  }
  const title = liveTitle ?? (docId && remembered?.id === docId ? remembered.title : null);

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
      setDrawerOpen(false);
      if (isDesktop === false) setTab("reader");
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
    (target: JumpTarget, from: "answer" | "brief" | "reader") => {
      nonce.current += 1;
      setJump({ target, nonce: nonce.current });
      setClosed(null);
      setBriefOpen(false);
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
      } else if (from === "answer" && isDesktop === false) {
        setTab("reader");
        setReturnTo("answer");
      } else {
        setReturnTo(null);
      }
    },
    [docId, isDesktop, params.scope, setParams],
  );

  const onAnswerJump = useCallback((target: JumpTarget) => jumpTo(target, "answer"), [jumpTo]);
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
      // A suggested question is about the open document. Asked in a wider scope it would search
      // other documents too: ask it about this document, in a new conversation.
      if (docId && scopeKind !== "document") {
        void setParams({ scope: null, c: null }, { history: "push" });
      }
      if (isDesktop === false) setTab("conversation");
    },
    [docId, scopeKind, isDesktop, setParams],
  );

  const selectConversation = useCallback(
    (id: string | null) => {
      setDrawerOpen(false);
      if (isDesktop === false) setTab("conversation");
      const found = id ? conversations?.find((item) => item.id === id) : undefined;
      if (!found) {
        void setParams({ c: id }, { history: "push" });
        return;
      }
      // Follow-up questions search what the conversation searched when it began.
      const ids = found.documentIds;
      const only = ids.length === 1 ? ids[0] : undefined;
      const openDoc = docId ?? only ?? null;
      const scope = ids.length === 0 ? "all" : only && only === openDoc ? null : ids.join(",");
      void setParams({ c: id, scope, doc: openDoc }, { history: "push" });
    },
    [conversations, docId, isDesktop, setParams],
  );

  const onConversationChange = useCallback(
    (id: string | null) => void setParams({ c: id }, { history: "replace" }),
    [setParams],
  );

  // Esc clears the pinned highlight (DESIGN.md "Citation numeral"): from inside the workspace,
  // its header line or with nothing focused, never while typing and never inside a popup.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || isTextField(event.target)) return;
      if (!jumpRef.current) return;
      const target = event.target;
      const inside =
        target === document.body ||
        (target instanceof Element &&
          ((rootRef.current?.contains(target) ?? false) ||
            target.closest("[data-slot='header-slot']") !== null));
      if (!inside) return;
      event.preventDefault();
      setJump(null);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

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
  const coverage = coverageReport((onScreen ?? active)?.coverage ?? null);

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
      className="aria-pressed:bg-accent"
    >
      <BookOpenTextIcon aria-hidden="true" />
      Brief
    </Button>
  );

  const toolbarStart = (
    <>
      {isDesktop === false && returnTo === "answer" && (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            setTab("conversation");
            setReturnTo(null);
          }}
        >
          <ArrowLeftIcon aria-hidden="true" />
          Back to answer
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
      {isDesktop === false && returnTo === null && briefToggle}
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
          action={
            isDesktop === false ? (
              <Button variant="outline" onClick={() => setDrawerOpen(true)}>
                Choose a document
              </Button>
            ) : undefined
          }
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
            <ReaderPane
              document={detail}
              request={jump}
              toolbarStart={toolbarStart}
              onShownVersion={onShownVersion}
              onOpenPage={onReaderPage}
            />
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

  const conversationPanel = (
    <ConversationPanel
      documentIds={scopeIds}
      conversationId={conversationId}
      onConversationChange={onConversationChange}
      onJump={onAnswerJump}
      activeJumpKey={jump?.target.key ?? null}
      askSignal={askSignal}
      className="min-h-0 flex-1"
    />
  );

  const conversationList = (
    <ConversationList
      documentIds={scopeIds}
      activeId={conversationId}
      onSelect={selectConversation}
      className="min-h-0 flex-1"
    />
  );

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
      <div className={`flex ${FILL_HEIGHT} min-h-0 flex-col`}>
        {heading}
        <ReaderSkeleton label="Loading the workspace" />
      </div>
    );
  }

  const header = (
    <HeaderSlot>
      <WorkspaceHeader
        title={title}
        version={headerVersion}
        stale={stale}
        coverage={coverage}
        actions={
          isDesktop ? (
            <>
              {scopeSwitch}
              {briefToggle}
            </>
          ) : undefined
        }
      />
    </HeaderSlot>
  );

  if (!isDesktop) {
    return (
      <div ref={rootRef} className={`flex ${FILL_HEIGHT} min-h-0 flex-col`}>
        {heading}
        {header}
        {live}
        {!online && <OfflineBar />}
        <Tabs
          value={tab}
          onValueChange={(value: Tab) => {
            setTab(value);
            setReturnTo(null);
          }}
          className="min-h-0 flex-1 gap-0"
        >
          <div className="flex shrink-0 items-end gap-2 border-b border-rule px-4">
            <TabsList
              variant="line"
              className="group-data-horizontal/tabs:w-auto group-data-horizontal/tabs:border-b-0"
            >
              <TabsTrigger value="reader">Reader</TabsTrigger>
              <TabsTrigger value="conversation">Conversation</TabsTrigger>
            </TabsList>
            <Button
              variant="ghost"
              size="sm"
              className="ml-auto self-center"
              onClick={() => setDrawerOpen(true)}
            >
              <ListIcon aria-hidden="true" />
              Documents
            </Button>
          </div>
          <TabsContent value="reader" keepMounted className="min-h-0 bg-canvas">
            {reader()}
          </TabsContent>
          <TabsContent value="conversation" keepMounted className="flex min-h-0 flex-col">
            <div className="shrink-0 border-b border-rule px-4 py-2">{scopeSwitch}</div>
            {conversationPanel}
          </TabsContent>
        </Tabs>
        <Sheet open={drawerOpen} onOpenChange={setDrawerOpen}>
          <SheetContent side="bottom">
            <SheetHeader>
              <SheetTitle>Documents</SheetTitle>
              <SheetDescription>Choose a document to read, or a conversation.</SheetDescription>
            </SheetHeader>
            <div className="flex min-h-0 flex-1 flex-col overflow-y-auto pb-[env(safe-area-inset-bottom)]">
              <DocumentListBody
                documents={documents}
                error={documentsQuery.error}
                onRetry={() => void documentsQuery.refetch()}
                selectedId={docId}
                onSelect={openDocument}
              />
              <div className="border-t border-rule">{conversationList}</div>
            </div>
          </SheetContent>
        </Sheet>
      </div>
    );
  }

  return (
    <div ref={rootRef} className={`flex ${FILL_HEIGHT} min-h-0 flex-col`}>
      {heading}
      {header}
      {live}
      {!online && <OfflineBar />}
      <div className="flex min-h-0 flex-1">
        <DocumentRail
          documents={documents}
          error={documentsQuery.error}
          onRetry={() => void documentsQuery.refetch()}
          selectedId={docId}
          onSelect={openDocument}
          collapsed={railCollapsed}
          onCollapsedChange={setRailPreference}
          conversations={conversationList}
        />
        <div ref={setSplitBox} className="min-w-0 flex-1">
          <ResizablePanelGroup orientation="horizontal">
            <ResizablePanel
              id="reader"
              defaultSize="56%"
              minSize={roomy ? READER_MIN_PX : READER_MIN_SHARE}
            >
              <section aria-label="Reader" className="h-full min-h-0 bg-canvas">
                {reader()}
              </section>
            </ResizablePanel>
            <ResizableHandle withHandle aria-label="Resize the reader and the conversation" />
            <ResizablePanel
              id="conversation"
              defaultSize="44%"
              minSize={roomy ? CONVERSATION_MIN_PX : CONVERSATION_MIN_SHARE}
            >
              <div className="flex h-full min-h-0 flex-col">{conversationPanel}</div>
            </ResizablePanel>
          </ResizablePanelGroup>
        </div>
      </div>
    </div>
  );
}
