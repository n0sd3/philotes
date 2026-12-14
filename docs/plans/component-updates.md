# Updating components: "update available", old versions, and a routine for new pins

Status: not started — help wanted

## Goal

When the project moves a component to a newer pinned version (a new llama.cpp, a new model file, a new ffmpeg, a new bridge release, a changed WhatsApp connector closure), the owner sees "update available" on that row instead of a part that has silently become "not installed". Old version folders do not pile up. And whoever bumps a pin has a written routine to follow, so a wrong size or hash never reaches the owners.

## Where the code stands today

- **"Installed" means one folder exists.** `ComponentManager.isInstalled(id)` is `existsSync(<DATA_DIR>/components/<id>/<catalog version>/)` (`server/src/components/manager.ts:78-83`, `dir` and `isInstalled`; the state in `stateOf`, line 117 and `:122`). Nothing else is stored about an install (ARCHITECTURE v0.9, "The data folder"). The version is the catalog entry's `version` string (`server/src/components/catalog.ts`), or for the WhatsApp connector the manifest's `version`.
- **What a version bump does today.** The new catalog says `version: "X"`; the folder on disk is `<id>/<old>/`. `stateOf` finds no `<id>/X/`, so the row reads `not_installed` with an "Install" button (ARCHITECTURE v0.9, "What is not promised": "No update in place. A component whose catalog version changes with an app update reads `not_installed` until it is installed again, and things that need it stop until then."). The old folder stays on disk, unused: nothing reads any folder but the current version's.
- **What stops working.** A model needs its runtime (`needs`). When the runtime's version changes, the model's own folder is still there and still reads `installed`, but `runtimeOf` finds no installed runtime (`server/src/ai/index.ts:83-88`), so `localModel` finds nothing and every function answers "no installed model does this" (`AI_CAPABILITY_UNAVAILABLE`, reason `no_model`; `ai.reason.no_model`). The model's row does not say why: "needs: llama.cpp" is shown only while the model is **not** installed (`web/src/features/components/ComponentsSection.tsx:73`). The owner has to find the runtime row, which says only "Install".
- **What an install of the new version does.** `install` plans the missing parts (`installNow`, `manager.ts:194`), `installOne` (`:375`) downloads, unpacks into `.staging/<id>-<version>/`, runs `setup`, renames the folder to `<id>/<version>/`, then **deletes every other folder in `<id>/`** (the loop over `readdir(home)`, `manager.ts:463-464`), drops the leftover downloads and runs `afterInstall`. A crash between the rename and the loop leaves both folders; nothing cleans that up (`boot` only wipes `.staging/`, `bootNow`, line 287). Remove deletes `<id>/` whole, old versions included (line 272).
- **A process may hold the old folder.** `remove` stops the component's processes before deleting, because "a running .exe and its DLLs cannot be deleted on Windows" (`manager.ts:268-270`). `installOne` does not stop anything before deleting the old version folder. A runtime process started from the old version is not possible after an app update unless it kept running across a hard kill (ARCHITECTURE v0.9: children "are not found again at the next start"), so this is an edge; whether it fails on Windows was not tried: not verified.
- **The WhatsApp connector's version.** `packaging/connector-manifest.py` walks the connector's production dependency closure from `package-lock.json` and sets `version` to the first 12 hex digits of `sha256(compact packages JSON + scripts/patch-lib.mjs)` (`packaging/connector-manifest.py:110-112`). So a changed dependency, a changed `license` or `hasInstallScript` value in the lockfile, or a changed patch script gives a new version; a change only in the connector's own `dist/` does not (the server copies the app's `dist/` over the installed folder at every load, ARCHITECTURE v0.9, "Loading"). With a new version, `loadConnectors` finds no `whatsapp-connector/<version>/` and the WhatsApp channel disappears until the owner installs the connector again (ARCHITECTURE v0.9, "Updates"). The enabled connections start by themselves after that install (`afterInstall` calls `startAll`, `server/src/components/hooks.ts`; `server/src/channels/runtime.ts`, `stopChannel` comment).
- **The ffmpeg pin.** The catalog comment (`catalog.ts:9-10`) says BtbN deletes a dated daily build after 14 days and keeps the last build of each month, so only month-end builds are pinned; the current pin is `autobuild-2026-11-30-12-45` (line 11) and the entry's `version` is the build's name. The Windows and Linux `path` values contain the same build name (`ffmpeg-<build>-win64-lgpl-8.1/bin/ffmpeg.exe`), and `ffmpegHooks` puts `dirname(path)` on `PATH` (`hooks.ts:247`). The claim about BtbN's retention is the catalog's own and was not re-checked for this plan.
- **What the pins consist of** (all in `server/src/components/catalog.ts`):
  - runtimes: a release tag in the URL constant (`LLAMA` line 6, `PRISM` 7, `WHISPER` 8) **and** inside the archive paths (`llama-b13171/llama-server`, `llama-prism-b12368-cefef7c/llama-server`), plus `size` and `sha256` for each platform;
  - models: a Hugging Face commit (`GEMMA_E2B_REV` and the others, lines 22-30) in the URL, plus file names, `size`, `sha256`, and the `ai.model` / `ai.mmproj` names that must equal the artifacts' `path`s;
  - the bridge: a release tag in `BRIDGE` (line 12), one binary per platform;
  - the connector: no pins in the catalog, all from the manifest.
