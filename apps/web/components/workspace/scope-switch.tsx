"use client";

import type { DocumentSummary } from "@sourcelens/shared";
import { cn } from "cn";
import { ChevronDownIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { MAX_SCOPE_DOCUMENTS, type ScopeSelection } from "@/components/workspace/scope";
import { formatCount } from "@/lib/format";

function isReady(doc: DocumentSummary): boolean {
  return doc.status === "active" && doc.activeVersion !== null;
}

/** "This document", "All documents", "Supplier Agreement" or "3 documents". */
export function scopeLabel(
  selection: ScopeSelection,
  documents: readonly DocumentSummary[] | undefined,
): string {
  switch (selection.kind) {
    case "document":
      return "This document";
    case "all":
      return "All documents";
    case "chosen": {
      if (selection.ids.length === 1) {
        const doc = documents?.find((candidate) => candidate.id === selection.ids[0]);
        return doc?.title ?? "1 document";
      }
      return `${formatCount(selection.ids.length)} documents`;
    }
  }
}

/**
 * The scope switch (IMPLEMENTATION 14.3, top bar): this document, all documents, or chosen
 * documents. The ticks always show which documents a question would search.
 */
export function ScopeSwitch({
  selection,
  docId,
  documents,
  onChange,
  className,
}: {
  selection: ScopeSelection;
  docId: string | null;
  documents: readonly DocumentSummary[] | undefined;
  onChange: (selection: ScopeSelection) => void;
  className?: string;
}) {
  const ready = (documents ?? []).filter(isReady);
  const readyIds = ready.map((doc) => doc.id);
  const searched = new Set(
    selection.kind === "all"
      ? readyIds
      : selection.kind === "document"
        ? docId
          ? [docId]
          : []
        : selection.ids,
  );
  const atLimit = searched.size >= MAX_SCOPE_DOCUMENTS;

  const choose = (ids: string[]) => {
    if (ids.length === 0) return;
    onChange({ kind: "chosen", ids: ids.slice(0, MAX_SCOPE_DOCUMENTS) });
  };

  const toggle = (id: string, checked: boolean) => {
    const next = checked ? [...searched, id] : [...searched].filter((other) => other !== id);
    choose(next);
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="outline"
            size="sm"
            className={cn("max-w-64 min-w-0 justify-start", className)}
          />
        }
      >
        <span className="text-muted-foreground">Asking:</span>
        <span className="min-w-0 truncate">{scopeLabel(selection, documents)}</span>
        <ChevronDownIcon aria-hidden="true" className="ml-auto" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Questions search</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={selection.kind}
            onValueChange={(value: ScopeSelection["kind"]) => {
              if (value === "document") onChange({ kind: "document" });
              else if (value === "all") onChange({ kind: "all" });
              else choose([...searched].length > 0 ? [...searched] : readyIds);
            }}
          >
            <DropdownMenuRadioItem value="document" disabled={!docId} closeOnClick>
              This document
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="all" closeOnClick>
              All documents
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="chosen" disabled={ready.length === 0}>
              Chosen documents
            </DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
        {ready.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuLabel>Choose documents</DropdownMenuLabel>
              {ready.map((doc) => {
                const checked = searched.has(doc.id);
                const onlyOne = checked && searched.size === 1;
                return (
                  <DropdownMenuCheckboxItem
                    key={doc.id}
                    checked={checked}
                    disabled={onlyOne || (!checked && atLimit)}
                    onCheckedChange={(next) => toggle(doc.id, next)}
                  >
                    <span className="min-w-0 truncate">{doc.title}</span>
                  </DropdownMenuCheckboxItem>
                );
              })}
              <p className="px-2.5 pt-1 pb-2 type-meta text-muted-foreground">
                At least one, at most {MAX_SCOPE_DOCUMENTS}. Documents still being indexed are not
                listed.
              </p>
            </DropdownMenuGroup>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
