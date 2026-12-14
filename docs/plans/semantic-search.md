# Search by meaning (semantic search)

Status: not started — help wanted

## Goal

The owner types a sentence ("the dinner where Ana told me about her move") and finds people, journal entries and messages that mean that, not only the ones that contain the words. It works in both install modes and only when an embeddings model is available: the optional `embeddinggemma-2` component installed from Configurações → Componentes, or an external OpenAI-compatible server the owner configured.

## Where the code stands today

- Global search is text search: `server/src/modules/search/service.ts`. People use `pg_trgm` `word_similarity` with a threshold of 0.2 and a minimum of 4 characters for fuzzy matching (lines 7-33); groups and journal entries use `unaccent(lower(...)) like %q%` (lines 35-62). Route: `server/src/modules/search/routes.ts`. Categories returned: people, groups, journal. Nothing else is searched.
- Message search is separate: `searchMessages` in `server/src/modules/conversations/queries.ts:310-315` (`search_text like`, newest first). E-mail is not searched (README, "E-mail").
- Both database modes load `pg_trgm` and `unaccent` only: `server/src/db/client.ts:88-90` (embedded) and migration `server/src/db/migrations/0000_extensions.sql` (PostgreSQL).
- **pgvector in PGlite 0.6.3: not bundled.** `node_modules/@electric-sql/pglite/dist/contrib/` holds these modules and no others: amcheck, auto_explain, bloom, btree_gin, btree_gist, citext, cube, dict_int, dict_xsyn, earthdistance, file_fdw, fuzzystrmatch, hstore, intarray, isn, lo, ltree, moddatetime, pageinspect, pg_buffercache, pg_freespacemap, pg_stat_statements, pg_surgery, pg_trgm, pg_visibility, pg_walinspect, pgcrypto, seg, tablefunc, tcn, tsm_system_rows, tsm_system_time, unaccent, uuid_ossp. `find node_modules/@electric-sql -iname '*vector*'` finds nothing, and the `exports` of `node_modules/@electric-sql/pglite/package.json` (lines 113-116) expose only `./contrib/*` and no `./vector`. Whether a separate package for it exists and what licence it has is an open question; do not assume it.
- The Docker database is `postgres:18.7-alpine` (`docker-compose.yml:42`), a plain image: no pgvector there either (not verified inside the image; the image name says plain PostgreSQL).
- **The AI module exists (v0.9).** Spec: `docs/ARCHITECTURE.md`, "v0.9 contract: components and local AI", sections "The AI module" and "Settings keys". Nothing uses `embed` yet except the settings screen's "Testar" (`testCapability`, `server/src/modules/ai/service.ts:66`).
  - **Call it from server code:** `app.ai.embed(texts: string[]): Promise<number[][]>` (`server/src/ai/index.ts:222`; `app.ai` is decorated in `server/src/app.ts:151-152`). One vector per text, in the order given, all of one length (`readEmbeddings`, `server/src/ai/engines.ts:93-101`).
  - **Which model answered:** `app.ai.capabilities(await readStoredAiSettings(db)).embed` gives `{ available, model, reason }` (`server/src/ai/index.ts:98`, `:59`; type `AiCapabilityState`, `shared/src/ai.ts`). `model` is the component id (today `"embeddinggemma-2"`, 768 dimensions per ARCHITECTURE; catalog entry `server/src/components/catalog.ts:166-178`, `needs: ["llama"]`) or the external model name. That is the value for the plan's `model` column.
  - **Settings shape** (`shared/src/ai.ts`, `aiSettingsSchema`): `mode` is `off | local | external`; `local.models.embed` is a model id or `null` (the first installed model that declares `embed`); `external.models.embed` is a model name or `null` (not offered); `capabilities.embed` says what serves it now. Stored in the `settings` row with key `ai` (`AI_SETTINGS_KEY`, `server/src/ai/index.ts:44`), never exported.
  - **Errors it throws** (`AppError`): 409 `AI_OFF` (mode off, `index.ts:113`); 409 `AI_CAPABILITY_UNAVAILABLE` with `details: { capability: "embed", reason: "no_model" | "not_configured" }` when no model is installed or the external server has no embed model name (`index.ts:245-247`); 409 `AI_KEY_UNREADABLE`; 502 `AI_ENGINE_ERROR` with `details.reason` one of `start_failed`, `exited`, `timeout`, `unreachable`, `refused` (plus `details.status`), `contract` (`engines.ts:5-9`).
  - **Timing:** the deadline is `AI_LIMITS.embedMs` (60 s). The first call starts the local `llama-server` process, which may take up to `AI_LIMITS.readyMs` (180 s); the process stops after `idleMs` (10 min) without a request (`index.ts:31-41`). The text-length limit of the embedding model is not stated in the repository: not verified.
  - **Not inside a transaction:** no AI call may run inside a database transaction (`index.ts:2`; ARCHITECTURE).
- **The scheduler runs jobs one after another** inside one tick under one lock (`server/src/scheduler/index.ts:16-17`), and shutdown waits for the tick under way, but only up to the 7 s close deadline (`server/src/main.ts:81`, ARCHITECTURE v0.8, "Shutdown"); after that the database is closed under the job. A job that waits for a first model start (up to 180 s) would delay the jobs after it and could be cut by a shutdown (read from the code, not tested). Embed small batches, stop early when `capabilities.embed.available` is false, and treat a cut job as normal: rows without a stored vector are picked up again.
- Rule 4 in `docs/ARCHITECTURE.md` ("Hard rules"): no external calls unless the owner configures them; never log personal data.

