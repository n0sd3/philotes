# Backup, restore and moving between databases

Status: not started — help wanted

## Goal

The owner can make a complete backup and restore it with one click in the app, in both install modes. The owner can also move an installation from the embedded database to PostgreSQL and back, and has a safe path when a new PGlite version cannot open an older data folder.

## Where the code stands today

- **Portable folder (embedded):** "Copy that folder to make a backup", where the folder is `data` beside the launcher and holds the database, attachments and the secret key (`packaging/text/README.txt`, section "WHERE THE DATA IS"). Updating means moving `data` into the new folder (same file, "HOW TO UPDATE"). `docs/ARCHITECTURE.md`, v0.8 "What is not promised": backing up is copying the folder with Philotes stopped, or the JSON export; there is no `pg_dump` or `psql` for the embedded database.
- **Docker:** the README (section "Instalação com Docker") says the data live in the volumes `db-data` (database) and `app-data` (conversation files) and to back up both, and to keep `SECRET_KEY` with the backups. It does not mention `pg_dump`. Volumes are declared in `docker-compose.yml` (lines 22, 48, 56). For the portable folder, the README (section "Pasta portátil") and `LEIA-ME.txt` say to copy the `data` folder with Philotes closed.
- **The secret.** Connection secrets are sealed with AES-256-GCM using a key derived from `SECRET_KEY` (`server/src/lib/secretBox.ts`, whole file; "There is no plaintext fallback"). Embedded mode: the key is `<DATA_DIR>/secret.key`, created once and never rewritten (`server/src/embedded/instance.ts:19`, constant at line 11; `server/src/main.ts:34`). Docker: `SECRET_KEY` from `.env` (`server/src/config.ts:24`, required with `DATABASE_URL` at line 48). The Matrix account password of each connection is also derived from this key (ARCHITECTURE, "The Matrix account of a connection"), so losing the key breaks those accounts too, not only the sealed credentials.
- **Data folder contents (embedded):** `db/`, `media/`, `secret.key`, `philotes.lock` while running, `philotes.url` (ARCHITECTURE v0.8, "The data folder"), and since v0.9 two more folders (ARCHITECTURE v0.9, "The data folder"):
  - **`components/` is re-downloadable and should be left out of a backup.** It holds the optional parts the owner installed (`<DATA_DIR>/components/<id>/<version>/`, plus `.downloads/` and `.staging/`): `componentsDir` is `join(dataDir, "components")` (`server/src/components/platform.ts:21`), and every artifact in it comes from a URL pinned with a SHA-256 in `server/src/components/catalog.ts`, so installing again rebuilds it. It is also the biggest folder: the smallest chat model alone is two files of 2,841,481,184 and 557,368,096 bytes (`catalog.ts:109-110`). The same holds for Docker, where it lives in the `app-data` volume. After a restore without it, each part reads as "not installed" (what is installed is only what is on disk, `server/src/components/manager.ts:120`), the enabled WhatsApp connections wait and start when the connector is installed again (`server/src/channels/runtime.ts:123`), and the install is one click per part. Note: `packaging/text/README.txt` still says "Copy that folder to make a backup" for the whole `data` folder; with components installed that copy can be many gigabytes. Decide whether the text should say to leave `components` out.
  - **`icloud-bridge/` is not re-downloadable.** It is the managed bridge's own state, its Apple session (`BRIDGE_STATE`, `server/src/components/hooks.ts:143`, `:173`). Losing it means signing in to Apple again. It belongs in the backup. Its token is in the sealed `settings` row `icloud_bridge_token` (`hooks.ts:55`), which only the same `secret.key` can open (a token that cannot be opened is replaced by a new one, `hooks.ts:152-157`).
  - The managed bridge's `apple_bridge` link row has `managed: true` and a `127.0.0.1` port that changes at every start (`hooks.ts:179-181`): a restored row points at a stale port until the bridge starts and rewrites it.
- **JSON export** (`GET /transfer/export/json`, `server/src/modules/transfer/routes.ts:28`; format `shared/src/transfer.ts:50`, `version: 1`): people with contact points, fields, groups and dates, groups, relationship types and relationships, reminders, journal entries. It does not contain connections, conversations, messages, mail accounts, iCloud links, settings, media or the account. ARCHITECTURE v0.8: "Moving between modes goes through the JSON backup ... connections, mailboxes, iCloud links and media are set up again."
- **PGlite's own API.** `node_modules/@electric-sql/pglite/dist/interface-CnNdQWYm.d.ts` declares `dumpDataDir(compression?, doCheckpoint?)` (line 887) and a `loadDataDir` option (line 1102): a tarball of the data directory can be produced and loaded. Whether `dumpDataDir` is safe on a running server with the application writing to it, and its memory cost for a large folder, is not verified here.
- **No version tracking of the on-disk format.** ARCHITECTURE v0.8 "Gaps": "No upgrade path tested yet for PGlite's on-disk format"; PGlite is pinned (`server/package.json:24`, `0.6.3`) and "a folder written by a later PGlite may not open with an older one". PGlite 0.6.3 reports PostgreSQL 19.0; Docker runs 18.7.
- The two modes' data folders are not interchangeable (ARCHITECTURE v0.8). The schema is the same SQL in both (`server/src/db/migrations/`, nine files, `0000` to `0008`).

