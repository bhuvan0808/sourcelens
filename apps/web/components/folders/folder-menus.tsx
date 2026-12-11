"use client";

import type { Folder } from "@sourcelens/shared";
import { cn } from "cn";
import {
  EllipsisIcon,
  FolderIcon,
  FolderInputIcon,
  FolderMinusIcon,
  FolderPlusIcon,
  PencilIcon,
  Trash2Icon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { isOptimisticFolder, useFolders, useMoveDocument } from "@/lib/api/folders";

/** The radio value for "not in a folder". Folder ids are UUIDs, so it cannot collide. */
const UNFILED = "unfiled";

/** Reveals a row's menu button on hover and focus; always shown on touch screens. */
export const ROW_MENU_REVEAL =
  "opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100 focus-visible:opacity-100 data-popup-open:opacity-100 pointer-coarse:opacity-100";

/** Rename and Delete for one folder (sidebar and library). */
export function FolderMenu({
  folder,
  onRename,
  onDelete,
  className,
}: {
  folder: Folder;
  onRename: () => void;
  onDelete: () => void;
  className?: string;
}) {
  const pending = isOptimisticFolder(folder);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={pending}
        render={
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={`Actions for the folder ${folder.name}`}
            className={cn(
              "text-muted-foreground hover:text-foreground pointer-coarse:size-11",
              className,
            )}
          />
        }
      >
        <EllipsisIcon aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuItem onClick={onRename}>
          <PencilIcon aria-hidden="true" />
          Rename…
        </DropdownMenuItem>
        <DropdownMenuItem variant="destructive" onClick={onDelete}>
          <Trash2Icon aria-hidden="true" />
          Delete folder…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * The folders as radio items (the current one checked), "Unfiled", and "New folder". Render it
 * inside a menu: directly, or in the "Move to folder" submenu. Choosing one files the document
 * and closes the menu.
 */
export function MoveToFolderItems({
  documentId,
  folderId,
  onNewFolder,
}: {
  documentId: string;
  /** Where the document is filed now. */
  folderId: string | null;
  /** "New folder…": create one and file the document in it. */
  onNewFolder?: () => void;
}) {
  const folders = useFolders().data?.folders ?? [];
  const move = useMoveDocument();
  const current = folderId && folders.some((folder) => folder.id === folderId) ? folderId : UNFILED;

  return (
    <>
      <DropdownMenuRadioGroup
        value={current}
        onValueChange={(value: string) => {
          const next = value === UNFILED ? null : value;
          if (next !== (folderId ?? null)) move.mutate({ documentId, folderId: next });
        }}
      >
        {folders.map((folder) => (
          <DropdownMenuRadioItem
            key={folder.id}
            value={folder.id}
            disabled={isOptimisticFolder(folder)}
            closeOnClick
          >
            <FolderIcon aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate">{folder.name}</span>
          </DropdownMenuRadioItem>
        ))}
        {folders.length > 0 && <DropdownMenuSeparator />}
        <DropdownMenuRadioItem value={UNFILED} closeOnClick>
          <FolderMinusIcon aria-hidden="true" />
          Unfiled
        </DropdownMenuRadioItem>
      </DropdownMenuRadioGroup>
      {onNewFolder && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={onNewFolder}>
            <FolderPlusIcon aria-hidden="true" />
            New folder…
          </DropdownMenuItem>
        </>
      )}
    </>
  );
}

/** "Move to folder" as a submenu, for a document menu that has other actions too (library). */
export function MoveToFolderSubmenu(props: Parameters<typeof MoveToFolderItems>[0]) {
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <FolderInputIcon aria-hidden="true" />
        Move to folder
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="w-60">
        <MoveToFolderItems {...props} />
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

/** A document's menu in the sidebar: where to file it. */
export function SidebarDocumentMenu({
  documentId,
  title,
  folderId,
  onNewFolder,
  className,
}: {
  documentId: string;
  title: string;
  folderId: string | null;
  onNewFolder: () => void;
  className?: string;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={`Move ${title} to a folder`}
            className={cn(
              "text-muted-foreground hover:text-foreground pointer-coarse:size-11",
              className,
            )}
          />
        }
      >
        <EllipsisIcon aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="right" className="w-60">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Move to folder</DropdownMenuLabel>
          <MoveToFolderItems
            documentId={documentId}
            folderId={folderId}
            onNewFolder={onNewFolder}
          />
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
