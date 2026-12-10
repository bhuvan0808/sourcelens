"use client";

import { cn } from "cn";
import { ArrowRightIcon, PlusIcon, UploadIcon } from "lucide-react";
import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { type FileRejection, useDropzone } from "react-dropzone";

import { FreeProviderConsentDialog } from "@/components/consent/free-provider-consent";
import { HOME_FILE_ACCEPT, HOME_FILE_TYPES_LABEL } from "@/components/home/tool-card";
import { GuestCaptcha, type GuestCaptchaHandle } from "@/components/import/guest-captcha";
import { ImportErrorMessage } from "@/components/import/import-error";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { AuthActionError } from "@/lib/auth/client";
import { useOptionalViewer } from "@/lib/auth/viewer-context";
import { classifyPaste } from "@/lib/import/files";
import { useImportSource } from "@/lib/import/use-import-source";

const PASTE_LABELS = {
  youtube: "YouTube video",
  web: "Web page or PDF link",
  text: "Text",
} as const;

/**
 * "Add" for the library header: a dialog with the home's dropzone and paste box, for every
 * source kind (files, a web page or PDF link, a YouTube video, pasted text). A finished import
 * closes the dialog and opens the new document in the workspace.
 */
export function ImportButton({ className }: { className?: string }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        // Closing mid-import would hide its progress; the import keeps the dialog open.
        if (!busy) setOpen(next);
      }}
    >
      <Button className={className} onClick={() => setOpen(true)}>
        <PlusIcon aria-hidden="true" data-icon="inline-start" />
        Add
      </Button>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Add a source</DialogTitle>
          <DialogDescription>
            Drop a file, or paste a link to a web page, a PDF or a YouTube video, or some text.
          </DialogDescription>
        </DialogHeader>
        {open ? <ImportBox onBusyChange={setBusy} onImported={() => setOpen(false)} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function ImportBox({
  onBusyChange,
  onImported,
}: {
  onBusyChange: (busy: boolean) => void;
  onImported: () => void;
}) {
  const ids = useId();
  const viewer = useOptionalViewer();
  const captchaRef = useRef<GuestCaptchaHandle>(null);
  const [value, setValue] = useState("");
  const [rejected, setRejected] = useState<string | null>(null);

  const importer = useImportSource({
    tool: "chat",
    onImported,
    getCaptchaToken: async () => {
      const captcha = captchaRef.current;
      if (!captcha) {
        throw new AuthActionError(
          "The security check could not run. Reload the page, or sign in with Google.",
        );
      }
      return captcha.getToken();
    },
  });

  const busy = importer.busy;
  useEffect(() => {
    onBusyChange(busy);
  }, [busy, onBusyChange]);

  const onDrop = (accepted: File[], rejections: FileRejection[]) => {
    setRejected(
      rejections.length > 0
        ? `${rejections.length === 1 ? "One file was" : `${rejections.length} files were`} not added. Use ${HOME_FILE_TYPES_LABEL} files.`
        : null,
    );
    if (accepted.length > 0) importer.importFiles(accepted);
  };

  const { getRootProps, getInputProps, open, isDragActive } = useDropzone({
    onDrop,
    accept: HOME_FILE_ACCEPT,
    multiple: true,
    noClick: true,
    noKeyboard: true,
    disabled: busy,
  });

  const kind = classifyPaste(value);
  const submit = () => {
    const text = value.trim();
    if (!text || busy) return;
    importer.importPaste(text);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submit();
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div
        {...getRootProps({
          className: cn(
            "flex min-h-36 flex-col items-center justify-center gap-3 rounded-2xl border-[1.5px] border-dashed border-primary-border p-6 text-center dropzone-fill transition-colors duration-150",
            isDragActive && "border-solid border-ring bg-primary-soft",
            busy && "opacity-60",
          ),
        })}
      >
        <input {...getInputProps({ "aria-label": "Choose files to add" })} />
        <p className="flex flex-wrap items-center justify-center gap-2 type-ui text-foreground-soft">
          {isDragActive ? (
            "Drop to add"
          ) : (
            <>
              Drop a file or
              <Button variant="outline" onClick={open} disabled={busy}>
                Upload
                <UploadIcon aria-hidden="true" data-icon="inline-end" />
              </Button>
            </>
          )}
        </p>
        <p className="type-ui-sm text-muted-foreground">{HOME_FILE_TYPES_LABEL}</p>
      </div>

      <div className="flex flex-col gap-3 rounded-2xl border border-input bg-input-background p-4 transition-colors duration-150 focus-within:border-ring focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring">
        <label htmlFor={`${ids}-paste`} className="sr-only">
          Paste a link or text
        </label>
        <textarea
          id={`${ids}-paste`}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={onKeyDown}
          placeholder="Paste a link or text"
          rows={3}
          aria-describedby={`${ids}-hint`}
          className="min-h-16 w-full resize-none bg-transparent text-base text-foreground outline-none placeholder:text-muted-foreground focus-visible:outline-none pointer-fine:text-sm"
        />
        <div className="flex flex-wrap items-center gap-2">
          <p id={`${ids}-hint`} className="min-w-0 flex-1 type-ui-sm text-muted-foreground">
            {kind ? PASTE_LABELS[kind] : "Enter adds it; Shift+Enter starts a new line."}
          </p>
          <Button size="sm" onClick={submit} disabled={busy || !value.trim()}>
            Add
            <ArrowRightIcon aria-hidden="true" data-icon="inline-end" />
          </Button>
        </div>
      </div>

      {viewer ? null : <GuestCaptcha ref={captchaRef} />}

      <div className="min-h-5 type-ui-sm">
        {importer.error ? (
          <p role="alert">
            <ImportErrorMessage error={importer.error} onRetry={importer.retry} />
          </p>
        ) : rejected ? (
          <p role="alert" className="text-foreground">
            {rejected}
          </p>
        ) : (
          <p role="status" aria-live="polite" className="text-muted-foreground">
            {importer.status}
          </p>
        )}
      </div>

      <FreeProviderConsentDialog {...importer.consentDialog} />
    </div>
  );
}
