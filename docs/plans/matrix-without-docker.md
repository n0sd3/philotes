# Instagram, Messenger, Discord and Telegram without Docker

Status: not started — help wanted

## Goal

The owner of the portable folder (embedded database, no Docker) can use Instagram, Messenger, Discord and Telegram in Philotes, or is told plainly in the app why they are not available in that install. Today they are Docker-only.

## Where the code stands today

- All four networks go through one Matrix homeserver (Synapse) plus one mautrix bridge per network, each in its own container: `docker-compose.bridges.yml` (Synapse image at line 41; bridges and their profiles from line 83), prepared by `tools/bridges-setup.sh`. `docs/ARCHITECTURE.md`, section "v0.3 contract", describes the design.
- The client is built into the server: `server/src/channels/matrix/` (`index.ts`, `http.ts`, `login.ts`, `sync.ts`, `rooms.ts`, `inbound.ts`, `outbound.ts`, `media.ts`, `networks.ts`, `deadLetter.ts`). It is a plain Matrix client that long-polls `/sync`, plus a client of each bridge's provisioning API. It is not an appservice.
- The client creates one Matrix account per connection through a Synapse-only endpoint: `/_synapse/admin/v1/register` with an HMAC of a shared secret (`server/src/channels/matrix/http.ts:150-160`). The password of that account is derived from `SECRET_KEY` (ARCHITECTURE, "The Matrix account of a connection").
- Everything else the client calls is standard Matrix client-server API (`/_matrix/client/v3/sync`, `/login`, `/rooms/.../send`, media download and upload; see `http.ts`, `media.ts`) and the bridges' own provisioning API (`networks.ts`: `api: "v1" | "v3"`).
- Matrix is "configured" only when `MATRIX_SERVER_NAME`, `MATRIX_REGISTRATION_SECRET` and `MATRIX_PROVISIONING_SECRET` are set (`server/src/config.ts`; ARCHITECTURE, "Environment and availability"). In embedded mode they are normally absent, so every Matrix channel reports `matrix_not_configured` (ARCHITECTURE v0.8, "Environment").
- The Connections page already shows an "unavailable" reason per channel: `web/src/features/connections/ConnectionsPage.tsx:65` (key `connections.unavailableReason.<reason>`; the reason texts are in `web/src/i18n/locales/{pt-BR,en}/connections.json`).
- `docker-compose.yml:42` uses `postgres:18.7-alpine`; the bridges keep their databases in that same PostgreSQL (README, "O que roda onde"). The embedded mode has no server for them to connect to.
- The app container does not mount a Docker socket (`docker-compose.yml`), so today nothing inside Philotes can start or stop a bridge container. The only installer is the shell script run by hand.
- **The components manager exists (v0.9).** `server/src/components/` downloads a pinned, SHA-256-checked archive into `<DATA_DIR>/components/` and `server/src/supervisor.ts` starts it as a child process on `127.0.0.1` (ARCHITECTURE v0.9, "The supervisor"). An optional binary is a catalog entry in `server/src/components/catalog.ts` plus, if it needs steps of its own, hooks in `server/src/components/hooks.ts`. This is the mechanism options B and C below would use, in both install modes. It does not create builds that do not exist: a platform with no artifact is shown as unavailable with a reason (`no_build`, `shared/src/components.ts:57-65`).
- Checked for the project on 2026-12-14 from the projects' release pages (not re-verified here): the mautrix bridges publish release binaries only for Linux and macOS arm64 (no Windows, no Intel Mac), and no Matrix homeserver publishes Windows or macOS binaries.
- Licences: Synapse and the mautrix bridges are AGPL-3.0 and run unmodified in their own containers (`THIRD_PARTY_LICENSES.md`, "Optional: Matrix homeserver and bridges").

## Proposed approach

The options, honestly:

