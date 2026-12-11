"use client";

import type { DocumentDetail, DocumentSummary, VersionSummary } from "@sourcelens/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { LoaderCircleIcon, Trash2Icon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef } from "react";

import { versionLabel } from "@/components/library/document-state";
import { InlineError } from "@/components/library/inline-error";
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
import { isApiError } from "@/lib/api/client";
import { deleteDocument, getDocument } from "@/lib/api/endpoints";
import { queryKeys } from "@/lib/api/query-keys";
import { pluralize } from "@/lib/format";

interface Scope {
  versions: VersionSummary[];
  /** Pages still stored across those versions; null when no version has been read yet. */
  pages: number | null;
}

/** What a deletion removes, from the full version list when it has loaded, else the summary. */
function deletionScope(doc: DocumentSummary, detail: DocumentDetail | undefined): Scope {
  const versions =
    detail?.versions ??
    [doc.activeVersion, doc.pendingVersion].filter((v): v is VersionSummary => v !== null);
  const counted = versions.filter((v) => v.status !== "purged" && v.pageCount !== null);
  const pages = counted.length > 0 ? counted.reduce((sum, v) => sum + (v.pageCount ?? 0), 0) : null;
  return { versions: [...versions].sort((a, b) => a.versionNo - b.versionNo), pages };
}

function versionsPhrase(versions: VersionSummary[]): string {
  if (versions.length === 0) return "Its unfinished upload";
  const count = pluralize(versions.length, "version");
  const files = versions.length === 1 ? "its file" : "their files";
  if (versions.length > 4) return `${count} and ${files}`;
  return `${count} (${versions.map(versionLabel).join(", ")}) and ${files}`;
}

/**
 * IMPLEMENTATION.md 9.2: a confirmation that lists exactly what will be removed, with counts, then
 * DELETE /documents/:id and on to its receipt. Focus starts on Cancel (DESIGN.md section 5).
 */
export function DeleteDocumentDialog({
  document,
  open,
  onOpenChange,
}: {
  /** Kept while the dialog closes, so its text does not vanish mid-animation. */
  document: DocumentSummary | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const cancelRef = useRef<HTMLButtonElement>(null);
  const documentId = document?.id ?? "";

  const detail = useQuery({
    queryKey: queryKeys.document(documentId),
    queryFn: ({ signal }) => getDocument(documentId, { signal }),
    enabled: open && documentId !== "",
  });

  const remove = useMutation({
    mutationFn: (id: string) => deleteDocument(id),
    onSuccess: ({ receiptId }, id) => {
      // Nothing of the document stays in this tab: its bytes and detail leave the cache now.
      queryClient.removeQueries({ queryKey: queryKeys.documentFile(id) });
      queryClient.removeQueries({ queryKey: queryKeys.document(id) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.documents });
      void queryClient.invalidateQueries({ queryKey: queryKeys.usage });
      void queryClient.invalidateQueries({ queryKey: queryKeys.conversations });
      void queryClient.invalidateQueries({ queryKey: queryKeys.receipts });
      onOpenChange(false);
      router.push(`/receipts/${encodeURIComponent(receiptId)}`);
    },
    onError: (error) => {
      // Already gone (another tab, or a deletion already under way): the list should say so.
      if (isApiError(error) && error.code === "not_found") {
        void queryClient.invalidateQueries({ queryKey: queryKeys.documents });
      }
    },
  });

  const pending = remove.isPending;
  const scope = document ? deletionScope(document, detail.data) : null;

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (pending) return;
        if (!next) remove.reset();
        onOpenChange(next);
      }}
    >
      <AlertDialogContent initialFocus={cancelRef}>
        {document && scope && (
          <>
            <AlertDialogHeader>
              <AlertDialogTitle className="wrap-anywhere">
                Delete {document.title} permanently?
              </AlertDialogTitle>
              <AlertDialogDescription>
                It stops answering questions straight away. Then everything below is removed for
                good, and a receipt records what was removed.
              </AlertDialogDescription>
            </AlertDialogHeader>

            <ul className="flex flex-col rounded-xl border border-border bg-muted px-4 type-ui text-foreground">
              <li className="border-b border-border py-2.5">{versionsPhrase(scope.versions)}</li>
              <li className="border-b border-border py-2.5">
                {scope.pages !== null
                  ? `${pluralize(scope.pages, "page")} and every passage indexed from them`
                  : "Every page and passage indexed from it"}
              </li>
              <li className="border-b border-border py-2.5">Its brief</li>
              <li className="py-2.5">Every saved answer that cited it</li>
            </ul>

            <p className="type-ui-sm text-muted-foreground">
              {document.isSample
                ? "This is a sample. You can add the samples again at any time."
                : "Copies you downloaded, and text already sent to AI providers to answer questions, are outside what deletion can reach. The receipt explains."}
            </p>

            <InlineError error={remove.error} />

            <AlertDialogFooter>
              <AlertDialogCancel ref={cancelRef} disabled={pending}>
                Cancel
              </AlertDialogCancel>
              <AlertDialogAction
                variant="destructive"
                disabled={pending}
                aria-busy={pending || undefined}
                onClick={() => remove.mutate(document.id)}
              >
                {pending ? (
                  <LoaderCircleIcon
                    aria-hidden="true"
                    data-icon="inline-start"
                    className="animate-spin motion-reduce:animate-none"
                  />
                ) : (
                  <Trash2Icon aria-hidden="true" data-icon="inline-start" />
                )}
                Delete permanently
              </AlertDialogAction>
            </AlertDialogFooter>
          </>
        )}
      </AlertDialogContent>
    </AlertDialog>
  );
}
