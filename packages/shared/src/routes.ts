// API paths, relative to the API origin (NEXT_PUBLIC_API_URL in the web app).
// Both apps import this map so a path is never spelled twice.
//
// Method  Path                                   Body                    Response
// GET     /health                                -                       { ok: true }
// GET     /ready                                 -                       { ok, database: ok|error, config: ok|missing, paid: enabled|disabled_no_key|disabled_no_cap } (503 if the database or config fails)
// GET     /documents                             -                       DocumentList
// POST    /documents                             CreateUploadRequest     CreateUploadResponse (201)
// GET     /documents/:id                         -                       DocumentDetail
// DELETE  /documents/:id                         -                       DeleteResponse (202)
// POST    /documents/:id/versions                CreateUploadRequest     CreateUploadResponse (201); 409 if one is in flight
// POST    /documents/:id/versions/:vid/complete  -                       CompleteUploadResponse
// DELETE  /documents/:id/versions/:vid           -                       204; cancels an upload or indexing in flight
// GET     /documents/:id/file                    -                       FileUrl
// POST    /documents/:id/brief                   -                       202; re-enqueues a skipped or failed brief (503 budget_reached)
// PATCH   /documents/:id/folder                  MoveDocumentRequest     204; folderId null unfiles
// POST    /samples                               -                       SampleResponse (201)
// POST    /imports/text                          ImportTextRequest       ImportResponse (201); blocks laid out as a PDF
// POST    /imports/url                           ImportUrlRequest        ImportResponse (201); a public web page or PDF
// POST    /imports/youtube                       ImportYoutubeRequest    ImportResponse (201); 409 fallback_consent_required without Gemini consent
// POST    /ask                                   AskRequest              text/event-stream of ServerEvent
// POST    /tools/:kind                           ToolRequest             text/event-stream of ToolEvent
// GET     /conversations                         -                       ConversationList
// GET     /conversations/:id                     -                       ConversationDetail
// DELETE  /conversations/:id                     -                       204
// GET     /folders                               -                       FolderList
// POST    /folders                               CreateFolderRequest     Folder (201)
// PATCH   /folders/:id                           RenameFolderRequest     Folder
// DELETE  /folders/:id                           -                       204; its documents stay, unfiled
// GET     /receipts                              -                       ReceiptList
// GET     /receipts/:id                          -                       Receipt
// GET     /usage                                 -                       Usage
// GET     /settings                              -                       Settings
// PATCH   /settings                              UpdateSettingsRequest   Settings
// DELETE  /account                               DeleteAccountRequest    DeleteResponse (202)
//
// Server-only (bearer JOB_RUNNER_SECRET or CRON_SECRET, never called by the web app):
// POST    /internal/jobs/run                     -                       202 or 204
// GET     /internal/cron/tick                    -                       { ok: true }
// GET     /internal/usage                        -                       operator JSON
//
// Every route except /health, /ready and /internal/* needs `Authorization: Bearer <Supabase access token>`.
// Errors are ErrorBody with the status codes listed in apps/api/src/lib/errors.ts.

export const API_ROUTES = {
  health: "/health",
  ready: "/ready",
  documents: "/documents",
  document: (id: string) => `/documents/${encodeURIComponent(id)}`,
  documentVersions: (id: string) => `/documents/${encodeURIComponent(id)}/versions`,
  documentVersion: (id: string, versionId: string) =>
    `/documents/${encodeURIComponent(id)}/versions/${encodeURIComponent(versionId)}`,
  completeVersion: (id: string, versionId: string) =>
    `/documents/${encodeURIComponent(id)}/versions/${encodeURIComponent(versionId)}/complete`,
  documentFile: (id: string) => `/documents/${encodeURIComponent(id)}/file`,
  documentBrief: (id: string) => `/documents/${encodeURIComponent(id)}/brief`,
  documentFolder: (id: string) => `/documents/${encodeURIComponent(id)}/folder`,
  samples: "/samples",
  importText: "/imports/text",
  importUrl: "/imports/url",
  importYoutube: "/imports/youtube",
  ask: "/ask",
  tool: (kind: string) => `/tools/${encodeURIComponent(kind)}`,
  conversations: "/conversations",
  conversation: (id: string) => `/conversations/${encodeURIComponent(id)}`,
  folders: "/folders",
  folder: (id: string) => `/folders/${encodeURIComponent(id)}`,
  receipts: "/receipts",
  receipt: (id: string) => `/receipts/${encodeURIComponent(id)}`,
  usage: "/usage",
  settings: "/settings",
  account: "/account",
} as const;

/** Server-only routes, mounted before requireAuth and guarded by bearer secrets. */
export const INTERNAL_ROUTES = {
  jobsRun: "/internal/jobs/run",
  cronTick: "/internal/cron/tick",
  usage: "/internal/usage",
} as const;
