"use client";

import type {
  ConversationList as ConversationListData,
  ConversationSummary,
} from "@sourcelens/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { cn } from "cn";
import { PlusIcon, Trash2Icon } from "lucide-react";
import type * as React from "react";
import { useId, useRef, useState } from "react";
import { toast } from "sonner";

import { ErrorState } from "@/components/common/error-state";
import { LoadingRows } from "@/components/common/loading-rows";
import { StatusLine } from "@/components/common/status-line";
import { conversationInScope, scopeKind } from "@/components/conversation/scope";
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
import { deleteConversation, getConversation, listConversations } from "@/lib/api/endpoints";
import { describeError } from "@/lib/api/errors";
import { queryKeys } from "@/lib/api/query-keys";
import { formatDateTime, pluralize } from "@/lib/format";

export interface ConversationListProps {
  documentIds: string[];
  activeId: string | null;
  /** Null means start a new conversation. */
  onSelect: (id: string | null) => void;
  className?: string;
}

const EMPTY_TEXT = {
  one: "No conversations about this document yet.",
  several: "No conversations about these documents yet.",
  all: "No conversations yet.",
} as const;

function titleOf(conversation: Pick<ConversationSummary, "title">): string {
  const title = conversation.title.trim();
  return title.length > 0 ? title : "Untitled conversation";
}

/**
 * The conversations about the documents in scope, newest first, with a way to start a new one
 * and to delete one for good. A conversation asked across all documents belongs to every scope.
 */
export function ConversationList({
  documentIds,
  activeId,
  onSelect,
  className,
}: ConversationListProps): React.JSX.Element {
  const headingId = useId();
  const [deleting, setDeleting] = useState<ConversationSummary | null>(null);

  const query = useQuery({
    queryKey: queryKeys.conversations,
    queryFn: ({ signal }) => listConversations({ signal }),
  });

  const conversations = (query.data?.conversations ?? [])
    .filter((conversation) => conversationInScope(conversation, documentIds))
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));

  let body: React.ReactNode;
  if (query.isPending) {
    body = <LoadingRows rows={3} label="Loading conversations" className="px-4" />;
  } else if (query.isError) {
    body = (
      <ErrorState error={query.error} onRetry={() => void query.refetch()} className="mx-4 my-3" />
    );
  } else if (conversations.length === 0) {
    body = (
      <p className="px-4 py-3 type-ui-sm text-muted-foreground">
        {EMPTY_TEXT[scopeKind(documentIds)]} Questions you ask are kept here until you delete them.
      </p>
    );
  } else {
    body = (
      <ul aria-labelledby={headingId} className="flex flex-col">
        {conversations.map((conversation) => (
          <ConversationRow
            key={conversation.id}
            conversation={conversation}
            active={conversation.id === activeId}
            onSelect={() => onSelect(conversation.id)}
            onDelete={() => setDeleting(conversation)}
          />
        ))}
      </ul>
    );
  }

  return (
    <section aria-labelledby={headingId} className={cn("flex min-h-0 flex-col", className)}>
      <div className="flex items-center justify-between gap-3 px-4 py-3">
        <h2 id={headingId} className="type-label text-muted-foreground">
          Conversations
        </h2>
        <Button variant="outline" size="sm" onClick={() => onSelect(null)}>
          <PlusIcon aria-hidden="true" data-icon="inline-start" />
          {/* The rail is narrow: the full name is kept for assistive technology. */}
          New<span className="sr-only"> conversation</span>
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto border-t border-rule">{body}</div>
      <DeleteConversationDialog
        conversation={deleting}
        onClose={() => setDeleting(null)}
        onDeleted={(id) => {
          if (id === activeId) onSelect(null);
        }}
      />
    </section>
  );
}

