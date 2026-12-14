# Blinko notes inside Philotes

Status: not started — help wanted

## Goal

If the owner runs the Blinko notes app ("second brain") on their own server, Philotes can show it in a page: one setting holds its address, and the page either embeds it (when that is allowed) or offers a button to open it in a new tab. The address is only ever an http or https URL.

## Where the code stands today

- No Blinko code exists in the repository (a search of `server/`, `shared/`, `web/` finds nothing).
- Installation-wide values are kept in the `settings` key/value table (`server/src/db/schema.ts:302`); the iCloud bridge address is the existing example (`server/src/bridge/runtime.ts:14`, key `apple_bridge`; `server/src/modules/apple/link.ts` saves it and asks for the owner's password first). The profile and preferences live on the account row (`server/src/modules/settings/service.ts`).
- Pages are lazy routes in `web/src/routes.tsx` (lines 32-54); the navigation is under `web/src/app/`. The pages of the Apple features show the pattern of a page that only works when something is linked (`web/src/features/apple/AppleGate.tsx`).
- **The server forbids all framing by other origins.** `server/src/lib/headers.ts:6-12` sends, on every answer: `x-frame-options: DENY` and `content-security-policy: default-src 'self'; img-src 'self' data: blob: https:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'`. There is no `frame-src`, so `default-src 'self'` applies to frames: an iframe pointing at another origin is blocked today. (`frame-ancestors 'none'` and `x-frame-options` are about Philotes being framed, not about what it frames; they stay.)
- The e-mail reader is the existing iframe in the web app: a sandboxed `srcdoc` frame (`web/src/features/mail/MessageFrame.tsx:8,47`, `FRAME_SANDBOX = "allow-popups allow-popups-to-escape-sandbox"`; ARCHITECTURE v0.4 "Screens"), a useful reference. Navigation entries are defined in `web/src/app/navigation.tsx`.
- Browsers block an `http://` page inside an `https://` page (mixed content). Philotes runs on `http://127.0.0.1` by default, behind HTTPS only if the owner sets up a proxy (README, "Instalação"). Whether a given Blinko deployment allows itself to be framed (its own `X-Frame-Options` or `frame-ancestors`) is not known here: open question.
- ARCHITECTURE "Hard rules" 4: no external calls unless the owner configures them. A saved Blinko address is exactly that configuration.
- **A reusable address check exists (v0.9).** `isServiceOrigin` (`shared/src/apple.ts:409`) accepts only scheme, host and optional port, with plain `http` only to a private-network host (a single-label name or a 10.x, 127.x, 172.16-31.x or 192.168.x address) and `https` to any host. The iCloud bridge address and the external AI server's address use it (`aiExternalUrlSchema`, `shared/src/ai.ts`; the AI section shows how a saved address is edited, `web/src/features/ai/AiSection.tsx`). It is stricter than step 1 below (which accepts any `http:` host); decide with the owner whether to reuse it as is. It does not reject an address equal to Philotes' own origin: that check stays to be written.

## Proposed approach

1. **Setting.** A `settings` row `blinko` with `{ url }`, validated by a zod schema in `shared/src/blinko.ts`: parse with `new URL`, accept only protocol `http:` or `https:`, store the `origin` (like `link.ts` stores `new URL(input.url).origin`). Reject `javascript:`, `data:`, `file:` and everything else at the server, and check again in the web before the value reaches the DOM. Routes `GET/PUT /blinko` (owner only; the write needs `X-Philotes-Request`). A password re-check on change is optional; decide with the owner.
2. **Allow the frame in the policy.** The CSP must name the saved origin: `frame-src <origin>`. `SECURITY_HEADERS` is a constant today (`server/src/lib/headers.ts`) applied in `server/src/app.ts:165` (`reply.headers(SECURITY_HEADERS)`). Change it to be built per request from the saved value, cached in memory and refreshed on save. Only when a Blinko address is saved, and only that single origin. Add a test that the header never contains a wildcard and that a bad value never reaches it.
3. **Page** `web/src/features/blinko/BlinkoPage.tsx`, route `/blinko` in `web/src/routes.tsx`, a navigation entry only when an address is saved (the owner's rule: optional things appear and disappear by themselves). If the saved URL is `https:`, render an `<iframe>` with `sandbox="allow-scripts allow-same-origin allow-forms allow-popups"` and `referrerpolicy="no-referrer"`. If it is `http:`, do not embed (mixed-content block on an https page; also no benefit on an http page worth the risk), and show an "Open in new tab" button (`target="_blank"` with `rel="noopener noreferrer"`). Offer the same button for the https case too, because the framed app may refuse framing.
4. **Settings UI** to save or clear the address, with i18n keys in `web/src/i18n/locales/{pt-BR,en}/blinko.json`. Clearing removes the nav entry and the CSP origin. Appearance: propose with screenshots and wait for approval.
5. **Both install modes:** nothing here depends on the database mode; the setting lives in `settings`, which exists in both.

## Decisions the owner must make

- Embed only for `https:` (as proposed), or also allow `http:` when Philotes itself is on `http:` (works in browsers, but sends the notes app's traffic in clear text over the network if it is remote)?
- Does the owner's Blinko allow being framed? If not, the iframe stays blank and only the new-tab button works. The owner can test by loading it in a frame once.
- Password re-check on changing the address, as the iCloud bridge link does?
- Look of the page and where it appears in the navigation.

## Out of scope

- Reading or writing Blinko's data through its API, search across Blinko notes, sign-in to Blinko for the owner.
- Any other embedded app (a generic "embed a URL" feature would widen the CSP; decide separately).

## How to verify

- Server tests: the setting accepts `https://notes.example` and `http://192.168.1.5:1111`, stores only the origin, and rejects `javascript:alert(1)`, `data:text/html,...`, `file:///etc/passwd`, an empty string and a URL with credentials (`https://user:pw@host`; decide to reject); `SECURITY_HEADERS` contains `frame-src` with exactly that origin and nothing else, and is the old value when nothing is saved.
- Web tests (`tools/check.sh test-web`): the page renders an iframe only for https, the button only for http, and nothing for an unsafe value injected into the query cache.
- `tools/check.sh test-server`, `tools/check.sh test-server-embedded`, `tools/check.sh typecheck`, `tools/check.sh lint`.
- Manual: with a real Blinko on https and on http; confirm the browser console shows no CSP violation for the https case and the mixed-content block is not hit for http.

## Risks

- A wrong CSP edit weakens the whole app's policy; keep the change to one directive and cover it with tests.
- A framed app runs scripts in the owner's browser next to Philotes; the sandbox and the separate origin limit it, but Blinko must be trusted.
- If `allow-same-origin` and `allow-scripts` are both granted to a same-origin framed page, the sandbox can be escaped; the framed origin must therefore never be the Philotes origin (reject a saved URL whose origin equals Philotes' own).

## Size

Small. One setting, one header change with tests, one page.
