"use client";

import type { DocumentSummary } from "@sourcelens/shared";
import { useMutation, useQuery } from "@tanstack/react-query";
import { LoaderCircleIcon, Trash2Icon } from "lucide-react";
import { type FormEvent, useId, useRef, useState } from "react";

import { SettingsCard } from "@/components/account/settings-card";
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
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Kbd } from "@/components/ui/kbd";
import { deleteAccount, listConversations, listDocuments } from "@/lib/api/endpoints";
import { queryKeys } from "@/lib/api/query-keys";
import type { Viewer } from "@/lib/auth/viewer";
import { pluralize } from "@/lib/format";

/** The phrase the API requires (DeleteAccountRequest). */
const CONFIRM_PHRASE = "delete my account";

/** Case, surrounding spaces and doubled spaces are forgiven; the words are not. */
function matchesPhrase(typed: string): boolean {
  return typed.trim().replace(/\s+/g, " ").toLowerCase() === CONFIRM_PHRASE;
}

/** "3 documents (1 sample), with every version, file, page and passage", once the list loads. */
function documentsLine(documents: readonly DocumentSummary[] | undefined): string {
  const rest = "with every version, file, page and passage";
  if (!documents) return `Your documents, ${rest}`;
  if (documents.length === 0) return "No documents";
  const samples = documents.filter((doc) => doc.isSample).length;
  const note = samples > 0 ? ` (${pluralize(samples, "sample")})` : "";
  return `${pluralize(documents.length, "document")}${note}, ${rest}`;
}

function DeleteAccountDialog({
  open,
  onOpenChange,
  viewer,
  onDeleted,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  viewer: Viewer;
  onDeleted: () => void;
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const inputId = useId();
  const labelId = useId();
  const hintId = useId();
  const [typed, setTyped] = useState("");

  const documents = useQuery({
    queryKey: queryKeys.documents,
    queryFn: ({ signal }) => listDocuments({ signal }),
    enabled: open,
  });
  const conversations = useQuery({
    queryKey: queryKeys.conversations,
    queryFn: ({ signal }) => listConversations({ signal }),
    enabled: open,
  });

  const remove = useMutation({
    mutationFn: () => deleteAccount({ confirm: CONFIRM_PHRASE }),
    onSuccess: () => onDeleted(),
  });

  const pending = remove.isPending;
  const ready = matchesPhrase(typed);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (ready && !pending) remove.mutate();
  };

  const documentList = documents.data?.documents;
  const conversationCount = conversations.data?.conversations.length;

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (pending) return;
        if (!next) {
          setTyped("");
          remove.reset();
        }
        onOpenChange(next);
      }}
    >
      <AlertDialogContent initialFocus={cancelRef}>
        <form onSubmit={submit} className="grid gap-6">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete your account permanently?</AlertDialogTitle>
            <AlertDialogDescription>
              Everything below is removed for good, then the account itself. You are signed out of
              this browser straight away.
            </AlertDialogDescription>
          </AlertDialogHeader>

          <ul className="flex flex-col border-y border-border type-ui text-foreground">
            <li className="border-b border-border py-2">{documentsLine(documentList)}</li>
            <li className="border-b border-border py-2">
              {conversationCount === undefined
                ? "Your conversations and every saved answer in them"
                : conversationCount === 0
                  ? "No conversations"
                  : `${pluralize(conversationCount, "conversation")} and every saved answer in them`}
            </li>
            <li className="border-b border-border py-2">
              Your settings, usage records and deletion receipts
            </li>
            <li className="py-2 wrap-anywhere">
              {viewer.isGuest
                ? "This guest session"
                : `The account itself${viewer.email ? `, ${viewer.email}` : ""}`}
            </li>
          </ul>

          <p className="type-ui-sm text-muted-foreground">
            Copies you downloaded, and text already sent to AI providers to answer questions, are
            outside what deletion can reach. There is no receipt afterwards: receipts are removed
            with the account.
          </p>

          <div className="flex flex-col gap-2">
            <label
              id={labelId}
              htmlFor={inputId}
              className="type-ui-sm font-medium text-foreground"
            >
              {/* The phrase is checked in English, so a translated page must not change it. */}
              To confirm, type <Kbd translate="no">{CONFIRM_PHRASE}</Kbd>
            </label>
            <Input
              id={inputId}
              name="confirm"
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              disabled={pending}
              aria-describedby={hintId}
            />
            <p id={hintId} className="type-ui-sm text-muted-foreground">
              This cannot be undone.
            </p>
          </div>

          <InlineError error={remove.error} />

          <AlertDialogFooter>
            <AlertDialogCancel ref={cancelRef} disabled={pending}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              type="submit"
              variant="destructive"
              disabled={!ready || pending}
              focusableWhenDisabled
              aria-busy={pending || undefined}
              // While it is off, the label above says what turns it on.
              aria-describedby={ready ? undefined : labelId}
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
              Delete account permanently
            </AlertDialogAction>
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/**
 * Deleting the account (IMPLEMENTATION.md 9.3): what goes, a typed confirmation, then
 * DELETE /account. `onDeleted` swaps the page for the confirmation, which signs this browser out.
 */
export function DeleteAccountSection({
  viewer,
  onDeleted,
}: {
  viewer: Viewer;
  onDeleted: () => void;
}) {
  const [open, setOpen] = useState(false);

  return (
    <SettingsCard id="delete-account-title" title="Delete your account" icon={Trash2Icon}>
      <div className="flex max-w-measure flex-col items-start gap-4">
        <p className="type-ui text-muted-foreground">
          Removes everything in this account: documents with every version, file, page and passage,
          conversations and saved answers, settings, usage records and receipts. Then the account
          itself is deleted. It cannot be undone.
        </p>
        <Button variant="destructive" onClick={() => setOpen(true)}>
          <Trash2Icon aria-hidden="true" data-icon="inline-start" />
          Delete account
        </Button>
      </div>
      <DeleteAccountDialog
        open={open}
        onOpenChange={setOpen}
        viewer={viewer}
        onDeleted={onDeleted}
      />
    </SettingsCard>
  );
}
