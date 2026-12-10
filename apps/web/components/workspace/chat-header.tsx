"use client";

import type { ConversationSummary } from "@sourcelens/shared";
import { CheckIcon, HistoryIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";

import { DeleteConversationDialog } from "@/components/conversation/conversation-list";
import { conversationInScope } from "@/components/conversation/scope";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { formatDateTime } from "@/lib/format";

/** How many conversations the history menu lists; the sidebar's Chats has the rest. */
const HISTORY_LIMIT = 15;

function titleOf(conversation: Pick<ConversationSummary, "title">): string {
  const title = conversation.title.trim();
  return title.length > 0 ? title : "Untitled conversation";
}

/**
 * The Chat tab's header: a small history menu with the conversations about the documents in
 * scope (newest first; a conversation asked across all documents belongs to every scope) and a
 * way to delete the open one for good (confirmed, with what is removed), and "New chat".
 */
export function ChatHeader({
  conversations,
  scopeIds,
  activeId,
  onSelect,
}: {
  conversations: readonly ConversationSummary[] | undefined;
  /** The scope; empty means every document. */
  scopeIds: readonly string[];
  activeId: string | null;
  /** Null starts a new conversation. */
  onSelect: (id: string | null) => void;
}) {
  const inScope = (conversations ?? [])
    .filter((conversation) => conversationInScope(conversation, scopeIds))
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
    .slice(0, HISTORY_LIMIT);
  const active = activeId ? conversations?.find((item) => item.id === activeId) : undefined;
  const [deleting, setDeleting] = useState<ConversationSummary | null>(null);

  return (
    <div className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2">
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button variant="ghost" size="sm" className="min-w-0 max-w-[70%] justify-start" />
          }
        >
          <HistoryIcon aria-hidden="true" />
          <span className="min-w-0 truncate">{active ? titleOf(active) : "History"}</span>
          <span className="sr-only">{active ? ", show chat history" : " of chats"}</span>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-80">
          <DropdownMenuGroup>
            <DropdownMenuLabel>Chats about these documents</DropdownMenuLabel>
            {inScope.length === 0 ? (
              <p className="px-2.5 pt-1 pb-2 type-ui-sm text-muted-foreground">No chats yet.</p>
            ) : (
              inScope.map((conversation) => (
                <DropdownMenuItem
                  key={conversation.id}
                  onClick={() => onSelect(conversation.id)}
                  className="items-start"
                >
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate">{titleOf(conversation)}</span>
                    <span className="type-meta text-muted-foreground">
                      {formatDateTime(conversation.updatedAt)}
                    </span>
                  </span>
                  {conversation.id === activeId ? (
                    <CheckIcon aria-label="Open now" className="mt-0.5 size-4 shrink-0" />
                  ) : null}
                </DropdownMenuItem>
              ))
            )}
          </DropdownMenuGroup>
          {active ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onClick={() => setDeleting(active)}>
                <Trash2Icon aria-hidden="true" />
                Delete this chat
              </DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      <DeleteConversationDialog
        conversation={deleting}
        onClose={() => setDeleting(null)}
        onDeleted={(id) => {
          if (id === activeId) onSelect(null);
        }}
      />
      <Button variant="outline" size="sm" className="ml-auto" onClick={() => onSelect(null)}>
        <PlusIcon aria-hidden="true" />
        New chat
      </Button>
    </div>
  );
}
