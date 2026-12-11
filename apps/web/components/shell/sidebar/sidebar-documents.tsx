"use client";

import type { DocumentSummary, Folder } from "@sourcelens/shared";
import { useQuery } from "@tanstack/react-query";
import { cn } from "cn";
import {
  ChevronRightIcon,
  FilesIcon,
  FolderIcon,
  FolderOpenIcon,
  FolderPlusIcon,
  InboxIcon,
  LibraryIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { type DragEvent, type ReactNode, useState } from "react";

import { useFolderDialogs } from "@/components/folders/folder-dialogs";
import {
  FolderMenu,
  ROW_MENU_REVEAL,
  SidebarDocumentMenu,
} from "@/components/folders/folder-menus";
import { SidebarItem, SidebarNote, SidebarSection } from "@/components/shell/sidebar/sidebar-item";
import { sourceIcon } from "@/components/shell/source-icon";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { listDocuments } from "@/lib/api/endpoints";
import { isOptimisticFolder, useFolders, useMoveDocument } from "@/lib/api/folders";
import { queryKeys } from "@/lib/api/query-keys";

/** At most this many documents per group; the rest are one click away in the library. */
const MAX_PER_GROUP = 12;

/** The key of the "Unfiled" group in the open/closed state. */
const UNFILED = "unfiled";

/** What a document row carries while it is dragged onto a folder (pointer only; menus do the same). */
const DRAG_TYPE = "application/x-sourcelens-document";

/** Handlers that make an element a drop target for dragged document rows. */
interface DropTarget {
  onDragOver: (event: DragEvent<HTMLElement>) => void;
  onDragLeave: (event: DragEvent<HTMLElement>) => void;
  onDrop: (event: DragEvent<HTMLElement>) => void;
}

const GROUP_ROW =
  "group/trigger flex min-h-9 w-full items-center gap-2 rounded-md py-1.5 pr-9 pl-1.5 text-left pointer-coarse:pr-12 type-ui text-foreground-soft focus-ring-inset hover:bg-hover hover:text-foreground pointer-coarse:min-h-11";

/** A folder row while a document is dragged over it. */
const DROP_ACTIVE = "bg-primary-soft text-foreground outline-1 -outline-offset-1 outline-ring";

/**
 * The signed-in person's documents in the sidebar, grouped by folder: each folder is a
 * collapsible row with a count and a menu (Rename, Delete; deleting keeps the documents), then
 * "Unfiled". "+" creates a folder; each document's menu files it in one, and with a pointer a
 * document row can also be dragged onto a folder. Without folders it is the plain list, newest
 * first. Rendered only when there is a session.
 */
export function SidebarDocuments({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const documentsQuery = useQuery({
    queryKey: queryKeys.documents,
    queryFn: ({ signal }) => listDocuments({ signal }),
  });
  const foldersQuery = useFolders();
  const dialogs = useFolderDialogs();
  const move = useMoveDocument();
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
  /** The folder (or "unfiled") a document is being dragged over. */
  const [dropKey, setDropKey] = useState<string | null>(null);

  const folders = foldersQuery.data?.folders ?? [];
  const folderIds = new Set(folders.map((folder) => folder.id));
  const documents = [...(documentsQuery.data?.documents ?? [])]
    .filter((document) => document.status !== "deleting")
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  const currentDocument = pathname === "/workspace" ? searchParams.get("doc") : null;

  // A document whose folder is not in the list (the list failed, or it just changed) is unfiled.
  const groupOf = (document: DocumentSummary) =>
    document.folderId && folderIds.has(document.folderId) ? document.folderId : UNFILED;
  const byGroup = new Map<string, DocumentSummary[]>();
  for (const document of documents) {
    const key = groupOf(document);
    byGroup.set(key, [...(byGroup.get(key) ?? []), document]);
  }
  const currentGroup = (() => {
    const current = documents.find((document) => document.id === currentDocument);
    return current ? groupOf(current) : null;
  })();

  // Folders start closed, "Unfiled" open; the group holding the open document starts open.
  const isOpen = (key: string) => openGroups[key] ?? (key === UNFILED || key === currentGroup);
  const setOpen = (key: string, open: boolean) =>
    setOpenGroups((previous) => ({ ...previous, [key]: open }));

  // Drag a document row onto a folder (or "Unfiled") to file it there.
  const dropTarget = (key: string): DropTarget => ({
    onDragOver: (event) => {
      if (!event.dataTransfer.types.includes(DRAG_TYPE)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      if (dropKey !== key) setDropKey(key);
    },
    onDragLeave: (event) => {
      if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
      setDropKey((current) => (current === key ? null : current));
    },
    onDrop: (event) => {
      const documentId = event.dataTransfer.getData(DRAG_TYPE);
      setDropKey(null);
      if (!documentId) return;
      event.preventDefault();
      const folderId = key === UNFILED ? null : key;
      const dragged = documents.find((document) => document.id === documentId);
      if (dragged && (dragged.folderId ?? null) !== folderId) {
        move.mutate({ documentId, folderId });
        setOpen(key, true);
      }
    },
  });

  const renderDocuments = (list: DocumentSummary[], moreHref: string) => (
    <ul className="flex flex-col gap-0.5">
      {list.slice(0, MAX_PER_GROUP).map((document) => (
        <li
          key={document.id}
          className="group/row relative"
          onDragStart={(event) => {
            event.dataTransfer.setData(DRAG_TYPE, document.id);
            event.dataTransfer.effectAllowed = "move";
          }}
          onDragEnd={() => setDropKey(null)}
        >
          <SidebarItem
            href={`/workspace?doc=${encodeURIComponent(document.id)}`}
            icon={sourceIcon(document.sourceKind)}
            active={currentDocument === document.id}
            onNavigate={onNavigate}
            className="pr-9 pointer-coarse:pr-12"
          >
            {document.title}
          </SidebarItem>
          <SidebarDocumentMenu
            documentId={document.id}
            title={document.title}
            folderId={document.folderId}
            onNewFolder={() => dialogs.openCreate(document.id)}
            className={cn("absolute top-1/2 right-1 -translate-y-1/2", ROW_MENU_REVEAL)}
          />
        </li>
      ))}
      {list.length > MAX_PER_GROUP && (
        <li>
          <Link
            href={moreHref}
            onClick={onNavigate}
            className="flex min-h-8 items-center rounded-md px-2.5 type-ui-sm text-link underline-offset-3 focus-ring-inset hover:underline"
          >
            {list.length - MAX_PER_GROUP} more in the library
          </Link>
        </li>
      )}
    </ul>
  );

  let body: ReactNode;
  if (documentsQuery.isPending) {
    body = <SidebarNote>Loading documents…</SidebarNote>;
  } else if (documentsQuery.isError) {
    body = <SidebarNote>Documents could not be loaded.</SidebarNote>;
  } else if (folders.length === 0) {
    body = (
      <>
        {documents.length === 0 ? (
          <SidebarNote>No documents yet</SidebarNote>
        ) : (
          renderDocuments(documents, "/library")
        )}
        {foldersQuery.isSuccess && documents.length > 0 && (
          <SidebarNote>Create a folder to group your documents.</SidebarNote>
        )}
      </>
    );
  } else {
    const unfiled = byGroup.get(UNFILED) ?? [];
    body = (
      <ul className="flex flex-col gap-0.5">
        {folders.map((folder) => (
          <FolderGroup
            key={folder.id}
            folder={folder}
            count={(byGroup.get(folder.id) ?? []).length}
            open={isOpen(folder.id)}
            onOpenChange={(open) => setOpen(folder.id, open)}
            onRename={() => dialogs.openRename(folder)}
            onDelete={() => dialogs.openDelete(folder, (byGroup.get(folder.id) ?? []).length)}
            drop={isOptimisticFolder(folder) ? undefined : dropTarget(folder.id)}
            dropActive={dropKey === folder.id}
          >
            {(byGroup.get(folder.id) ?? []).length === 0 ? (
              <SidebarNote>No documents in this folder</SidebarNote>
            ) : (
              renderDocuments(
                byGroup.get(folder.id) ?? [],
                `/library?folder=${encodeURIComponent(folder.id)}`,
              )
            )}
          </FolderGroup>
        ))}
        <li>
          <Collapsible open={isOpen(UNFILED)} onOpenChange={(open) => setOpen(UNFILED, open)}>
            <CollapsibleTrigger
              className={cn(GROUP_ROW, dropKey === UNFILED && DROP_ACTIVE)}
              {...dropTarget(UNFILED)}
            >
              <GroupChevron />
              <InboxIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate">Unfiled</span>
              <GroupCount count={unfiled.length} />
            </CollapsibleTrigger>
            <CollapsibleContent className="pl-3">
              {unfiled.length === 0 ? (
                <SidebarNote>
                  {documents.length === 0 ? "No documents yet" : "Every document is in a folder"}
                </SidebarNote>
              ) : (
                renderDocuments(unfiled, "/library?folder=unfiled")
              )}
            </CollapsibleContent>
          </Collapsible>
        </li>
      </ul>
    );
  }

  return (
    <SidebarSection
      id="sidebar-documents"
      title="Documents"
      icon={FilesIcon}
      action={
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label="New folder"
                className="text-muted-foreground hover:text-foreground pointer-coarse:size-11"
                onClick={() => dialogs.openCreate()}
              />
            }
          >
            <FolderPlusIcon aria-hidden="true" />
          </TooltipTrigger>
          <TooltipContent>New folder</TooltipContent>
        </Tooltip>
      }
    >
      {body}
      <SidebarItem
        href="/library"
        icon={LibraryIcon}
        active={pathname === "/library"}
        onNavigate={onNavigate}
      >
        All documents
      </SidebarItem>
      {dialogs.element}
    </SidebarSection>
  );
}

function GroupChevron() {
  return (
    <ChevronRightIcon
      aria-hidden="true"
      className="size-3.5 shrink-0 text-muted-foreground transition-transform duration-150 ease-out group-data-panel-open/trigger:rotate-90 motion-reduce:transition-none"
    />
  );
}

function GroupCount({ count }: { count: number }) {
  return (
    <span className="shrink-0 type-meta text-muted-foreground">
      {count}
      <span className="sr-only"> {count === 1 ? "document" : "documents"}</span>
    </span>
  );
}

/** One folder: a collapsible row (chevron, icon, name, count) with its menu, then its documents. */
function FolderGroup({
  folder,
  count,
  open,
  onOpenChange,
  onRename,
  onDelete,
  drop,
  dropActive,
  children,
}: {
  folder: Folder;
  count: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRename: () => void;
  onDelete: () => void;
  /** Drop handlers, so a dragged document row can be filed here. */
  drop?: DropTarget;
  dropActive: boolean;
  children: ReactNode;
}) {
  const Icon = open ? FolderOpenIcon : FolderIcon;
  return (
    <li>
      <Collapsible open={open} onOpenChange={onOpenChange}>
        <div className="group/row relative">
          <CollapsibleTrigger
            className={cn(
              GROUP_ROW,
              isOptimisticFolder(folder) && "opacity-70",
              dropActive && DROP_ACTIVE,
            )}
            {...drop}
          >
            <GroupChevron />
            <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate">{folder.name}</span>
            <GroupCount count={count} />
          </CollapsibleTrigger>
          <FolderMenu
            folder={folder}
            onRename={onRename}
            onDelete={onDelete}
            className={cn("absolute top-1/2 right-1 -translate-y-1/2", ROW_MENU_REVEAL)}
          />
        </div>
        <CollapsibleContent className="pl-3">{children}</CollapsibleContent>
      </Collapsible>
    </li>
  );
}
