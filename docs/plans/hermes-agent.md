# Hermes Agent through the owner's own WhatsApp connection

Status: not started — help wanted

## Goal

An external AI agent ("Hermes Agent") can talk to chosen people through the owner's existing WhatsApp connection in Philotes, instead of opening a second WhatsApp session. Philotes serves a small HTTP bridge the agent calls; only people the owner authorised are reachable; and when the agent is offline, Philotes keeps working normally.

## Where the code stands today

- The agent is not part of this repository and no interface for it exists. The contract below (`/messages`, `/send`, `/typing`, `/health`) is the owner's request. What the real agent expects (field names, polling or push, authentication) is not known here: open question, to be filled from the agent's own documentation.
- **Auth today is a browser session only:** a cookie `philotes_session` (`server/src/lib/auth.ts:7`, hash stored in `sessions`) plus the header `X-Philotes-Request: 1` on writes (`server/src/lib/csrf.ts`). There are no API tokens; ARCHITECTURE "Not built yet" lists "API tokens". A machine client therefore needs a new, separate credential.
- **Inbound messages** enter through `ChannelHost.receiveMessage` (`server/src/channels/types.ts`) and are published as events (`server/src/lib/events.ts`, `publish`). They are stored in `messages` and listed by `server/src/modules/conversations/queries.ts`.
- **Outbound** goes through `server/src/modules/conversations/service.ts:89` `sendMessage`, idempotent by `clientId` (pattern `^[A-Za-z0-9_.:-]{1,64}$`). Typing and read receipts exist in the driver contract (`sendTyping`, `markRead`, `types.ts:67-68`) and are implemented by the WhatsApp connector (README: "typing, and read receipts"), but no HTTP route calls them (ARCHITECTURE "Gaps of v0.2": "no routes").
- **Where the agent would run and reach Philotes** is not defined. The app listens on `127.0.0.1` by default in both install modes (README; ARCHITECTURE v0.8 "Environment").
- **The WhatsApp connector's dependencies are not in the portable folder** (`packaging/NOTES.md`, first paragraph). The Docker image includes the connector; in the portable folder the owner installs it from Configurações → Componentes (`whatsapp-connector`, ARCHITECTURE v0.9, "The WhatsApp connector as a component"). The agent routes should answer "no WhatsApp connection" cleanly when the connector is not installed (`getDriver("whatsapp")` is undefined then, `server/src/channels/registry.ts:36`).
- **The AI module is a different thing.** v0.9 added `app.ai` (`chat`, `describeImage`, `transcribe`, `embed`; `server/src/ai/index.ts`) for Philotes' own use, with a local llama.cpp process or an external OpenAI-compatible server the owner configures. Hermes Agent is the owner's external agent and does not go through it; a plan that wants the agent to use the owner's local model would need a new route, which is out of scope here. What is reusable: the pattern of a key sealed in the `settings` row `ai` (`secrets.seal`, `server/src/modules/ai/service.ts:39-60`) and shown only as `hasKey`.
- ARCHITECTURE "Hard rules" 4: no external calls unless the owner configures them; never log personal data.
- A related existing pattern: settings stored in the `settings` table and a password re-check before changing what a link points to (`server/src/modules/apple/link.ts`, `requireOwnerPassword`).

## Proposed approach

1. **Authorised senders.** New table `agent_contacts` (person id, enabled, created_at), via a migration and `server/src/db/schema.ts`. Only conversations of linked people with `enabled = true` are visible to the agent. Everyone else never appears in `/messages` and `/send` refuses them.
2. **A separate credential.** An agent token: random, shown once, stored hashed (as `sessions` stores its token hash, `lib/auth.ts:16-17`), revocable, created on a settings screen after re-entering the owner's password. It authorises only the four routes below, never the normal API.
3. **Routes**, in `server/src/modules/agent/routes.ts`, outside the session cookie rule (a new auth hook that accepts the agent token and nothing else):
   - `GET /agent/health` returns status and which authorised people exist (ids only).
   - `GET /agent/messages?since=<cursor>` returns new inbound messages from authorised people, oldest first, with a cursor. Polling first; a stream is a later option.
   - `POST /agent/send` with `{ personId, text, clientId }` calls `sendMessage` for that person's conversation on the WhatsApp connection. Reuses `clientId` idempotency so a retry cannot double-send.
   - `POST /agent/typing` with `{ personId, state }` calls `sendTyping` on the driver.
   The exact paths and shapes must be mapped onto what the agent really calls (open question); keep the mapping in one file.
4. **Offline agent.** Philotes never waits for the agent: `/agent/messages` is pull-based, so an offline agent costs nothing. Messages stay in the normal conversation view. Show on the settings screen the time of the last agent call, so the owner sees whether it is alive.
5. **Marking handled messages.** Decide whether the agent's own replies appear as normal outgoing messages in the conversation (recommended: yes, so the owner sees everything) and how they are labelled (open question for the owner).
6. **Screens.** A section under settings or connections: authorised people, token create/revoke, last contact time. Strings in `web/src/i18n/locales/{pt-BR,en}/agent.json`. Appearance: propose with screenshots and wait for approval.
7. **Safety.** Rate or size limits on the agent routes are a protection against a runaway client, not a business gate: only body size and a cap on messages returned per call. Do not add send throttles on the owner's side (project rule in `automation.md`).

## Decisions the owner must make

- The agent's real expectations (where it runs, polling or push, token style): needed before any code.
- Is the bridge reachable only on this machine, or also on the network (then HTTPS and `TRUST_PROXY` apply, README "Instalação")?
- Do the agent's replies show as the owner's own messages, or marked as from the agent?
- How the owner authorises a person (a switch on the person's page, or a list in settings).
- Appearance of the screens.

## Out of scope

- Running or installing the agent itself.
- Groups; media from the agent (text first).
- Other channels than the WhatsApp connection (the person-based routes would work for any channel later).
- Letting the agent read anything but authorised conversations.

## How to verify

- Server tests with a stub channel driver (as `server/src/channels/runtime.test.ts` does): an unauthorised person's messages never appear and a send to them is refused; a wrong or revoked token gets 401 on every route and works on no other route; the normal cookie session cannot call `/agent/*` and the agent token cannot call `/api/v1/people`; a repeated `clientId` sends once; the cursor never skips or repeats a message.
- A test that the logs of the agent routes contain ids and not message text.
- `tools/check.sh test-server`, `tools/check.sh test-server-embedded`, `tools/check.sh test-web`, `tools/check.sh typecheck`, `tools/check.sh lint`.
- Manual: a small script playing the agent against a Philotes with the demo channel (`ENABLE_DEMO_CHANNEL=true`) first, then a real WhatsApp connection with the owner's own second number.

## Risks

- A new token that bypasses the browser session is a new attack surface. Hashed storage, scope to four routes and revocation are the minimum.
- An agent that sends freely can get the WhatsApp account banned; the owner decides to accept that.
- A person may not know a bot answers them (an ethical and a trust issue for the owner to settle).
- The CSRF header rule (`lib/csrf.ts`) must not be weakened for the agent routes by accident.

## Size

Medium. Four small routes; the credential, the authorised-people model and the screens are most of the work.
