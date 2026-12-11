# @sourcelens/web

The SourceLens web app: Next.js 16 (App Router), Tailwind 4 and shadcn/ui on Base UI (Sera style).
It signs people in with Supabase Auth and calls `apps/api` with the Supabase access token as a
bearer token. It never imports from `apps/api`; shared types and Zod schemas come from
`@sourcelens/shared`.

## Commands

Run these from the repository root.

| Command                                | Use                                                  |
| -------------------------------------- | ---------------------------------------------------- |
| `npm run dev`                          | Shared types, the API on :4000 and this app on :3000 |
| `npm run typecheck -w @sourcelens/web` | Generates route types, then runs `tsc --noEmit`      |
| `npm run build -w @sourcelens/web`     | Production build                                     |
| `npx biome check apps/web`             | Lint and format check                                |

Configuration lives in `.env.local`; `.env.example` lists the names. Every value is public (it
ships to the browser). `lib/env.ts` validates them when the app starts.

## Layout

- `app/(home)`: the home at `/`, for everyone, inside the app shell. Signed out, the sidebar shows
  the sign-in card and nothing calls the API.
- `app/(marketing)`: the two static public pages (how it works, privacy) with the marketing header
  and footer.
- `app/(app)`: signed-in pages (library, workspace, receipts, account). The layout checks the
  session on the server and provides the viewer to client components.
- `app/sign-in`, `app/auth/callback`: Google and guest sign-in, and the OAuth return address.
- `proxy.ts`: refreshes the Supabase session, sends signed-out visitors to `/sign-in`, and puts
  a nonce in the Content-Security-Policy of the pages rendered per request.
- `lib/security/csp.ts`: the Content-Security-Policy and the other security headers.
  `next.config.ts` sends them on every response.
- `instrumentation-client.ts`: runs first in the browser; turns off Zod's code compiler, which
  the policy forbids.
- `lib/api`: the API client (`apiFetch`, one function per route, `uploadPdf`, `askStream`), error
  copy (`describeError`) and React Query keys.
- `lib/auth`, `lib/supabase`: sign-in actions, the viewer and the Supabase clients.
- `components/ui`: shadcn components restyled to the design system.
- `components/shell`: header, footer and navigation. `components/common`: page header and the
  empty, loading and error states.
- `app/globals.css`: the design tokens and type scale. `docs/DESIGN.md` is the contract.

## Security headers

Every response carries `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options`,
`Permissions-Policy` and a Content-Security-Policy. The policy and the reason for each source are
in `lib/security/csp.ts`.

The policy is sent as `Content-Security-Policy-Report-Only` (browsers log violations in the
console and block nothing) until the build variable `CSP_MODE` is `enforce`. It is read when the
app is built, so set it in the Vercel project and redeploy. Before switching, use the signed-in
pages on production with the console open (upload, open a PDF in the reader, ask a question, sign
in as a guest and with Google) and confirm that no "Report Only" message appears.

The pages rendered per request carry a nonce policy: the home `/` (it reads the session and can
show the person's chat and document titles in the sidebar), `/sign-in`, and the signed-in pages
(`/library`, `/workspace`, `/receipts`, `/receipts/[id]`, `/account`). `/how-it-works`, `/privacy`
and the not-found page are static and allow inline scripts; they show no user content.

Two rules keep it that way:

- A new page rendered per request is added to `NONCE_ROUTES` in `lib/security/csp.ts`. The list
  is exact routes, because an unknown address is answered with the static not-found page, which
  cannot carry a nonce.
- A link from a static page (`/how-it-works`, `/privacy`, not-found, the error page) to `/`,
  `/sign-in` or a signed-in page uses `components/shell/document-link.tsx`, not `next/link`. A
  policy belongs to the document, so an in-place navigation would leave the app under the static
  pages' policy. The top bar's `variant="public"` and the site footer already do this.

Beyond this origin, the policy allows Cloudflare Turnstile (guest sign-in), the API and Supabase,
and, for YouTube documents, the privacy-enhanced player `https://www.youtube-nocookie.com`
(`frame-src`) and thumbnails from `https://i.ytimg.com` (`img-src`). Fonts are self-hosted by
`next/font`, so no font origin is listed.

## Deployment

`vercel.json` sets the region and the install, build and skip commands (`docs/DECISIONS.md`
section 2.3). The Vercel project's Root Directory is `apps/web`, with Node.js 24.x.
