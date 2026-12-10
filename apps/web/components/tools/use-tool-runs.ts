"use client";

import type { ToolKind, ToolRequest } from "@sourcelens/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { applyToolEvent, RUNNING, type ToolRunState } from "@/components/tools/tool-run";
import { isAbortError } from "@/lib/api/client";
import { queryKeys } from "@/lib/api/query-keys";
import { toolStream } from "@/lib/api/tools";

export interface ToolRuns {
  /** The run kept under a key (tool-run.ts `toolRunKey`), if any. */
  get: (key: string) => ToolRunState | undefined;
  /** Starts a run under a key, stopping and replacing whatever ran there before. */
  start: (key: string, kind: ToolKind, request: ToolRequest) => void;
  /** Stops a running run; what it had shown so far (nothing) is discarded. */
  stop: (key: string) => void;
  /** Forgets a key's run, back to the idle state. */
  clear: (key: string) => void;
}

/**
 * Tool runs for one workspace, kept in memory per tool and per version or scope, so switching
 * tabs or documents keeps each result. Nothing is saved on the server or in storage. Every run
 * has its own AbortController: it is aborted on regenerate, on stop and when the workspace
 * unmounts. Instructions and results are never logged.
 */
export function useToolRuns(): ToolRuns {
  const queryClient = useQueryClient();
  const [runs, setRuns] = useState<ReadonlyMap<string, ToolRunState>>(() => new Map());
  const controllers = useRef(new Map<string, AbortController>());

  useEffect(() => {
    const live = controllers.current;
    return () => {
      for (const controller of live.values()) controller.abort();
      live.clear();
    };
  }, []);

  const put = useCallback(
    (key: string, update: (state: ToolRunState | undefined) => ToolRunState | undefined) => {
      setRuns((previous) => {
        const next = new Map(previous);
        const value = update(previous.get(key));
        if (value === undefined) next.delete(key);
        else next.set(key, value);
        return next;
      });
    },
    [],
  );

  const start = useCallback(
    (key: string, kind: ToolKind, request: ToolRequest) => {
      controllers.current.get(key)?.abort();
      const abort = new AbortController();
      controllers.current.set(key, abort);
      const current = () => controllers.current.get(key) === abort;
      put(key, () => RUNNING);

      void (async () => {
        try {
          await toolStream(kind, request, {
            signal: abort.signal,
            onEvent: (event) => {
              if (!current()) return;
              put(key, (state) => applyToolEvent(state ?? RUNNING, event));
            },
          });
        } catch (error) {
          if (!current()) return;
          const stopped = abort.signal.aborted || isAbortError(error);
          put(key, (state) =>
            state && state.phase !== "running"
              ? state
              : stopped
                ? { phase: "stopped" }
                : { phase: "failed", error },
          );
        } finally {
          if (current()) controllers.current.delete(key);
          // A tool run counts as one question today.
          void queryClient.invalidateQueries({ queryKey: queryKeys.usage });
        }
      })();
    },
    [put, queryClient],
  );

  const stop = useCallback((key: string) => {
    const controller = controllers.current.get(key);
    controller?.abort();
  }, []);

  const clear = useCallback(
    (key: string) => {
      controllers.current.get(key)?.abort();
      controllers.current.delete(key);
      put(key, () => undefined);
    },
    [put],
  );

  const get = useCallback((key: string) => runs.get(key), [runs]);

  return useMemo(() => ({ get, start, stop, clear }), [get, start, stop, clear]);
}
