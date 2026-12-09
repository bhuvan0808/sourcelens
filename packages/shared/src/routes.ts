// API paths, relative to the API origin (NEXT_PUBLIC_API_URL in the web app).
// Both apps import this map so a path is never spelled twice.
//
// Method  Path                                   Body                    Response
// GET     /health                                -                       { ok: true }
// GET     /documents                             -                       DocumentList
// POST    /documents                             CreateUploadRequest     CreateUploadResponse (201)
// GET     /documents/:id                         -                       DocumentDetail
// DELETE  /documents/:id                         -                       DeleteResponse (202)
// POST    /documents/:id/versions                CreateUploadRequest     CreateUploadResponse (201); 409 if one is in flight
// POST    /documents/:id/versions/:vid/complete  -                       CompleteUploadResponse
// DELETE  /documents/:id/versions/:vid           -                       204; cancels an upload or indexing in flight
// GET     /documents/:id/file                    -                       FileUrl
// POST    /samples                               -                       SampleResponse (201)
// POST    /ask                                   AskRequest              text/event-stream of ServerEvent
// GET     /conversations                         -                       ConversationList
// GET     /conversations/:id                     -                       ConversationDetail
// DELETE  /conversations/:id                     -                       204
// GET     /receipts                              -                       ReceiptList
// GET     /receipts/:id                          -                       Receipt
// GET     /usage                                 -                       Usage
// GET     /settings                              -                       Settings
// PATCH   /settings                              UpdateSettingsRequest   Settings
// DELETE  /account                               DeleteAccountRequest    DeleteResponse (202)
//
// Every route except /health needs `Authorization: Bearer <Supabase access token>`.
// Errors are ErrorBody with the status codes listed in apps/api/src/lib/errors.ts.

export const API_ROUTES = {
  health: "/health",
  documents: "/documents",
  document: (id: string) => `/documents/${encodeURIComponent(id)}`,
  documentVersions: (id: string) => `/documents/${encodeURIComponent(id)}/versions`,
  documentVersion: (id: string, versionId: string) =>
    `/documents/${encodeURIComponent(id)}/versions/${encodeURIComponent(versionId)}`,
  completeVersion: (id: string, versionId: string) =>
    `/documents/${encodeURIComponent(id)}/versions/${encodeURIComponent(versionId)}/complete`,
  documentFile: (id: string) => `/documents/${encodeURIComponent(id)}/file`,
  samples: "/samples",
  ask: "/ask",
  conversations: "/conversations",
  conversation: (id: string) => `/conversations/${encodeURIComponent(id)}`,
  receipts: "/receipts",
  receipt: (id: string) => `/receipts/${encodeURIComponent(id)}`,
  usage: "/usage",
  settings: "/settings",
  account: "/account",
} as const;
