# Plans

Philotes is a personal CRM for one owner, published as source available code (see `LICENSE`; it is not an open source licence). These files are ready-made plans for work the owner wants done and has not done yet. Each one says what the code does today (with file references that were checked), the smallest version that fully works, what only the owner can decide, and how to test it. Where a fact could not be verified, the plan says so as an open question instead of guessing. Read `docs/ARCHITECTURE.md` and `docs/DESIGN.md` before you start.

| Plan | Goal | Size | Status |
|---|---|---|---|
| [`matrix-without-docker.md`](matrix-without-docker.md) | Instagram, Messenger, Discord and Telegram in the portable folder, or a clear "needs Docker" message | small (say it clearly); large (real support) | not started |
| [`semantic-search.md`](semantic-search.md) | Search by meaning, in both database modes | medium | not started |
| [`backup-restore-and-moving-between-databases.md`](backup-restore-and-moving-between-databases.md) | One-click backup and restore; move between embedded and PostgreSQL; safe PGlite upgrades | large | not started |
| [`embedded-database-off-the-main-thread.md`](embedded-database-off-the-main-thread.md) | Run the embedded database in a worker thread, with measurements | medium to large | not started |
| [`automation.md`](automation.md) | Rules, schedules and follow-ups that send messages, with no send locks | medium | not started |
| [`pix.md`](pix.md) | Generate a Pix "copia e cola" code and QR; optionally notice a payment | small (generate); medium (detect) | not started |
| [`assistant.md`](assistant.md) | An assistant that answers about the owner's data and drafts messages, never sending alone | large | not started |
| [`voice-calls.md`](voice-calls.md) | WhatsApp voice calls from the app (feasibility unverified) | small (research); large (calls) | not started |
| [`hermes-agent.md`](hermes-agent.md) | Let an external agent use the owner's own WhatsApp connection through a small HTTP bridge | medium | not started |
| [`blinko.md`](blinko.md) | Show the owner's Blinko notes app inside Philotes | small | not started |
| [`telegram.md`](telegram.md) | Enter Telegram keys and turn the bridge on and off in the app | small (instructions); large (real switch) | not started |
| [`apple-notes-editing.md`](apple-notes-editing.md) | Edit Apple Notes through the iCloud bridge | medium to large | not started |
| [`code-signing.md`](code-signing.md) | Signing and notarisation of the portable folder | small to large | not started |
| [`portable-on-windows-and-macos.md`](portable-on-windows-and-macos.md) | Run the portable folder by hand on real Windows and macOS machines and fix what fails | small (test); unknown (fixes) | macOS on Apple Silicon done once; Windows and Intel Mac open |
| [`audio-and-video-tools-on-macos.md`](audio-and-video-tools-on-macos.md) | Voice notes, images and video on a Mac, where ffmpeg and whisper are not in the catalog | small to large (by option) | not started |
| [`gpu-builds-and-bigger-models.md`](gpu-builds-and-bigger-models.md) | Test the parts marked untested (Vulkan builds, larger models, whisper) and remove the mark | small per part | not started |
| [`component-updates.md`](component-updates.md) | "Update available" for components, removal of old versions, and a routine for bumping pinned versions | small (routine); medium (code) | not started |

## How to pick one up

1. **Open an issue first** and say which plan you take. Some plans end in questions only the owner can answer; get the answer before writing code.
2. **Keep changes small.** One step of a plan per pull request. Follow the rules in `docs/ARCHITECTURE.md`, "Hard rules": no code copied from any other project, permissive licences only in `shared`, `server` and `web`, one owner (no companies, teams or roles), no session concept in conversations, no telemetry. Anything under GPL or a similar licence stays a separately fetched, optional component.
3. **Appearance is the owner's decision.** A plan that changes what the screens look like proposes it with screenshots and waits for approval. User-facing text is Brazilian Portuguese through i18n (`web/src/i18n/locales/{pt-BR,en}/`).
4. **Everything optional must install and remove itself from the app**, and must work in both install modes (Docker with PostgreSQL, and the portable folder with the embedded database), or say plainly why it does not.
5. **Run the checks** through `tools/check.sh` (never `npm`, `tsc` or `vitest` directly on the host): `tools/check.sh typecheck`, `tools/check.sh lint`, `tools/check.sh test-server`, `tools/check.sh test-server-embedded`, `tools/check.sh test-web`. Some areas have their own commands (`test-connectors`, `test-matrix`, `test-mail`, `test-dav`); `test-matrix` runs on PostgreSQL only.
6. **Update the docs** your change contradicts (`docs/ARCHITECTURE.md`, README) in the same pull request.

## Contributions and the licence

Under Section 5 of `LICENSE`, you keep the copyright in what you contribute, and by submitting a contribution to the original project you give the licensor a perpetual, worldwide, non-exclusive, royalty-free and irrevocable licence to use, modify, publish and distribute it as part of the software (and to license it to others under this licence or later versions that keep the restrictions of its Section 3), you confirm you have the right to submit it, and the licensor does not have to accept it. Read Section 5 yourself before contributing.
