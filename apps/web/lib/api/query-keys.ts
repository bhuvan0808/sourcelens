/**
 * React Query keys. Invalidate the broad key after a change: `queryKeys.documents` refetches the
 * list and every `document(id)`. `documentFile` has its own root so list invalidation never
 * re-downloads a PDF.
 */
export const queryKeys = {
  documents: ["documents"] as const,
  document: (documentId: string) => ["documents", documentId] as const,
  documentFile: (documentId: string) => ["document-file", documentId] as const,
  conversations: ["conversations"] as const,
  conversation: (conversationId: string) => ["conversations", conversationId] as const,
  receipts: ["receipts"] as const,
  receipt: (receiptId: string) => ["receipts", receiptId] as const,
  usage: ["usage"] as const,
  settings: ["settings"] as const,
};
