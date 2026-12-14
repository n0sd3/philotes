# Assistant for the owner

Status: not started — help wanted

## Goal

The owner asks questions about their own data ("when did I last talk to Ana, and what about?") and asks for drafts of messages, and gets answers from a language model that runs locally (text and vision models through a local llama.cpp server) or on an external OpenAI-compatible or Ollama server the owner configured. The assistant never sends anything by itself: it only writes drafts the owner confirms, unless an automation (see `automation.md`) explicitly says otherwise.

## Where the code stands today

- No assistant code exists. `docs/ARCHITECTURE.md`, section "Not built yet", lists "assistant"; the v0.9 section says the assistant is not part of the AI module.
- **The AI module exists (v0.9)**: `docs/ARCHITECTURE.md`, "v0.9 contract: components and local AI", "The AI module". Server code reaches it as `app.ai` (`server/src/app.ts:151-152`):
  - `app.ai.chat(messages: Array<{ role: "system" | "user" | "assistant"; content: string }>): Promise<string>` (`server/src/ai/index.ts:185`);
  - `app.ai.describeImage(bytes: Buffer, mime: string, prompt?: string): Promise<string>` (`index.ts:192`);
  - `app.ai.capabilities(await readStoredAiSettings(db)).text` tells whether text is available, by which model, and why not (`off`, `no_model`, `not_configured`; `index.ts:98`, `:59`).
