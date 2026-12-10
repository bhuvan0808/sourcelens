"use client";

import { ChevronDownIcon, MonitorPlayIcon } from "lucide-react";
import { useId } from "react";

import { formatTimestamp, youtubeEmbedUrl } from "@/components/workspace/youtube";

/**
 * "Watch the video" above a YouTube transcript (DESIGN.md section 7): collapsed by default, so
 * nothing loads from YouTube until the person opens it. The privacy-enhanced player
 * (youtube-nocookie.com) starts at `start` seconds; a citation whose text begins with a timestamp
 * opens it there (workspace.tsx). The iframe is lazy and has a title.
 */
export function YoutubePlayer({
  videoId,
  title,
  open,
  onOpenChange,
  start,
}: {
  videoId: string;
  title: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Seconds; null plays from the start. A change rebuilds the player at the new time. */
  start: number | null;
}) {
  const panelId = useId();
  const src = youtubeEmbedUrl(videoId, start);
  if (!src) return null;

  return (
    <div className="shrink-0 border-b border-border bg-card">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => onOpenChange(!open)}
        className="flex w-full cursor-pointer items-center gap-2 px-4 py-2 text-left type-ui-sm font-medium text-foreground hover:bg-hover focus-ring-inset"
      >
        <MonitorPlayIcon aria-hidden="true" className="size-4 text-link" />
        Watch the video
        {start !== null && start > 0 ? (
          <span className="type-meta font-normal text-muted-foreground">{`from ${formatTimestamp(start)}`}</span>
        ) : null}
        <ChevronDownIcon
          aria-hidden="true"
          className={`ml-auto size-4 text-muted-foreground transition-transform duration-150 ${open ? "rotate-180" : ""}`}
        />
      </button>
      <div id={panelId} hidden={!open} className="px-4 pb-3">
        {open ? (
          <div className="mx-auto aspect-video w-full max-w-2xl overflow-hidden rounded-xl border border-border bg-background">
            <iframe
              key={src}
              src={src}
              title={`${title}: video`}
              loading="lazy"
              allow="encrypted-media; picture-in-picture"
              referrerPolicy="strict-origin-when-cross-origin"
              allowFullScreen
              className="size-full"
            />
          </div>
        ) : null}
      </div>
    </div>
  );
}
