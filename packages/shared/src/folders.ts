// Contracts for folders: a user's own way of grouping documents. A folder holds no text; deleting
// it leaves its documents in place, unfiled. Owners only (invariants 1 to 4): a folder or document
// the caller does not own answers 404.
import { z } from "zod";

export const FOLDER_LIMITS = { maxFolders: 50, maxNameLength: 80 } as const;

const FolderName = z.string().trim().min(1).max(FOLDER_LIMITS.maxNameLength);

export const Folder = z.object({
  id: z.uuid(),
  name: z.string(),
  createdAt: z.iso.datetime(),
  /** Active documents filed in this folder. */
  documentCount: z.number().int().nonnegative(),
});
export type Folder = z.infer<typeof Folder>;

/** GET /folders, by name. */
export const FolderList = z.object({ folders: z.array(Folder) });
export type FolderList = z.infer<typeof FolderList>;

/** POST /folders (201 Folder). 409 conflict when the name is taken, ignoring case. */
export const CreateFolderRequest = z.object({ name: FolderName });
export type CreateFolderRequest = z.infer<typeof CreateFolderRequest>;

/** PATCH /folders/:id (200 Folder). DELETE /folders/:id answers 204. */
export const RenameFolderRequest = z.object({ name: FolderName });
export type RenameFolderRequest = z.infer<typeof RenameFolderRequest>;

/** PATCH /documents/:id/folder (204). null takes the document out of its folder. */
export const MoveDocumentRequest = z.object({ folderId: z.uuid().nullable() });
export type MoveDocumentRequest = z.infer<typeof MoveDocumentRequest>;
