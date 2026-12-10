import {
  CreateFolderRequest,
  FOLDER_LIMITS,
  Folder,
  FolderList,
  MoveDocumentRequest,
  RenameFolderRequest,
} from "@sourcelens/shared";
import { Router } from "express";
import { auth } from "../http/auth.js";
import { parseWith, uuidParam } from "../http/validate.js";
import { HttpError, notFound } from "../lib/errors.js";
import { log } from "../lib/log.js";
import {
  cleanFolderName,
  countFolderDocuments,
  countFolders,
  createFolder,
  deleteFolder,
  listFolders,
  moveDocumentToFolder,
  renameFolder,
  toFolder,
} from "../repo/folders.js";

// Folders and filing documents in them. Mounted by create-app.ts; the contract is
// packages/shared/src/folders.ts. The caller comes only from the verified token (invariant 1);
// a folder or document the caller does not own answers 404 (invariant 4).
export const foldersRouter: Router = Router();

// Folder names are the user's own words: never cache them.
foldersRouter.use("/folders", (_req, res, next) => {
  res.setHeader("Cache-Control", "private, no-store");
  next();
});

const nameTaken = () => new HttpError("conflict", "You already have a folder with that name.");
const tooManyFolders = () =>
  new HttpError(
    "conflict",
    `You can have up to ${FOLDER_LIMITS.maxFolders} folders. Delete one to add another.`,
  );

/** The cleaned name, or 400 when nothing is left of it or it grew past the limit. */
function folderName(raw: string): string {
  const name = cleanFolderName(raw);
  if (name.length === 0 || name.length > FOLDER_LIMITS.maxNameLength) {
    throw new HttpError("invalid_input", "The request is not valid (name).");
  }
  return name;
}

foldersRouter.get("/folders", async (_req, res) => {
  const folders = await listFolders(auth(res).db);
  res.json(FolderList.parse({ folders }));
});

foldersRouter.post("/folders", async (req, res) => {
  const { userId, db } = auth(res);
  const name = folderName(parseWith(CreateFolderRequest, req.body).name);
  if ((await countFolders(db)) >= FOLDER_LIMITS.maxFolders) throw tooManyFolders();
  const folder = await createFolder(userId, name);
  if (!folder) throw nameTaken();
  // Requests at the same moment can all pass the check above. Each counts again after its own
  // insert and takes its folder back if the caller is now over the limit, so the limit holds.
  if ((await countFolders(db)) > FOLDER_LIMITS.maxFolders) {
    await deleteFolder(userId, folder.id);
    throw tooManyFolders();
  }
  log.info("folder_created", { folderId: folder.id });
  res.status(201).json(Folder.parse(folder));
});

foldersRouter.patch("/folders/:id", async (req, res) => {
  const { userId, db } = auth(res);
  const id = uuidParam(req.params.id);
  const name = folderName(parseWith(RenameFolderRequest, req.body).name);
  const result = await renameFolder(userId, id, name);
  if (result.status === "missing") throw notFound();
  if (result.status === "taken") throw nameTaken();
  const documentCount = await countFolderDocuments(db, id);
  log.info("folder_renamed", { folderId: id });
  res.json(Folder.parse(toFolder(result.row, documentCount)));
});

foldersRouter.delete("/folders/:id", async (req, res) => {
  const id = uuidParam(req.params.id);
  if (!(await deleteFolder(auth(res).userId, id))) throw notFound();
  log.info("folder_deleted", { folderId: id });
  res.status(204).end();
});

foldersRouter.patch("/documents/:id/folder", async (req, res) => {
  const documentId = uuidParam(req.params.id);
  const { folderId } = parseWith(MoveDocumentRequest, req.body);
  if (!(await moveDocumentToFolder(auth(res).userId, documentId, folderId))) throw notFound();
  log.info("document_filed", { documentId, folderId });
  res.status(204).end();
});
