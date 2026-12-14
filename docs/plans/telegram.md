# Telegram: entering the keys and turning the bridge on and off in the app

Status: not started — help wanted

## Goal

The owner enters their own Telegram `api_id` and `api_hash` (obtained at my.telegram.org) in the app, turns the Telegram bridge on, and can turn it off again, without editing `.env` or running a script by hand. Telegram asks every user of an unofficial client to use their own application keys, so the app must collect them from the owner.

## Where the code stands today

- Telegram is one of the four Matrix networks (`server/src/channels/matrix/networks.ts:71-84`; `docs/ARCHITECTURE.md`, "v0.3 contract"). Its bridge is the `mautrix-telegram` service in `docker-compose.bridges.yml:119-130`, profile `telegram`, with its config and data in the volume `mautrix-telegram-data`.
- It is **not switched off in the compose file**: it is an opt-in profile like the other three. It is simply not set up until the owner runs `tools/bridges-setup.sh telegram`.
- The keys today: `MATRIX_TELEGRAM_API_ID` and `MATRIX_TELEGRAM_API_HASH` in `.env` (`.env.example:50-53`). `tools/bridges-setup.sh:120-139` reads them (or prompts when there is a terminal), validates `api_id` as 1 to 12 digits and `api_hash` as 32 hex characters, and **skips Telegram** with a message if they are missing or malformed. The keys are written into the bridge's own `config.yaml` (`tools/bridges-setup.sh:359`: `.network.api_id` and `.network.api_hash`), not read by Philotes at run time.
- The script also creates the bridge's database and secrets, edits its config, installs the bridge's registration into Synapse, adds the network to `MATRIX_CHANNELS`, `COMPOSE_PROFILES` and `COMPOSE_FILE` in `.env`, and restarts Synapse if needed (`tools/bridges-setup.sh` end of file).
- The server's list of installed bridges is the environment variable `MATRIX_CHANNELS` (`server/src/config.ts:36-40`, `72`); a channel not in it reports `bridge_not_configured` (ARCHITECTURE "Environment and availability"). The Connections page shows the reason (`web/src/features/connections/ConnectionsPage.tsx:65`).
- **The app container has no Docker access:** no Docker socket is mounted (`docker-compose.yml`). Nothing in the app can create or start the bridge container, edit the bridge's volume, or restart Synapse.
- **The v0.9 components manager does not help here.** `server/src/components/` downloads pinned files into `<DATA_DIR>/components/` and `server/src/supervisor.ts` runs them as child processes of the app (ARCHITECTURE v0.9). It does not start containers, so it is not a way to switch the `mautrix-telegram` container on from the app. Making a Matrix bridge an installable component is the subject of `matrix-without-docker.md`, Options B and C.
- In embedded mode (portable folder) there are no bridges at all (see `matrix-without-docker.md`), so this plan applies to the Docker install only.
- README (section "Instagram, Messenger, Discord e Telegram", "Instalar" step 1) describes the keys flow for the owner.
- The terms-of-use risk of unofficial clients is documented in the same README section.

## Proposed approach

The hard part is not the form, it is that the app cannot change containers. Two ways; recommend the first.

1. **A small helper, run by the owner once** (smallest, safest): keep `tools/bridges-setup.sh` as the only thing that changes containers. Improve the in-app side only: when Telegram is `bridge_not_configured`, the Connections page shows a short, exact instruction ("run this command"), and the app offers a field to validate the pair before the owner runs it (same rules as the script: digits, 32 hex) and shows the exact command with the values filled, without ever sending them anywhere. Steps: add the reason text and the validation form in `web/src/features/connections/`; strings in `web/src/i18n/locales/{pt-BR,en}/connections.json`; no server change. This does not meet "no manual steps" and says so; it is the honest minimum.
2. **A real in-app switch** (meets the owner's rule, needs a design decision): add a tiny "bridge controller" container to `docker-compose.bridges.yml` that is the only one with Docker access, exposes a minimal HTTP API on the internal network (`enable telegram`, `disable telegram`, status), and runs the same logic as `tools/bridges-setup.sh` (or calls it). The app calls it with a shared secret, like the bridges' provisioning secret (`MATRIX_PROVISIONING_SECRET`). The app stores the keys sealed (`server/src/lib/secretBox.ts`) in the `settings` table (`server/src/db/schema.ts:302`) and sends them to the controller only at enable time. Disabling follows the removal steps that the README lists for one network. Risk and cost are discussed below.
3. Either way, `MATRIX_CHANNELS` is read once at start (`config.ts:72`), so turning a network on or off needs the app to re-read the list. With option 2, make the list come from the controller's status at runtime instead of the environment, or restart the app container through the controller.
4. Tests: `server/src/channels/matrix/provision.test.ts` already covers the provisioning side; add tests for the new reason and the controller client with a stub HTTP server.

## Decisions the owner must make

- Option 1 (instructions plus validation) or option 2 (a controller container with Docker access)? Option 2 gives Docker control to a new container; that is a security decision.
- Where the keys are kept after entry: only inside the bridge's config (as now), or also sealed in Philotes' settings so they survive a bridge rebuild.
- Wording and look of the form (appearance is the owner's decision; propose with screenshots first).
- Whether turning the bridge off also deletes its data, or keeps it (the README lists both paths).

## Out of scope

- The other three networks (the same controller would serve them later).
- Changing how Telegram login works (QR, phone, code), which the Matrix client already handles (`server/src/channels/matrix/login.ts`).
- The portable folder (see `matrix-without-docker.md`).

## How to verify

- `tools/check.sh test-server`, `tools/check.sh test-server-embedded`, `tools/check.sh test-web`, `tools/check.sh typecheck`, `tools/check.sh lint`.
- If the controller (option 2) touches the Matrix client or provisioning: `tools/check.sh test-matrix` (PostgreSQL only).
- A shell test for `tools/bridges-setup.sh` changes, using a throwaway project directory (the script already refuses to run without `.env` and takes a lock).
- Manual, with real Telegram keys: enable, log in, receive a message, disable, check that no leftover container, database or volume remains, and that the keys are gone from `.env`/settings when the owner asked for it.

## Risks

- Option 2 gives a container the Docker daemon (equivalent to root on the host). Keep it on the internal network only and never publish its port.
- The keys are credentials tied to the owner's Telegram account; never log them (ARCHITECTURE "Hard rules" 4).
- Removing a bridge before the owner removes the connection leaves the bridge logged into the owner's Telegram account (README, "Remover" says to delete the connections first).

## Size

Option 1: small. Option 2: large (a new container, its API, secrets, tests and removal logic).
