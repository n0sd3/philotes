# Embedded database off the main thread

Status: not started — help wanted

## Goal

A slow query in the portable folder no longer freezes every HTTP request, event stream and timer. The owner gets a more responsive app and a measured answer on memory and speed, in the same install mode and with the same behaviour.

## Where the code stands today

- Embedded mode runs PGlite (PostgreSQL compiled to WebAssembly) inside the server process: `server/src/db/client.ts:86` (`openEmbedded`). It creates one `PGlite` instance, wraps it with the `drizzle-orm/pglite` driver, and returns a `Database` (type at `client.ts:25`: `{ mode, db, query, migrate, tryExclusive, onConnectionError, close }`). Nothing outside `client.ts` touches PGlite (ARCHITECTURE v0.8, "The two modes behind one `Db`").
- Measured by the author during the v0.8 work (`docs/ARCHITECTURE.md`, v0.8 "One connection" and "What is not promised"): queries run on the main thread, so a slow query stops the event loop; PGlite has one connection and queries take turns; a transaction holds the connection until it ends; about 300 MB resident for PGlite alone, about 500 MB idle after a restart and about 640 MB right after the first start; start 3.5 s on the first start and 1.4 s afterwards; the embedded run of the 59 server test files takes 1.5 to 1.7 times as long as PostgreSQL (81 s against 52 s, 101 s against 60 s). These figures are from the author's machine; reproduce them before using them to judge a change.
- Rule inside transactions: "Inside `db.transaction(async (tx) => ...)` every query goes through `tx`" and no network call inside a transaction (ARCHITECTURE v0.8). A worker does not remove that rule.
- PGlite 0.6.3 ships a worker entry: `@electric-sql/pglite/worker` (`node_modules/@electric-sql/pglite/package.json`, `exports` `./worker`; `dist/worker/index.d.ts`). Its class is `PGliteWorker`, whose constructor takes a `Worker` (`constructor(worker: Worker, options?)`) and which has a leader/tab concept (`isLeader`). The typings read as written for browser Web Workers. Whether it works with Node's `worker_threads` is not verified: open question; try it before designing around it.
- **Other work on the main thread since v0.9.** The local AI engines run as child processes (`server/src/supervisor.ts`), so they do not block the event loop; a model uses its own memory on top of PGlite's (3.66 GB resident for the "Leve" chat model, measured by the author, comment at `server/src/components/catalog.ts:113`). One piece does run in the server process: Ogg/Opus voice notes are decoded by `opus-decoder` (WebAssembly, main-thread `OpusDecoder`) in `server/src/ai/ogg.ts` before transcription. How long that blocks the loop for a long note was not measured: not verified. Add it to the measurements in step 1.
- The scheduler's exclusivity in embedded mode is "just run" because one process owns the data folder (`client.ts`, `tryExclusive`; ARCHITECTURE v0.8). That stays true with a worker.
- The test switch for embedded mode is `EMBEDDED_TEST_DB` (`server/src/test/helpers.ts`), run with `tools/check.sh test-server-embedded`.

## Proposed approach

1. **Measure first.** Write a small script (not shipped) that starts the embedded server, runs a representative slow query (for example the trigram search over a few thousand people and the conversation list over many messages) while another script polls `GET /api/v1/system/info` and records the worst latency. Record: worst request latency during the query, idle RSS, first-start and later-start time, test-run time. Put the numbers in the pull request. Without a measured block, there is nothing to improve.
2. **Spike with Node `worker_threads`.** Create `server/src/db/embeddedWorker.ts`: a worker that opens PGlite on the data folder and answers query messages (text, params, result rows). The main thread's `openEmbedded` gets a second implementation behind the same `Database` interface: `query` posts to the worker; a Drizzle driver that sends queries through that channel (Drizzle's `pg-proxy` driver is the likely fit, not verified for transactions and for the int8-as-text parser the repository needs).
3. **Keep the values the same.** The int8 parser, timestamps as text and the UTC session (ARCHITECTURE v0.8 "Same values in both modes") must hold; `server/src/db/values.test.ts` already pins them and runs in both modes.
4. **Transactions.** One connection means a transaction must pin the worker until it ends. Define the message protocol so a transaction is a sequence of messages with one id, and refuse other messages' interleaving as PGlite already does today.
5. **Shutdown.** The shutdown sequence (ARCHITECTURE v0.8 "Shutdown": app 7 s, database 1.5 s at most) must close the worker and wait for it; `close()` must not leave the data folder open.
6. **Switch.** Keep the in-process implementation selectable (an environment variable) until the worker has passed every embedded test and the measurements; decide with the owner whether the old one is then deleted.

## Decisions the owner must make

- What counts as success: a target for worst-case latency or memory? (Do not invent numbers; the owner picks them after seeing step 1.)
- Accept a higher memory use if a worker adds its own heap? Idle memory is already about 500 MB, and the optional local AI adds a separate process of gigabytes while it serves (see above).
- Delete the in-process implementation after the switch, or keep it as a fallback.

## Out of scope

- Reducing PGlite's memory (listed as untuned in ARCHITECTURE v0.8 "Gaps"); a separate task.
- Running a PostgreSQL server for the portable folder.
- Making PGlite multi-process (explicitly not supported; the lock file keeps one process per folder).

## How to verify

- `tools/check.sh test-server-embedded` must pass in full with the worker implementation; compare its time with the figures above.
- `tools/check.sh test-server` must stay green (PostgreSQL mode must not load the worker).
- New tests: a long transaction does not block `GET /system/info` (the point of the work); shutdown closes the worker; a crash of the worker is reported as a database error and the server stops cleanly instead of hanging.
- `tools/check.sh typecheck`, `tools/check.sh lint`.
- Manual: `tools/portable.sh linux-x64` then `packaging/verify-linux.sh` (the existing check that starts the folder with no network) must still pass; check that the packaged archive contains the worker file.

## Risks

- A worker adds a second WebAssembly instance's memory only if both threads load PGlite; the main thread must not.
- Serialising rows across the thread boundary costs time and may offset the gain for many small queries.
- Packaging: the worker file must be in `dist` and in the portable archive (`packaging/assemble.py`, `packaging/verify-archives.py` check what is in the folder).
- Crash semantics differ: a worker that dies mid-transaction must not leave callers waiting forever.

## Size

Medium to large. The spike is small; the transaction protocol, shutdown and measurements are the real work.