function ConversationRow({
  conversation,
  active,
  onSelect,
  onDelete,
}: {
  conversation: ConversationSummary;
  active: boolean;
  onSelect: () => void;
  onDelete: () => void;
}) {
  const title = titleOf(conversation);
  return (
    <li
      data-active={active ? "" : undefined}
      className="flex items-stretch border-b border-l-2 border-b-rule border-l-transparent data-active:border-l-primary data-active:bg-accent"
    >
      <button
        type="button"
        onClick={onSelect}
        aria-current={active ? "true" : undefined}
        className="flex min-w-0 flex-1 cursor-pointer flex-col items-start gap-0.5 py-3 pr-2 pl-3.5 text-left hover:bg-accent focus-ring-inset"
      >
        <span className="w-full truncate type-ui font-medium text-foreground">{title}</span>
        <time dateTime={conversation.updatedAt} className="type-meta text-muted-foreground">
          {formatDateTime(conversation.updatedAt)}
        </time>
      </button>
      <Button
        variant="ghost"
        size="icon-sm"
        onClick={onDelete}
        aria-label={`Delete conversation: ${title}`}
        className="my-auto mr-2 text-muted-foreground hover:text-foreground"
      >
        <Trash2Icon aria-hidden="true" />
      </Button>
    </li>
  );
}

/**
 * DESIGN.md section 5, "Dialogs": a destructive dialog lists exactly what will be removed, with
 * counts, and focus starts on Cancel. The documents are never touched.
 */
export function DeleteConversationDialog({
  conversation,
  onClose,
  onDeleted,
}: {
  conversation: ConversationSummary | null;
  onClose: () => void;
  onDeleted: (id: string) => void;
}) {
  const queryClient = useQueryClient();
  const cancelRef = useRef<HTMLButtonElement>(null);
  // Keep the last conversation while the dialog animates closed.
  const [shown, setShown] = useState<ConversationSummary | null>(conversation);
  if (conversation !== null && conversation !== shown) setShown(conversation);

  const open = conversation !== null;
  const id = shown?.id ?? null;

  const detail = useQuery({
    queryKey: queryKeys.conversation(id ?? "none"),
    queryFn: ({ signal }) => getConversation(id ?? "", { signal }),
    enabled: open && id !== null,
  });
  const turns = detail.data?.turns.length ?? null;

  const remove = useMutation({
    mutationFn: (conversationId: string) => deleteConversation(conversationId),
    onSuccess: (_result, conversationId) => {
      onDeleted(conversationId);
      queryClient.setQueryData<ConversationListData>(queryKeys.conversations, (list) =>
        list
          ? { conversations: list.conversations.filter((item) => item.id !== conversationId) }
          : list,
      );
      queryClient.removeQueries({ queryKey: queryKeys.conversation(conversationId), exact: true });
      void queryClient.invalidateQueries({ queryKey: queryKeys.conversations, exact: true });
      toast.success("Conversation deleted.");
      onClose();
    },
  });

  const title = shown ? titleOf(shown) : "";

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (next || remove.isPending) return;
        remove.reset();
        onClose();
      }}
    >
      <AlertDialogContent initialFocus={cancelRef}>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete this conversation?</AlertDialogTitle>
          <AlertDialogDescription>This permanently removes:</AlertDialogDescription>
        </AlertDialogHeader>
        <ul className="flex list-disc flex-col gap-1 pl-5 type-ui text-foreground marker:text-muted-foreground">
          <li className="wrap-break-word">The conversation &ldquo;{title}&rdquo;</li>
          <li>
            {turns === null
              ? "Every question in it, with its answer"
              : `${pluralize(turns, "question")}, with ${turns === 1 ? "its answer" : "their answers"}`}
          </li>
        </ul>
        <p className="type-ui text-muted-foreground">
          Your documents and their versions are not changed.
        </p>
        {remove.isError ? (
          <div role="alert">
            <StatusLine tone="danger">{describeError(remove.error).message}</StatusLine>
          </div>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel ref={cancelRef} disabled={remove.isPending}>
            Cancel
          </AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={remove.isPending || id === null}
            onClick={() => {
              if (id !== null) remove.mutate(id);
            }}
          >
            <Trash2Icon aria-hidden="true" />
            {remove.isPending ? "Deleting…" : "Delete conversation"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