## Proposed approach

The smallest version that works in both modes does not need a database extension: store vectors as plain columns and compare them in the server.

1. Add a table `search_vectors` (new migration after `0008_media_ai_text.sql`, generated with `drizzle-kit` like the others; schema in `server/src/db/schema.ts`): `kind` (`person`, `journal`, `message`), `ref_id`, `model` (text, the embedding model's name), `dim`, `text_hash`, `vector` (`bytea` of float32, or `real[]`), `updated_at`. Primary key `(kind, ref_id, model)`. No extension, so it is the same SQL in PostgreSQL 18 and PGlite. (Open question: the exact column type that both drivers return identically; `server/src/db/values.test.ts` shows how values are pinned in both modes.)
2. Add `server/src/modules/search/semantic.ts` with `embedAndStore(db, kind, refId, text)` and `searchSemantic(db, query, limit)`. The query is embedded by `app.ai.embed([query])` (see "Where the code stands today"); store `capabilities.embed.model` in the `model` column. Scoring is cosine similarity computed in Node over the stored vectors of the right `model`.
3. Brute force is acceptable for one owner's data; measure it. State the limit in a `shortcut:` comment (the repository's convention) and write down at what row count it should move to an index. Do not guess that number: benchmark on a realistic data set first and put the measured figures in the pull request.
4. Re-indexing as a scheduler job: `server/src/scheduler/semanticIndex.ts`, registered in `server/src/scheduler/jobs.ts:18`. The job runs every 60 seconds (`scheduler/index.ts:31`) and must be idempotent (`jobs.ts:11`): it selects rows whose `text_hash` differs from the stored one (or that have none) and embeds a small batch per tick. The job needs `app.ai`, which `JobContext` (`jobs.ts:9`) does not carry: add it the way `mail` was added (`scheduler/index.ts:8`, `server/src/main.ts:77`). It first checks `capabilities.embed.available` and does nothing when it is false. A person's text is built from the same fields that `people.searchText` is built from (see `server/src/modules/people/service.ts`, `personMatchesTerm`); journal from title and body; messages from `search_text`.
5. When the model changes (name or dimension): vectors of the old model are never compared with the new one. The job finds rows without a vector for the current model and re-embeds them over time; old rows are deleted when the new model has covered everything. Show progress in the settings page ("indexed N of M").
6. API: `GET /search/semantic?q=` (zod schema in `shared/src/search.ts`), returns the same shapes as `/search` plus a `score`. When nothing can embed, answer with a clear "not available" state, not an error: map `capabilities.embed.reason` (`off`, `no_model`, `not_configured`) and catch `AI_OFF` and `AI_CAPABILITY_UNAVAILABLE`.
7. Web: a toggle or tab on `web/src/features/search/SearchPage.tsx`; strings in `web/src/i18n/locales/{pt-BR,en}/search.json`. Appearance is the owner's decision: propose with screenshots first.
8. If a pgvector build for PGlite turns out to exist with a permissive licence, a later step can replace step 2's brute force with an index in embedded mode. Docker mode would then need a PostgreSQL image that has the extension, which changes `docker-compose.yml`. Treat both as open questions.

Messages and journal text leave the machine only when the owner configured an external OpenAI-compatible server (ARCHITECTURE rule 4). The AI section of the settings page (`web/src/features/ai/AiSection.tsx`) already has the external server fields; the notice before the owner turns on indexing of messages is new.

## Decisions the owner must make

- Index which things: people only, people and journal, or also messages? Messages are the largest and most private set.
- Is an external server (not on the owner's machine) allowed to receive text for embedding?
- Whether to accept brute-force search over an extension, and the data size at which that stops being acceptable.
- How search results are shown (appearance).

## Out of scope

- The AI module and its `embed` function (built in v0.9; changing them is a separate piece of work).
- Searching e-mail and iCloud notes.
- Answering questions in natural language (see `assistant.md`).

## How to verify

- Unit tests for cosine scoring with hand-built vectors (small, known answers), the re-index job (idempotent: second run embeds nothing), and model change (old vectors ignored). Use a stub for `app.ai.embed` that returns fixed vectors, or external mode against a tiny `node:http` server on 127.0.0.1 as `server/src/modules/ai/ai.test.ts` does (its stub answers `/v1/embeddings`); no real model, no network. Cover the errors: `AI_OFF` and `AI_CAPABILITY_UNAVAILABLE` leave the job idle and do not mark rows as failed.
- A values test like `server/src/db/values.test.ts` that the vector column round-trips identically in both modes.
- `tools/check.sh test-server`, `tools/check.sh test-server-embedded` (both must pass), `tools/check.sh test-web`, `tools/check.sh typecheck`, `tools/check.sh lint`.
- Manual: with the real `embeddinggemma-2` installed (Configurações → Componentes), index a sample set and search; check memory and time in embedded mode (the process already idles at about 500 MB, ARCHITECTURE v0.8 "What is not promised").

## Risks

- Brute force over many vectors blocks the event loop on the main thread, and in embedded mode the database also runs there (see `embedded-database-off-the-main-thread.md`). Load vectors in pages and yield.
- The embedding model's output is not stable across models; mixing them silently would return nonsense. The `model` column and the rule in step 5 prevent that.
- Index size on disk grows with the number of messages.

## Size

Medium. The storage and scoring are small; the re-index job, the model-change handling, the screen and the measurements are the work.