| Option | What it means | Verdict |
|---|---|---|
| A. Docker-only, said clearly | Keep the architecture. In embedded mode the four channels say, in the app, that they need the Docker install and what that is. | Smallest. Does not give the portable user the networks. |
| B. A lighter homeserver | Replace Synapse with a smaller Matrix server that could be fetched as a binary. | Unverified: on 2026-12-14 no homeserver was found to ship Windows or macOS binaries, and the bridges still would not run on those systems. Does not remove the bridge problem. The download-and-run mechanism now exists (see above); the missing piece is the binaries. |
| C. Direct per-network connectors | One optional connector (like `connectors/whatsapp/`) per network, speaking the network's own protocol, no Matrix. | Large, one project per network, and each needs its own permissive-licence (or separately fetched) library. The owner's licence rules apply. Not verified to exist for every network. |

Recommended: **A now**, because it is the smallest thing that is honest. B and C stay as later work and are described here so nobody redoes the analysis.

Steps for A:

1. Decide where the "needs Docker" decision lives. The server already knows the mode (`GET /system/info`, `server/src/modules/system/routes.ts`, schema `systemInfoSchema` in `shared/src/system.ts`). Add a new `ChannelUnavailableReason` value (for example `needs_docker`) in `shared/src/connections.ts`, next to `matrix_not_configured` and `bridge_not_configured`.
2. In `server/src/channels/matrix/index.ts`, where the drivers are created, return that reason when the database mode is `embedded` and Matrix is not configured. (The driver factory does not receive the mode today: `createMatrixDrivers({ matrix, secretKey })`. Pass it in from `main.ts`.)
3. In `web/src/features/connections/ConnectionsPage.tsx`, show the reason with a short explanation and no dead button. Add the keys to `web/src/i18n/locales/pt-BR/connections.json` and `en/connections.json` (pt-BR text is the main one).
4. Update the README section "Instagram, Messenger, Discord e Telegram" and `packaging/text/README.txt` / `LEIA-ME.txt` to say the same thing. The README's section "Pasta portátil" already says these four networks need Docker; the app itself does not say it yet.
5. Test: a unit test that the driver list carries the new reason in embedded mode; a web test that the page shows the text.

For B or C, first write a short research note (with `path:line` references to the Matrix calls the client makes, listed above) and open an issue. Do not start code before the owner picks.

## Decisions the owner must make

- Is "Docker-only, said clearly" acceptable for these four networks, or is a portable solution wanted even if it is large?
- If a portable solution is wanted: Option B or C? For C, which network first?
- Wording of the "needs Docker" explanation, and whether the page links to instructions (appearance is the owner's decision; propose with screenshots and wait for approval).

## Out of scope

- Starting or stopping bridge containers from inside the app (no Docker socket is mounted; this would be a security decision on its own).
- Importing old conversation history; end-to-end encrypted rooms (already listed as unsupported in README, "O que não é suportado").
- Telegram keys flow: see `telegram.md`.

## How to verify

- `tools/check.sh typecheck`, `tools/check.sh lint`.
- `tools/check.sh test-server` (driver reasons), `tools/check.sh test-server-embedded` (the embedded run must show the new reason), `tools/check.sh test-web` (Connections page).
- `tools/check.sh test-matrix` covers the Matrix client against a throwaway Synapse. It runs on PostgreSQL only (ARCHITECTURE v0.8, "Gaps"); it is not needed for Option A unless `server/src/channels/matrix/` logic changes.
- Manual: start the portable folder (`tools/portable.sh`), open Connections, check the four channels at 360, 393 and 1200 px width, light and dark.

## Risks

- A reason string added to a shared schema must be handled by every consumer (web fallback at `ConnectionsPage.tsx:65` already falls back to `matrix_not_configured`).
- If B or C is chosen later, the bridges' ban risk (Meta and Discord do not allow unofficial clients; README, "Risco: termos de uso das redes") stays the same or grows.

## Size

Option A: small (one enum value, one condition, two locale files, doc text). Option B: unknown, probably large. Option C: large per network.
