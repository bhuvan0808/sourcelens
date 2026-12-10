import {
  API_ROUTES,
  CreateFolderRequest,
  type DocumentList,
  Folder,
  FolderList,
  MoveDocumentRequest,
  RenameFolderRequest,
} from "@sourcelens/shared";
import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import type { z } from "zod";

import { ApiError, apiFetch, isAbortError } from "@/lib/api/client";
import { queryKeys } from "@/lib/api/query-keys";

/**
 * Folders: the caller's own way of grouping documents (packages/shared/src/folders.ts). A folder
 * holds no text; deleting one leaves its documents in place, unfiled. The API answers 404 for
 * anything the caller does not own. Every change below is optimistic and rolls back on error.
 */

/** React Query keys for folders. The document list keeps its own key (`queryKeys.documents`). */
export const folderKeys = {
  all: ["folders"] as const,
};

type Opts = { signal?: AbortSignal };

/** Validates an outgoing body; a failure is surfaced as "invalid_input", like endpoints.ts. */
function checked<S extends z.ZodType>(schema: S, body: z.input<S>): z.output<S> {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new ApiError({
      status: 0,
      code: "invalid_input",
      message: "That folder name is not valid.",
      retryable: false,
    });
  }
  return parsed.data;
}

// ---------- Requests ----------

/** GET /folders, by name. */
export function listFolders({ signal }: Opts = {}): Promise<FolderList> {
  return apiFetch(API_ROUTES.folders, { schema: FolderList, signal });
}

/** POST /folders. 409 when the name is taken (ignoring case) or the folder limit is reached. */
export function createFolder(name: string, { signal }: Opts = {}): Promise<Folder> {
  return apiFetch(API_ROUTES.folders, {
    method: "POST",
    body: checked(CreateFolderRequest, { name }),
    schema: Folder,
    signal,
  });
}

/** PATCH /folders/:id. */
export function renameFolder(id: string, name: string, { signal }: Opts = {}): Promise<Folder> {
  return apiFetch(API_ROUTES.folder(id), {
    method: "PATCH",
    body: checked(RenameFolderRequest, { name }),
    schema: Folder,
    signal,
  });
}

/** DELETE /folders/:id (204). The documents in it stay, unfiled. */
export function deleteFolder(id: string, { signal }: Opts = {}): Promise<void> {
  return apiFetch(API_ROUTES.folder(id), { method: "DELETE", signal });
}

/** PATCH /documents/:id/folder (204). `null` takes the document out of its folder. */
export function moveDocumentToFolder(
  documentId: string,
  folderId: string | null,
  { signal }: Opts = {},
): Promise<void> {
  return apiFetch(API_ROUTES.documentFolder(documentId), {
    method: "PATCH",
    body: checked(MoveDocumentRequest, { folderId }),
    signal,
  });
}

// ---------- Helpers ----------

/** Same trimming the API does before it stores a name (whitespace runs become one space). */
export function cleanFolderName(raw: string): string {
  return raw.normalize("NFC").replace(/\s+/g, " ").trim();
}

/** True when `name` is already used by another folder, ignoring case (the API's rule). */
export function isFolderNameTaken(
  folders: readonly Folder[],
  name: string,
  exceptId?: string,
): boolean {
  const wanted = cleanFolderName(name).toLocaleLowerCase();
  return folders.some(
    (folder) => folder.id !== exceptId && folder.name.toLocaleLowerCase() === wanted,
  );
}

const OPTIMISTIC_PREFIX = "optimistic-";
let optimisticCount = 0;

/** A local id for a folder the API has not created yet (no crypto: it works over plain http too). */
function optimisticId(): string {
  optimisticCount += 1;
  return `${OPTIMISTIC_PREFIX}${Date.now().toString(36)}-${optimisticCount}`;
}

/** A folder shown before the API has created it: it cannot be renamed, deleted or filed into yet. */
export function isOptimisticFolder(folder: Pick<Folder, "id">): boolean {
  return folder.id.startsWith(OPTIMISTIC_PREFIX);
}

function byName(a: Folder, b: Folder): number {
  return a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true });
}

/** The user-safe sentence for a failed folder change: the API's own words where it has them. */
export function folderErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError) {
    if (error.code === "unauthorized") return "Your session has ended. Sign in again.";
    if (error.code === "not_found") return "That folder or document is no longer there.";
    if (
      (error.code === "conflict" || error.code === "invalid_input") &&
      error.message.trim().length > 0
    ) {
      return error.message;
    }
  }
  return fallback;
}

function reportFailure(error: unknown, fallback: string) {
  if (isAbortError(error)) return;
  toast.error(folderErrorMessage(error, fallback));
}

type Snapshot = { folders?: FolderList; documents?: DocumentList; withDocuments: boolean };

/**
 * The caches a change is about to touch, as they are now. The document list is taken only when
 * the change edits it, so rolling back a folder name never rewinds a newer document list.
 */
