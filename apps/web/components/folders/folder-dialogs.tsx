"use client";

import { FOLDER_LIMITS, type Folder } from "@sourcelens/shared";
import { CircleAlertIcon, Trash2Icon } from "lucide-react";
import { type FormEvent, type ReactNode, type RefObject, useId, useRef, useState } from "react";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  cleanFolderName,
  isFolderNameTaken,
  useCreateFolder,
  useDeleteFolder,
  useFolders,
  useMoveDocument,
  useRenameFolder,
} from "@/lib/api/folders";
import { pluralize } from "@/lib/format";

/** What is wrong with a name, in words, or null when it can be saved. */
function nameProblem(
  folders: readonly Folder[],
  raw: string,
  renaming: Folder | null,
): string | null {
  const name = cleanFolderName(raw);
  if (name.length === 0) return "Enter a name for the folder.";
  if (name.length > FOLDER_LIMITS.maxNameLength) {
    return `Use ${FOLDER_LIMITS.maxNameLength} characters or fewer.`;
  }
  if (isFolderNameTaken(folders, name, renaming?.id)) {
    return "You already have a folder with that name.";
  }
  if (!renaming && folders.length >= FOLDER_LIMITS.maxFolders) {
    return `You can have up to ${FOLDER_LIMITS.maxFolders} folders. Delete one to add another.`;
  }
  return null;
}

/**
 * "New folder" and "Rename folder": one name field. Checks run here first (empty, too long, a
 * name already used, the folder limit); the API checks again. The list updates at once and rolls
 * back if the API refuses (lib/api/folders.ts).
 *
 * The dialog itself stays mounted and only the form inside is new for each opening (`session`):
 * a dialog that mounts already open skips its opening fade.
 */
export function FolderNameDialog({
  open,
  onOpenChange,
  session,
  folder,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Changes with every opening, so the name field starts fresh. */
  session: number;
  /** The folder to rename; null to create one. Kept while the dialog closes. */
  folder: Folder | null;
  /** After the API has created the folder (with its real id). */
  onCreated?: (folder: Folder) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <FolderNameForm
          key={session}
          folder={folder}
          onDone={() => onOpenChange(false)}
          onCreated={onCreated}
        />
      </DialogContent>
    </Dialog>
  );
}

function FolderNameForm({
  folder,
  onDone,
  onCreated,
}: {
  folder: Folder | null;
  /** Close the dialog: the name was accepted. */
  onDone: () => void;
  onCreated?: (folder: Folder) => void;
}) {
  const inputId = useId();
  const errorId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const folders = useFolders().data?.folders ?? [];
  const create = useCreateFolder();
  const rename = useRenameFolder();
  // Fresh for each opening: FolderNameDialog gives the form a new `key` every time.
  const [name, setName] = useState(folder?.name ?? "");
  const [problem, setProblem] = useState<string | null>(null);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const found = nameProblem(folders, name, folder);
    if (found) {
      // Back to the field with the problem; the alert below says what is wrong.
      setProblem(found);
      inputRef.current?.focus();
      return;
    }
    if (folder) {
      if (cleanFolderName(name) !== folder.name) rename.mutate({ id: folder.id, name });
    } else {
      create
        .mutateAsync(name)
        .then((created) => onCreated?.(created))
        .catch(() => undefined);
    }
    onDone();
  };

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-6">
      <DialogHeader>
        <DialogTitle>{folder ? "Rename folder" : "New folder"}</DialogTitle>
        <DialogDescription>
          {folder
            ? "Only the name changes. The documents in it stay where they are."
            : "Folders group your documents. A document can be in one folder at a time."}
        </DialogDescription>
      </DialogHeader>
      <div className="flex flex-col gap-2">
        <Label htmlFor={inputId}>Folder name</Label>
        <Input
          ref={inputRef}
          id={inputId}
          name="folderName"
          value={name}
          autoComplete="off"
          maxLength={FOLDER_LIMITS.maxNameLength + 20}
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? errorId : undefined}
          onChange={(event) => {
            setName(event.target.value);
            if (problem) setProblem(null);
          }}
          onFocus={(event) => event.currentTarget.select()}
        />
        {problem && (
          <p
            id={errorId}
            role="alert"
            className="flex items-start gap-1.5 type-ui-sm text-status-error"
          >
            <CircleAlertIcon aria-hidden="true" className="mt-px size-4 shrink-0" />
            {problem}
          </p>
        )}
      </div>
      <DialogFooter>
        <DialogClose render={<Button variant="outline" type="button" />}>Cancel</DialogClose>
        <Button type="submit">{folder ? "Save name" : "Create folder"}</Button>
      </DialogFooter>
    </form>
  );
}