## Proposed approach

Three separable pieces. Do them in this order.

1. **One-click backup of the whole installation, embedded mode.** Add `server/src/modules/system/backup.ts` and routes `POST /system/backup` (creates) and `GET /system/backup/:name` (downloads), owner only, with the `X-Philotes-Request` header like every write (`server/src/lib/csrf.ts`). Content: a single archive with the database dump, `media/`, `icloud-bridge/` when it exists, and `secret.key`, never `components/`, plus a small manifest (Philotes version, PGlite version, migration count, date). Decide with the owner whether `secret.key` goes into the archive (see decisions). Prefer producing the database part with PGlite's `dumpDataDir` after a checkpoint, written to a temporary file in the data folder, not into memory. Add the method to the `Database` type in `server/src/db/client.ts:25` (embedded implements it; PostgreSQL answers "not supported here").
2. **Backup, Docker mode.** The app image installs `ffmpeg libgomp1 libdbus-1-3 ca-certificates xz-utils` from apt (`docker/Dockerfile:25`), none of which is a PostgreSQL client, so the app container has no `pg_dump`; the `db` container (`postgres:18.7-alpine`) does. Options: add `postgresql-client` to the image, or document the `docker compose exec db pg_dump` command in the README and offer the in-app button only in embedded mode. Pick with the owner.
3. **Restore.** A restore is "stop, replace the data, start". The app cannot replace its own open database. Plan: the restore route stages the archive in `<DATA_DIR>/restore-pending/`, then the normal shutdown sequence runs (`POST /system/shutdown`, ARCHITECTURE v0.8 "Shutdown"); at the next start `server/src/main.ts` checks for `restore-pending` before opening the database, validates the manifest, moves the old `db/` to `db.before-restore/`, loads the new one, and starts. Keep the old folder until the owner confirms. In Docker mode the same idea needs an owner decision (the app cannot restart itself).
4. **Moving between modes.** The embedded and PostgreSQL data folders cannot be swapped, but both speak SQL. Add an "export everything" and "import everything" pair at the SQL-row level (table by table, in dependency order, through the `Db` interface, so it works from either mode to the other), written to a versioned file. This is separate from the people-only JSON export, which stays as it is. A test must prove a round trip embedded -> PostgreSQL -> embedded gives identical rows. Sealed secrets stay valid only if the key moves too.
5. **Safe PGlite upgrade.** Before opening a data folder with a newer PGlite, `openEmbedded` (`server/src/db/client.ts:86`) should refuse to start when the manifest in the folder says it was written by a different PGlite major/minor, unless an automatic backup was made first. Write the PGlite version into `<DATA_DIR>/db.version` at every clean start; compare at start. If a folder cannot be opened, the app prints what to do (restore a backup, or open it with the version that wrote it) instead of a stack trace.
6. **UI.** A "Backup and restore" section on `web/src/features/transfer/TransferPage.tsx` or on the settings page, with i18n keys in `web/src/i18n/locales/{pt-BR,en}/`. Appearance: propose with screenshots and wait for approval. `GET /system/info` already tells the screen the mode; the screens do not use it yet (ARCHITECTURE v0.8 "Gaps").

## Decisions the owner must make

- Does the backup archive include `secret.key`? Including it makes the archive able to open every secret (it should then be protected, for example with a passphrase); leaving it out means a restore without the key loses the sealed secrets. There is no neutral default.
- Whether to encrypt the archive, and with what.
- Docker mode: bundle a dump client in the image, or keep Docker backups as documented commands.
- Where backups are stored by default and how many are kept.
- How restore is confirmed (appearance and wording).

## Out of scope

- Scheduled automatic backups and off-site copies (a follow-up once the manual one works).
- Backing up the Matrix bridges' volumes (separate containers with their own data; README, "Instalar" already lists them for the owner to copy). A bridge the owner runs on their own is also separate; the managed one (installed from Componentes) keeps its state in `<DATA_DIR>/icloud-bridge/`, which is inside the data folder (above).
- Merging two installations.

## How to verify

- Tests: backup then restore into an empty in-memory embedded database and compare table contents; manifest mismatch refuses restore; restore with a wrong or missing `secret.key` leaves the old data untouched; a pending restore is applied once only. Use `server/src/test/` helpers (`EMBEDDED_TEST_DB`, ARCHITECTURE v0.8 "Tests").
- Round-trip test between modes: run the same spec under `tools/check.sh test-server` (PostgreSQL) and `tools/check.sh test-server-embedded`.
- `tools/check.sh typecheck`, `tools/check.sh lint`, `tools/check.sh test-web`.
- Manual: with the portable folder (`tools/portable.sh`), create data, back up, delete `data`, restore, check people, conversations, an e-mail account password (sealed secret) and a media file.

## Risks

- A restore bug destroys the only copy. Never delete the old folder in the same step.
- `dumpDataDir` on a live database may hold the single PGlite connection for a long time and block every request (the database runs on the main thread; see `embedded-database-off-the-main-thread.md`).
- The archive contains personal data about other people; its handling is the owner's duty (`LICENSE`, Section 6).
- A folder on a synced or network drive may be inconsistent when copied (packaging README warns about this).

## Size

Large overall; piece 1 and 5 alone are medium. Restore is the delicate part.