- **What the existing test checks** (`server/src/components/catalog.test.ts`): https URLs, `size > 0`, a SHA-256 of the right shape, zip only on Windows, a model's files and its `needs`. It does not reach the network, so it cannot tell a wrong hash from a right one. A wrong hash or size reaches the owner as `hash_mismatch` or `size_mismatch` and the file is deleted, never resumed (`shared/src/components.ts:73`).
- **Where versions are repeated in prose:** ARCHITECTURE v0.9, "The catalog" (one row per entry) and `THIRD_PARTY_LICENSES.md`, section "Optional: components installed from the app (v0.9)" (the Version column), and the descriptions in `web/src/i18n/locales/{pt-BR,en}/components.json` where they quote a size or a tested state.
- No test covers a version change: `server/src/components/manager.test.ts` builds a `ComponentManager` on a small catalog it supplies itself (ARCHITECTURE v0.9, "Tests"), so a two-catalog test on one data folder is easy to write.

## Proposed approach

Steps 1-3 are code; step 4 is a document that can be written first and by itself.

1. **Know that an update exists.** In `ComponentManager.list()` (`manager.ts:137`), for a component that is not installed at the catalog version, `readdir(<root>/<id>)` and, when a folder of another version exists, report it as `updateFrom: <old version>` (a new nullable field in `componentItemSchema`, `shared/src/components.ts`; the lead's file, so the owner agrees to the schema change first). The state stays `not_installed` (an install is what makes it current), so nothing else in the manager changes.
2. **Show it, and say what depends on it.** On the row (`ComponentsSection.tsx`): "Update available: v old → v new", the button reads "Update" (the same `POST /components/:id/install`), and a part whose `needs` is not installed shows "waiting for the update of X" (extend the condition at line 73: today it is hidden for an installed part). Texts in both locales, Portuguese first. Appearance is the owner's decision: propose with screenshots. Add the same hint in the AI section when a function answers `no_model` while a model is installed (`web/src/features/ai/AiSection.tsx`).
3. **Clean up old versions.**
   - Before `installOne` deletes the old folder, stop what runs from it (for a runtime: the same two `supervisor.stop` calls `remove` makes, `manager.ts:268-270`), so Windows can delete it.
   - At boot (`bootNow`), when `<id>/<current>/` exists, delete the other folders of `<id>/` (a crash between the rename and the cleanup). Never delete the only copy.
   - Tests: two catalogs with two versions on one data folder: the row is `not_installed` with `updateFrom`; after the install only the new folder exists; a stale old folder is removed at boot only when the new one is there; a model stays `installed` while its runtime is being updated.
4. **Write the routine for bumping a pin** (put it where the owner decides: a section in ARCHITECTURE v0.9 and a short pointer in the header comment of `catalog.ts`). Draft, from what the repository says:
   1. Choose the new release. Runtime: a release tag. ffmpeg: a month-end build only (`catalog.ts:9-10`). Model: a commit of the model repository, never `main`. Bridge: a release tag.
   2. For every platform asset record the URL, the size in bytes and the SHA-256. ARCHITECTURE v0.9 says the existing values were read from the host's release or model API (digests of the release assets; the model tree listing). The exact calls are not written in the repository: not verified. **Download each file and compute the SHA-256 yourself, and compare it with what the host publishes**; do not copy a value you did not check.
   3. For each archive, list its contents and read the exact path of the executable (zip: central directory; tar: list it). The catalog header says that is how the paths were found. Remember the tag or build name is inside the path for `llama`, `llama-prism` and `ffmpeg`.
   4. Edit `catalog.ts`: the URL constant, `version`, and per platform `size`, `sha256`, `path`; for a model, the `*_REV`, the file names, `ai.model` / `ai.mmproj`; leave `ramBytes` as it is until it is measured again. Decide whether the new build is `untested` (see `gpu-builds-and-bigger-models.md`); a new build nobody ran should be.
   5. Edit the prose that repeats the version: the ARCHITECTURE row, `THIRD_PARTY_LICENSES.md` (Version column) and any locale description that quotes it.
   6. `tools/check.sh test-server` (`catalog.test.ts` and `manager.test.ts`), `tools/check.sh typecheck`, `tools/check.sh lint`.
   7. A real install through the screen on at least Linux (what the project has run), then the "Testar" button of each function the part serves. Windows and macOS: a volunteer (`portable-on-windows-and-macos.md`).
   8. Say in the pull request which files you downloaded and which hashes you computed. A wrong hash makes the install fail for everyone (`hash_mismatch`), so this is the one step not to skip.
5. **The connector.** Decide what an app update that changes the closure should do (see decisions). Whatever is chosen, step 2's "Update available" row covers it with no extra code, since the old `whatsapp-connector/<old>/` folder is there.

## Decisions the owner must make

- Is "not installed until the owner clicks Update" acceptable for the WhatsApp connector? Today an app update that changes the closure takes WhatsApp down until the click. Options: keep it (clear text on the Connections page), keep loading the old folder until the new one is installed (risky: the new connector code may need the new dependencies, not verified), or install it automatically after the owner agreed once (the rule so far is that nothing is downloaded unless the owner asks for that item).
- Whether a component should keep working at its old version until the update is installed (needs `dir()` to fall back; a larger change), or stay "not installed" as today.
- Whether the schema field `updateFrom` is the right shape (step 1), or a plain "update available" boolean is enough.
- Where the routine of step 4 lives, and who is allowed to bump a pin (the owner reviews the hashes).
- Look and wording of the update text (appearance).

## Out of scope

- Updating Philotes itself (the app has no auto-update; the portable folder is replaced by hand, `packaging/text/README.txt`, "HOW TO UPDATE").
- Checking by network whether a newer upstream release exists: the catalog is static and changes only with an app release.
- Delta downloads; downloading in the background.
- Changing which versions the project pins (a normal catalog change, step 4).

## How to verify

- `tools/check.sh test-server` and `tools/check.sh test-server-embedded` (the manager and routes tests), `tools/check.sh test-web` (the row and the AI hint), `tools/check.sh typecheck`, `tools/check.sh lint`.
- The tests listed in step 3, plus a web test that the Update button posts to the install route and that a model whose runtime is not installed shows the waiting text.
- Manual: with the real app, install a runtime and a model, bump the runtime's version in a local copy of the catalog (a test pin of any older release that exists), restart, and watch the row, the AI section, the install and the old folder.

## Risks

- Deleting an old version that something still uses: the stop in step 3 is the guard; test it on Windows.
- A wrong pin: the owner downloads gigabytes and the check fails at the end (models are the worst case). Hence the routine.
- An upstream host removing an asset (a deleted release, a deleted dated build) makes an install fail with an http status for everyone until the pin changes.
- A schema change in `shared/` touches every consumer of `ComponentItem` (server list, web row, fixtures, tests).

## Size

Step 4 (the routine): small. Steps 1-3: medium. The connector decision: small to write, but it is the owner's.