async function snapshot(queryClient: QueryClient, withDocuments: boolean): Promise<Snapshot> {
  // A refetch that started before this change would overwrite it when it lands.
  await Promise.all([
    queryClient.cancelQueries({ queryKey: folderKeys.all, exact: true }),
    withDocuments
      ? queryClient.cancelQueries({ queryKey: queryKeys.documents, exact: true })
      : undefined,
  ]);
  return {
    folders: queryClient.getQueryData<FolderList>(folderKeys.all),
    documents: withDocuments
      ? queryClient.getQueryData<DocumentList>(queryKeys.documents)
      : undefined,
    withDocuments,
  };
}

function restore(queryClient: QueryClient, previous: Snapshot | undefined) {
  if (!previous) return;
  queryClient.setQueryData(folderKeys.all, previous.folders);
  if (previous.withDocuments) queryClient.setQueryData(queryKeys.documents, previous.documents);
}

function settle(queryClient: QueryClient, documentsToo: boolean) {
  const work = [queryClient.invalidateQueries({ queryKey: folderKeys.all, exact: true })];
  if (documentsToo) {
    work.push(queryClient.invalidateQueries({ queryKey: queryKeys.documents, exact: true }));
  }
  return Promise.all(work);
}

function updateFolders(queryClient: QueryClient, update: (folders: Folder[]) => Folder[]) {
  queryClient.setQueryData<FolderList>(folderKeys.all, (old) =>
    old ? { folders: update([...old.folders]).sort(byName) } : old,
  );
}

function updateDocuments(
  queryClient: QueryClient,
  update: (doc: DocumentList["documents"][number]) => DocumentList["documents"][number],
) {
  queryClient.setQueryData<DocumentList>(queryKeys.documents, (old) =>
    old ? { documents: old.documents.map(update) } : old,
  );
}

// ---------- Hooks ----------

/** The caller's folders, by name. Pass `enabled: false` when there is no session. */
export function useFolders({ enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: folderKeys.all,
    queryFn: ({ signal }) => listFolders({ signal }),
    enabled,
  });
}

export function useCreateFolder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (name: string) => createFolder(cleanFolderName(name)),
    onMutate: async (name) => {
      const previous = await snapshot(queryClient, false);
      const optimistic: Folder = {
        id: optimisticId(),
        name: cleanFolderName(name),
        createdAt: new Date().toISOString(),
        documentCount: 0,
      };
      updateFolders(queryClient, (folders) => [...folders, optimistic]);
      return { previous, optimisticId: optimistic.id };
    },
    onSuccess: (folder, _name, context) => {
      updateFolders(queryClient, (folders) =>
        folders.map((existing) => (existing.id === context?.optimisticId ? folder : existing)),
      );
    },
    onError: (error, _name, context) => {
      restore(queryClient, context?.previous);
      reportFailure(error, "The folder could not be created. Try again.");
    },
    onSettled: () => settle(queryClient, false),
  });
}

export function useRenameFolder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) =>
      renameFolder(id, cleanFolderName(name)),
    onMutate: async ({ id, name }) => {
      const previous = await snapshot(queryClient, false);
      updateFolders(queryClient, (folders) =>
        folders.map((folder) =>
          folder.id === id ? { ...folder, name: cleanFolderName(name) } : folder,
        ),
      );
      return { previous };
    },
    onError: (error, _variables, context) => {
      restore(queryClient, context?.previous);
      reportFailure(error, "The folder could not be renamed. Try again.");
    },
    onSettled: () => settle(queryClient, false),
  });
}

export function useDeleteFolder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteFolder(id),
    onMutate: async (id) => {
      const previous = await snapshot(queryClient, true);
      updateFolders(queryClient, (folders) => folders.filter((folder) => folder.id !== id));
      // Its documents stay, unfiled.
      updateDocuments(queryClient, (doc) =>
        doc.folderId === id ? { ...doc, folderId: null } : doc,
      );
      return { previous };
    },
    onError: (error, _id, context) => {
      restore(queryClient, context?.previous);
      reportFailure(error, "The folder could not be deleted. Try again.");
    },
    onSettled: () => settle(queryClient, true),
  });
}

export function useMoveDocument() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ documentId, folderId }: { documentId: string; folderId: string | null }) =>
      moveDocumentToFolder(documentId, folderId),
    onMutate: async ({ documentId, folderId }) => {
      const previous = await snapshot(queryClient, true);
      const from =
        previous.documents?.documents.find((doc) => doc.id === documentId)?.folderId ?? null;
      updateDocuments(queryClient, (doc) => (doc.id === documentId ? { ...doc, folderId } : doc));
      if (from !== folderId) {
        updateFolders(queryClient, (folders) =>
          folders.map((folder) => {
            if (folder.id === from) {
              return { ...folder, documentCount: Math.max(0, folder.documentCount - 1) };
            }
            if (folder.id === folderId) {
              return { ...folder, documentCount: folder.documentCount + 1 };
            }
            return folder;
          }),
        );
      }
      return { previous };
    },
    onError: (error, _variables, context) => {
      restore(queryClient, context?.previous);
      reportFailure(error, "The document could not be moved. Try again.");
    },
    onSettled: () => settle(queryClient, true),
  });
}
