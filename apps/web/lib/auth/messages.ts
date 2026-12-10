/**
 * Sign-in problems, as short codes that travel in the URL (`/sign-in?error=link_exists`).
 * Provider error text is never echoed; only these fixed sentences are shown.
 */
export const AUTH_ERROR_MESSAGES = {
  google_cancelled: "Google sign-in was cancelled. Choose how you want to continue.",
  link_exists:
    "That Google account already has its own SourceLens workspace, so this guest workspace cannot be joined to it. Sign out of the guest session, then continue with Google to open that workspace.",
  link_expired:
    "The sign-in link expired or was opened in a different browser. Start again from this page.",
  callback_failed: "Sign-in did not finish. Try again.",
} as const;

export type AuthErrorCode = keyof typeof AUTH_ERROR_MESSAGES;

export function parseAuthErrorCode(raw: string | null | undefined): AuthErrorCode | null {
  return raw && Object.hasOwn(AUTH_ERROR_MESSAGES, raw) ? (raw as AuthErrorCode) : null;
}

/** Maps a Supabase or OAuth error code from the callback to one of ours. */
export function authErrorFromProvider(code: string | null | undefined): AuthErrorCode {
  switch (code) {
    case "access_denied":
      return "google_cancelled";
    case "identity_already_exists":
    case "email_exists":
    case "user_already_exists":
      return "link_exists";
    case "flow_state_expired":
    case "flow_state_not_found":
    case "bad_oauth_state":
    case "bad_code_verifier":
    case "otp_expired":
      return "link_expired";
    default:
      return "callback_failed";
  }
}
