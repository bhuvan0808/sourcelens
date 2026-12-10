"use client";

import { Turnstile, type TurnstileInstance } from "@marsidev/react-turnstile";
import { cn } from "cn";
import { type Ref, useImperativeHandle, useRef, useState } from "react";

import { AuthActionError } from "@/lib/auth/client";
import { env } from "@/lib/env";

export interface GuestCaptchaHandle {
  /** Runs the check now and resolves with a one-use token for a guest session. */
  getToken: () => Promise<string>;
}

const READY_TIMEOUT_MS = 15_000;
const SOLVE_TIMEOUT_MS = 90_000;

const FAILED = "The security check could not run. Reload the page, or sign in with Google.";

/**
 * Cloudflare Turnstile for starting a guest session from the home or the library, run only when
 * a signed-out person adds something (execution "execute"). It stays invisible unless Cloudflare
 * needs the person to interact ("interaction-only"); then it appears where it is rendered. Until
 * then its container is taken out of the layout, so it adds no gap to the card.
 */
export function GuestCaptcha({ ref }: { ref?: Ref<GuestCaptchaHandle> }) {
  const widgetRef = useRef<TurnstileInstance>(null);
  const loadedRef = useRef(false);
  const usedRef = useRef(false);
  const failedRef = useRef(false);
  const [interactive, setInteractive] = useState(false);

  useImperativeHandle(
    ref,
    () => ({
      getToken: async () => {
        const started = Date.now();
        while (!loadedRef.current) {
          if (Date.now() - started > READY_TIMEOUT_MS) throw new AuthActionError(FAILED);
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        const widget = widgetRef.current;
        if (!widget) throw new AuthActionError(FAILED);
        // A token works once, and a failed check needs a fresh start.
        if (usedRef.current || failedRef.current) {
          widget.reset();
          failedRef.current = false;
        }
        widget.execute();
        try {
          const token = await widget.getResponsePromise(SOLVE_TIMEOUT_MS);
          usedRef.current = true;
          return token;
        } catch {
          throw new AuthActionError("The security check did not finish. Try again.");
        }
      },
    }),
    [],
  );

  return (
    <Turnstile
      ref={widgetRef}
      siteKey={env.turnstileSiteKey}
      options={{
        execution: "execute",
        appearance: "interaction-only",
        theme: "dark",
        size: "flexible",
        language: "en",
      }}
      onWidgetLoad={() => {
        loadedRef.current = true;
      }}
      onError={() => {
        failedRef.current = true;
      }}
      onBeforeInteractive={() => setInteractive(true)}
      onAfterInteractive={() => setInteractive(false)}
      className={cn(
        "w-full empty:hidden",
        !interactive && "pointer-events-none absolute size-px overflow-hidden opacity-0",
      )}
    />
  );
}
