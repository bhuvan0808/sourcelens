"use client";

import { useQuery } from "@tanstack/react-query";
import { MessageCircleIcon } from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";

import { relativeDate } from "@/components/shell/relative-date";
import { SidebarItem, SidebarNote, SidebarSection } from "@/components/shell/sidebar/sidebar-item";
import { listConversations } from "@/lib/api/endpoints";
import { queryKeys } from "@/lib/api/query-keys";

/** At most this many recent chats in the sidebar. */
const MAX_CHATS = 20;

/**
 * The signed-in person's recent chats, newest first. Each opens the workspace on the chat's first
 * document. Rendered only when there is a session: without one it makes no API call.
 */
export function SidebarChats({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const query = useQuery({
    queryKey: queryKeys.conversations,
    queryFn: ({ signal }) => listConversations({ signal }),
  });

  const chats = [...(query.data?.conversations ?? [])]
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
    .slice(0, MAX_CHATS);
  const currentChat = pathname === "/workspace" ? searchParams.get("c") : null;

  return (
    <SidebarSection id="sidebar-chats" title="Chats" icon={MessageCircleIcon}>
      {query.isPending ? (
        <SidebarNote>Loading chats…</SidebarNote>
      ) : query.isError ? (
        <SidebarNote>Chats could not be loaded.</SidebarNote>
      ) : chats.length === 0 ? (
        <SidebarNote>No chats yet</SidebarNote>
      ) : (
        <ul className="flex flex-col gap-0.5">
          {chats.map((chat) => {
            const params = new URLSearchParams();
            const firstDocument = chat.documentIds[0];
            if (firstDocument) params.set("doc", firstDocument);
            params.set("c", chat.id);
            return (
              <li key={chat.id}>
                <SidebarItem
                  href={`/workspace?${params.toString()}`}
                  active={currentChat === chat.id}
                  meta={relativeDate(chat.updatedAt)}
                  onNavigate={onNavigate}
                >
                  {chat.title || "Untitled chat"}
                </SidebarItem>
              </li>
            );
          })}
        </ul>
      )}
    </SidebarSection>
  );
}