/**
 * Deleting a folder removes only the folder: its documents stay in the library, unfiled.
 * Focus starts on Cancel (DESIGN.md section 6).
 */
export function DeleteFolderDialog({
  open,
  onOpenChange,
  folder,
  documentCount,
  returnFocus,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Kept while the dialog closes, so its text does not vanish mid-animation. */
  folder: Folder | null;
  /** Documents filed in it, as the page counts them. */
  documentCount: number;
  /** Where focus goes once the folder is deleted (its own menu button is gone by then). */
  returnFocus?: RefObject<HTMLElement | null>;
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const deleted = useRef(false);
  const remove = useDeleteFolder();

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent
        initialFocus={cancelRef}
        finalFocus={() => {
          // Cancel and Escape go back to the folder's menu button (the default). After a deletion
          // that button no longer exists, so focus goes where the caller says.
          const wasDeleted = deleted.current;
          deleted.current = false;
          return (wasDeleted && returnFocus?.current) || true;
        }}
      >
        {folder && (
          <>
            <AlertDialogHeader>
              <AlertDialogTitle className="wrap-anywhere">
                Delete the folder {folder.name}?
              </AlertDialogTitle>
              <AlertDialogDescription>
                {documentCount === 0
                  ? "The folder is empty. Only the folder is removed."
                  : documentCount === 1
                    ? "Only the folder is removed. The document in it stays in your library, unfiled."
                    : `Only the folder is removed. The ${pluralize(documentCount, "document")} in it stay in your library, unfiled.`}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel ref={cancelRef}>Cancel</AlertDialogCancel>
              <AlertDialogAction
                variant="destructive"
                onClick={() => {
                  deleted.current = true;
                  remove.mutate(folder.id);
                  onOpenChange(false);
                }}
              >
                <Trash2Icon aria-hidden="true" data-icon="inline-start" />
                Delete folder
              </AlertDialogAction>
            </AlertDialogFooter>
          </>
        )}
      </AlertDialogContent>
    </AlertDialog>
  );
}

type DialogState =
  | { kind: "none" }
  | { kind: "create"; fileDocumentId: string | null }
  | { kind: "rename"; folder: Folder }
  | { kind: "delete"; folder: Folder; documentCount: number };

export interface FolderDialogs {
  /** "New folder". With a document id, the document is filed in the new folder once it exists. */
  openCreate: (fileDocumentId?: string | null) => void;
  openRename: (folder: Folder) => void;
  openDelete: (folder: Folder, documentCount: number) => void;
  /** Render this once, anywhere in the component that called the hook. */
  element: ReactNode;
}

/**
 * One place that owns the folder dialogs for a screen (the sidebar, the library). `returnFocus`
 * names the control that takes focus after a folder is deleted; without it the browser decides.
 */
export function useFolderDialogs({
  returnFocus,
}: {
  returnFocus?: RefObject<HTMLElement | null>;
} = {}): FolderDialogs {
  const [state, setState] = useState<DialogState>({ kind: "none" });
  const [open, setOpen] = useState(false);
  // A new number per opening resets the name field without an effect.
  const [session, setSession] = useState(0);
  const move = useMoveDocument();
  const show = (next: DialogState) => {
    setState(next);
    setSession((count) => count + 1);
    setOpen(true);
  };

  const fileDocumentId = state.kind === "create" ? state.fileDocumentId : null;

  return {
    openCreate: (id = null) => show({ kind: "create", fileDocumentId: id }),
    openRename: (folder) => show({ kind: "rename", folder }),
    openDelete: (folder, documentCount) => show({ kind: "delete", folder, documentCount }),
    element: (
      <>
        <FolderNameDialog
          session={session}
          open={open && (state.kind === "create" || state.kind === "rename")}
          onOpenChange={setOpen}
          folder={state.kind === "rename" ? state.folder : null}
          onCreated={(folder) => {
            if (fileDocumentId) move.mutate({ documentId: fileDocumentId, folderId: folder.id });
          }}
        />
        <DeleteFolderDialog
          open={open && state.kind === "delete"}
          onOpenChange={setOpen}
          folder={state.kind === "delete" ? state.folder : null}
          documentCount={state.kind === "delete" ? state.documentCount : 0}
          returnFocus={returnFocus}
        />
      </>
    ),
  };
}