- **What `chat` does not do today:** it sends only `{ model, messages, stream: false }` to `/v1/chat/completions` and returns `choices[0].message.content` as one trimmed string (`index.ts:188`, `server/src/ai/engines.ts:79-84`). There is no `tools` field, no tool-call result, no streaming and no way to set a temperature or a token limit. Step 2 below ("streams the answer", "the model asks for a tool") therefore needs either a text convention the server parses (for example a JSON line) or a change to the AI module (a separate, reviewed change). Whether the installed models follow a tool-call convention is not verified.
- **Limits that shape the loop:** a local chat process runs with `-c 4096` (context) and `-np 1` (one request at a time), thinking off (`--reasoning off`) (`index.ts:141`); the deadline of one `chat` call is `AI_LIMITS.chatMs`, 120 s (`index.ts:34`). An external server has none of these limits except the deadline. A 4096-token context is small for tool results: keep them short.
- **Errors `chat` throws** (`AppError`): 409 `AI_OFF`; 409 `AI_CAPABILITY_UNAVAILABLE` with `details: { capability: "text", reason: "no_model" | "not_configured" }`; 409 `AI_KEY_UNREADABLE`; 502 `AI_ENGINE_ERROR` with `details.reason` of `start_failed`, `exited`, `timeout`, `unreachable`, `refused`, `contract` (`index.ts:113-122`, `:245-247`; `engines.ts:5-9`). The engine's own error text is never put in an answer or a log.
- **Settings:** the `ai` row of `settings` (`shared/src/ai.ts`, `aiSettingsSchema`): `mode` `off | local | external`; per capability, a chosen local model or `null` (first installed that can); for external, a URL origin, a sealed key and a model name per capability. The owner sets it in Configurações → IA (`web/src/features/ai/AiSection.tsx`). The assistant reads none of it directly.
- The data the assistant would read already has query functions: people (`server/src/modules/people/`), journal (`modules/journal/`), conversations and messages (`modules/conversations/queries.ts`; message text search `searchMessages`, lines 310-329), reminders and dates (`modules/dates/`). They are plain functions over `Db`, so an assistant tool layer can call them directly without HTTP.
- Sending goes through `server/src/modules/conversations/service.ts:89`; the composer is in `web/src/features/conversations/`. A draft can be placed in the composer without sending.
- ARCHITECTURE "Hard rules" 4: no telemetry, no external calls unless the owner configures them; never log personal data (names, notes, message bodies); log ids.
- Optional components must install and remove themselves from the app without manual steps and work in both install modes (the owner's rule). The mechanism now exists (`server/src/components/`, ARCHITECTURE v0.9); the assistant needs no component of its own: it uses the models the owner already installed (or an external server) through `app.ai`.

## Proposed approach

1. **A narrow tool layer.** `server/src/modules/assistant/tools.ts`: a small, fixed list of read-only functions the model may ask for, each with a zod schema: `find_people(query)`, `get_person(id)`, `recent_messages(personId, limit)`, `search_messages(q)`, `journal_entries(personId?, from?, to?)`, `upcoming_dates(days)`, `open_reminders()`. They call the existing query functions and return trimmed data (ids plus the text needed). No write tool in the first version except `create_draft`.
2. **Chat endpoint.** `POST /assistant/chat` with the message history; the server runs the loop (model asks for a tool, the server runs it, returns the result, until the model answers), with a hard cap on steps and on total text, and returns the answer (streaming is not available from `app.ai.chat` today; see the limits above). Provider details (local or external, which model) are the AI module's business, not this module's: it calls `app.ai.chat` and handles the `AI_*` errors above, answering the web with a clear "AI is off / no model installed" state.
3. **Drafts, never sends.** `create_draft(conversationId, text)` only stores the text in the web's composer state through the answer (a field `draft` in the response); it does not call `sendMessage`. The owner sees the text, edits it, and presses send as for any message. Add a test that no assistant code path imports `sendMessage` (an architecture-style test, like the invariant tests the repository already uses).
4. **Privacy controls.** The settings page says which provider is used and whether it is on this machine. When the provider is external, a clear notice appears before the first use, and the owner can exclude categories (for example messages) from what the tools may return. Logs carry tool names and ids only.
5. **Vision.** `app.ai.describeImage` exists. `describe_image(mediaId)` can be a read-only tool over stored media, reading the file as `server/src/modules/ai/service.ts:97` (`runOnMessage`) does; a stored description already sits in `media.aiText` (v0.9, `media_files.ai_text`), so the tool can return it first and only call the model when it is missing. Whether it enters the first version is the owner's call.
6. **Screen.** A panel or page in `web/src/features/assistant/`, route in `web/src/routes.tsx`, strings in `web/src/i18n/locales/{pt-BR,en}/assistant.json`. Appearance: propose with screenshots and wait for approval.
7. **Automation hook.** If an automation action is "ask the assistant and send the answer" (`automation.md`), that is the only way the assistant's text leaves without confirmation, and the rule must say so on screen.

## Decisions the owner must make

- Which data categories the assistant may read by default (messages are the most private).
- Whether an external server is allowed at all, and how loudly it is announced.
- The system prompt and the tone of drafts (pt-BR first).
- Whether the assistant may write to the data (create reminders, journal entries) after a confirmation, in a later version.
- Look and placement of the screen.

## Out of scope

- Training or fine-tuning; keeping a long-term memory of chats.
- Reading e-mail or iCloud data (not stored in the database; README, "E-mail").
- Sending messages on its own.
- Voice input and output.

## How to verify

- Unit tests with a fake model that scripts tool calls (stub `app.ai.chat`, or external mode against a tiny `node:http` server on 127.0.0.1 as `server/src/modules/ai/ai.test.ts` does): the loop stops at the step cap; a tool with bad arguments returns an error to the model, not a crash; a tool never returns more than the cap; `create_draft` produces a draft and no row in `messages`.
- An architecture test that nothing under `server/src/modules/assistant/` calls `sendMessage` or a channel driver.
- A test that logs do not contain message text (capture the logger as other tests do).
- `tools/check.sh test-server`, `tools/check.sh test-server-embedded`, `tools/check.sh test-web`, `tools/check.sh typecheck`, `tools/check.sh lint`. No test needs a real model.
- Manual: with a real local model, ask five questions with known answers from a sample data set and record which tools it chose.

## Risks

- Prompt injection: a message received from someone may contain instructions. Tool results are data; the system prompt must say so, and the draft-only rule is the main protection.
- Local models are slow and weak at tool calling; the loop must tolerate bad output and time out (and in embedded mode the database is on the main thread, so keep tool queries small).
- Hallucinated facts about real people; the answer should cite which records it read (ids and links).

## Size

Large. The tool layer and loop are medium; the privacy controls, the screen and the AI module's limits (no tool calling, no streaming, a 4096-token local context) add up.
