# WhatsApp voice calls from the app

Status: not started — help wanted. **Feasibility through the current WhatsApp library is unverified.**

## Goal

The owner starts and answers WhatsApp voice calls from Philotes, with audio through the browser, so a conversation with a person can include a call. If this turns out not to be possible with the library in use, the goal is a written, evidence-based "not possible" and a small improvement to how calls are shown today.

## Where the code stands today

- Calls are not handled beyond a notice. In `connectors/whatsapp/src/session.ts:516-530`, `onCalls` stores an incoming call as a `system` message with `raw.subtype = "call"`; the comment says "Calls are not answered or rejected". `connectors/whatsapp/README.md` repeats it: "Calls are never answered or rejected." `connectors/whatsapp/src/earlyBuffer.ts:14` buffers the `call` event.
- What the installed library exposes about calls (`node_modules/libzapitu-rf/lib/`): a call **event** type (`Types/Call.d.ts`: `offer`, `ringing`, `timeout`, `reject`, `accept`, `terminate`, with `isVideo`, `latencyMs`) and one action: `rejectCall(callId, callFrom)` (`Socket/index.d.ts:19`). A search of the typings found no function to place or accept a call and nothing that carries call audio. Whether the library can do more at runtime than its typings say is not verified.
- The driver contract (`server/src/channels/types.ts`) has no call methods; the host (`ChannelHost`) has no way to open an audio stream to the browser.
- The portable folder does not ship the connector's dependencies (`packaging/NOTES.md`); the owner installs them from Configurações → Componentes (v0.9, component `whatsapp-connector`; `connectors/whatsapp/README.md`, section "In the portable folder: a component"). The Docker image includes the connector. Voice calls would exist wherever the connector is installed. A new call library would join the connector's dependency closure, which the packaging walks from `package-lock.json` into the component manifest (`packaging/connector-manifest.py`); its licence then appears in the list the owner reads before installing.
- WhatsApp calls use end-to-end encrypted voice over a protocol (signalling plus media) that the typings above do not describe. The connector links as a companion device, like WhatsApp Web (`connectors/whatsapp/README.md`, first paragraph). Whether a companion device may carry calls at all is not verified.
- Licences: the connector already brings GPL-3.0 (`libsignal`) and LGPL-3.0 code (`THIRD_PARTY_LICENSES.md`, "Optional connectors"). Any new call code or media library must keep to the rule: permissive in the core, anything else separately fetched in the connector.
- `docs/ARCHITECTURE.md`, "Not built yet" lists voice calls.

## Proposed approach

Treat this as research first. Do not write product code until step 3 says it is possible.

1. **Feasibility note.** Answer in writing, with references: (a) does `libzapitu-rf` (or any maintained library with a compatible licence) implement call signalling and media for a companion device? Read its source in `node_modules/libzapitu-rf/lib/` and its upstream repository; (b) is a call possible from a linked device at all, or only from the phone? (c) what media stack would carry audio (WebRTC in the browser, a codec in Node), and does it have a permissive licence? Record each answer as "verified, with reference" or "open".
2. **Small improvement that is safe now.** Without any new protocol work, a call notice could offer "reject" (the library has `rejectCall`) and "call back by phone" (a `tel:` link from the person's number). This needs a new optional driver method `rejectCall?` in `server/src/channels/types.ts`, an implementation in the connector (`session.ts`), a route in `server/src/modules/conversations/routes.ts`, and a button on the call notice (the web has no special rendering for `raw.subtype = "call"` today: a search of `web/src/features/conversations/*.tsx` finds none, so the notice is shown as an ordinary system message) in `web/src/features/conversations/MessageBubble.tsx`. Strings in `web/src/i18n/locales/{pt-BR,en}/conversations.json`. Appearance: propose with screenshots and wait for approval.
3. **Go / no-go.** If step 1 shows a workable path, write a design for: the signalling in the connector, a WebSocket (or WebRTC data path) from the server to the browser for audio, microphone permission handling, and what happens when the tab closes. Bring it to the owner before any code.
4. **If go:** implement behind a capability flag (`ConnectionCapabilities` in `shared/src/connections.ts`, new field `calls`), so channels without it show nothing.

## Decisions the owner must make

- Is the research worth doing? A call feature has the highest account-ban risk of anything in this list and may not be possible.
- If it is possible only with code under GPL/LGPL, is that acceptable inside the optional connector (as `libsignal` already is)?
- Is the small "reject / call back" improvement wanted on its own?

## Out of scope

- Video calls, group calls, call recording.
- Calls on networks other than WhatsApp.
- Phone-number (SIP) calling.

## How to verify

- Step 2 only: connector unit test for `rejectCall` with a stubbed socket (see the existing tests in `connectors/whatsapp/src/session.test.ts`) via `tools/check.sh test-connectors`; a server route test via `tools/check.sh test-server` and `tools/check.sh test-server-embedded`; `tools/check.sh test-web`; `tools/check.sh typecheck`; `tools/check.sh lint`. The connector suite has no embedded-mode command.
- Real behaviour (a rejected call stops ringing on the caller's phone) needs a real WhatsApp account and a second phone. `connectors/whatsapp/scripts/` holds only the library patch script, so there is no real-device check in the repository; the README says no connection has been tested with a real account yet, so say so in the pull request.
- For a go decision: a recorded manual test with two phones, audio in both directions, and the measured delay.

## Risks

- The library may not support calls; the work may end at the research note. That is a valid result.
- Unofficial call implementations can get the account restricted.
- Real-time audio on the same Node process that serves the app (and, in embedded mode, runs the database on the main thread) may glitch.
- Microphone access requires a secure context; the app listens on `http://127.0.0.1` only by default (README), which browsers treat as secure for localhost, but a remote access through plain http would not be.

## Size

Research note: small. Reject / call back: small. Real calls: large and possibly impossible.
