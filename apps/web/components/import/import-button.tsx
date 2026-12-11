"use client";

import { cn } from "cn";
import {
  ArrowRightIcon,
  CircleAlertIcon,
  LoaderCircleIcon,
  PlusIcon,
  UploadIcon,
} from "lucide-react";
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

const SPINNER_CLASS = "animate-spin motion-reduce:animate-none";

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

  // The importer shows the accepted files' progress and, beside it, how many were refused.
  const onDrop = (accepted: File[], rejections: FileRejection[]) => {
    importer.importFiles(accepted, rejections.length);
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
              {/* Off while busy, but still focusable: a keyboard press keeps its place. */}
              <Button
                variant="outline"
                onClick={open}
                disabled={busy}
                focusableWhenDisabled
                aria-busy={importer.busyWith === "files" || undefined}
              >
                Upload
                {importer.busyWith === "files" ? (
                  <LoaderCircleIcon
                    aria-hidden="true"
                    data-icon="inline-end"
                    className={SPINNER_CLASS}
                  />
                ) : (
                  <UploadIcon aria-hidden="true" data-icon="inline-end" />
                )}
              </Button>
            </>
          )}
        </p>
        <p className="type-ui-sm text-muted-foreground">{HOME_FILE_TYPES_LABEL}</p>
      </div>

      {/* The box draws the focus ring for its text field only; "Add" has a ring of its own. */}
      <div className="flex flex-col gap-3 rounded-2xl border border-input bg-input-background p-4 transition-colors duration-150 has-[textarea:focus-visible]:border-ring has-[textarea:focus-visible]:outline-2 has-[textarea:focus-visible]:outline-offset-2 has-[textarea:focus-visible]:outline-ring">
        <label htmlFor={`${ids}-paste`} className="sr-only">
          Paste a link or text
        </label>
        <textarea
          id={`${ids}-paste`}
          name="source"
          autoComplete="off"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={onKeyDown}
          placeholder="Paste a link or text…"
          rows={3}
          aria-describedby={`${ids}-hint`}
          className="min-h-16 w-full resize-none bg-transparent text-base text-foreground outline-none placeholder:text-muted-foreground focus-visible:outline-none pointer-fine:text-sm"
        />
        <div className="flex flex-wrap items-center gap-2">
          <p id={`${ids}-hint`} className="min-w-0 flex-1 type-ui-sm text-muted-foreground">
            {kind ? PASTE_LABELS[kind] : "Enter adds it; Shift+Enter starts a new line."}
          </p>
          <Button
            size="sm"
            onClick={submit}
            disabled={busy || !value.trim()}
            focusableWhenDisabled
            aria-busy={importer.busyWith === "paste" || undefined}
          >
            Add
            {importer.busyWith === "paste" ? (
              <LoaderCircleIcon
                aria-hidden="true"
                data-icon="inline-end"
                className={SPINNER_CLASS}
              />
            ) : (
              <ArrowRightIcon aria-hidden="true" data-icon="inline-end" />
            )}
          </Button>
        </div>
      </div>

      {viewer ? null : <GuestCaptcha ref={captchaRef} />}

      {/* What is happening (polite) and what went wrong (at once). The status region is always
          in the page, so its changes are announced. A file name can be one long word: it wraps. */}
      <div className="flex min-h-5 flex-col type-ui-sm wrap-anywhere">
        <p role="status" aria-live="polite" className="flex items-start gap-2 text-foreground-soft">
          {importer.status ? (
            <>
              {busy ? (
                <LoaderCircleIcon
                  aria-hidden="true"
                  className={cn("mt-px size-4 shrink-0 text-link", SPINNER_CLASS)}
                />
              ) : null}
              <span className="min-w-0">{importer.status}</span>
            </>
          ) : null}
        </p>
        {importer.error || importer.rejected ? (
          <div className={cn("flex flex-col gap-2", importer.status && "mt-2")}>
            {importer.error ? (
              <p role="alert">
                <ImportErrorMessage error={importer.error} onRetry={importer.retry} />
              </p>
            ) : null}
            {importer.rejected ? (
              <p role="alert" className="flex items-start gap-2 text-foreground">
                <CircleAlertIcon
                  aria-hidden="true"
                  className="mt-px size-4 shrink-0 text-status-error"
                />
                <span className="min-w-0">{importer.rejected}</span>
              </p>
            ) : null}
          </div>
        ) : null}
      </div>

      <FreeProviderConsentDialog {...importer.consentDialog} />
    </div>
  );
}
