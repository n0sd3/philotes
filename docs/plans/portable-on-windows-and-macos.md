# The portable folder on real Windows and macOS

Status: one run done on macOS (Apple Silicon), see "First report"; Windows and Intel Mac still open — help wanted. **This is a test-and-report job first, a code job only where a step fails.**

## Goal

A person who is not the author unpacks the portable folder on a real Windows PC and on a real Mac, starts it by double-clicking, uses it for a few minutes, and reports exactly what happened at each step. Where a step fails or the text in the folder is wrong, the report names the file to change, and the change is made. When this is done, "HONEST WARNING: this build has NOT been tested on real Windows or macOS machines" can be removed from the two text files, or replaced by what was found.

## Where the code stands today

- **Until the first report below, nobody had started the folder by hand on Windows or macOS; on Windows and on Intel Macs nobody has yet.** `packaging/NOTES.md`, section "Needs a human on Windows and macOS" (line 74), says so, and so do `packaging/text/README.txt` (line 80, "HONEST WARNING") and `packaging/text/LEIA-ME.txt` (line 84, "AVISO HONESTO"). `CONTRIBUTING.md` (line 12) says a report from someone who ran it counts as much as code.
- **What the continuous integration does see.** `.github/workflows/build.yml` builds the four archives (job `portable`, line 60), runs `python3 -I packaging/verify-archives.py`, and then, job `smoke` (line 84), unpacks each archive on a runner of its own system (`ubuntu-24.04`, `windows-latest`, `macos-latest` which is Apple Silicon, `macos-15-intel`) and runs `packaging/smoke.mjs` with the folder's own Node. The script checks, in this order: the start prints `Philotes is running at http://127.0.0.1:37xx`; health answers 200; the web app is served; a fresh folder asks for the owner; the owner is created; `/system/info` says embedded mode and `canShutdown`; `data/` holds `secret.key` and `db/PG_VERSION`; a second start says "already running" and exits 0; the quit route answers 202 and the server exits 0 without a lock file; a second run keeps the owner and signs in; a `SIGKILL` leaves a lock; the launcher itself (`Philotes.cmd` through `cmd.exe`, `Philotes.command`, or `philotes.sh`) takes the dead lock over, starts, keeps the data, and exits 0 on quit.
- **What it cannot see** (the workflow's own comment, line 83, names the first two; the rest is read from `packaging/smoke.mjs` and the workflow):
  - SmartScreen, Smart App Control and Gatekeeper: a file fetched by a runner carries no download mark.
  - A real double click, and the window that opens with it.
  - The browser opening: the smoke test sets `PHILOTES_OPEN_BROWSER=0` (`packaging/smoke.mjs:33`).
  - Closing the console window (`SIGHUP` on Windows, with the 10 s kill the server plans for, `server/src/main.ts:79-81`) and the "Terminate batch job (Y/N)?" question (`packaging/text/README.txt:62`).
  - A folder with a space and an accent in its path (the runner's path is `unpacked/Philotes`, `build.yml:108-111`), and a folder inside OneDrive or iCloud Drive, which the text warns about (`README.txt:19-22`).
  - Installing a component from Configurações → Componentes: `smoke.mjs` never calls `/components`.
  - Real hardware, older systems (the text promises Windows 10 and macOS 13.5 or newer, `README.txt:17`; the runners are whatever GitHub currently gives: not verified which versions), antivirus software.
- **The checklist already exists**, in `packaging/NOTES.md` lines 74-88 (eight steps; it asks for the OS and version and "what you saw at each step"). It predates v0.9, so it has nothing about quitting from the app or about components.
- **The texts a tester compares with what they see:** `packaging/text/README.txt` (English) and `LEIA-ME.txt` (Portuguese): "HOW TO START" (line 7), "WHAT IT NEEDS" (16), "HOW TO STOP" (24; the quit button is Configurações → Sistema, `web/src/features/system/SystemSection.tsx`), "WHERE THE DATA IS" (28), "OPTIONAL PARTS" (35), "FIRST RUN: SYSTEM WARNINGS" (51-76: the Windows warning and SmartScreen wording, Smart App Control marked "UNTESTED", the Gatekeeper "Open Anyway" path, `xattr`, `chmod`). The Portuguese file has the same sections: first-run warnings are lines 51-80.
- **The launchers** are in `packaging/launchers/`. `Philotes.cmd` clears the settings that could change how Philotes runs (lines 16-23), sets `DATA_DIR=%CD%\data` (24) and `PHILOTES_OPEN_BROWSER` (25), runs `runtime\node.exe` (26), and pauses on an error (27-33). `Philotes.command` clears the quarantine flag of its own folder (line 6) and then `exec`s the bundled Node (22). The browser is opened by the server: `browserCommand` and `openBrowser` in `server/src/embedded/instance.ts:177-196` (`cmd /c start "" <url>` on Windows, `open` on macOS, `xdg-open` elsewhere).
- Since v0.9 the folder also downloads optional parts into `data/components/` (`README.txt:35-41`). Their executables are not signed by the project; what Windows or macOS does with them is untried (ARCHITECTURE v0.9, "What is not promised": "Unsigned binaries on macOS").
- Signing and notarisation are a different plan (`code-signing.md`); this plan is how to collect the evidence that plan asks for.

## First report: macOS on Apple Silicon, v0.9.0, 2026-12-14

Reported from the owner's Mac (Apple Silicon, 16 GB, macOS 27.2), with made-up data and no real account. Every step of the approach below passed:

- Downloaded with a browser, so the archive carried the quarantine mark; the SHA-256 matched. Unpacked with Archive Utility: the mark went on to `Philotes.command` and `runtime/node`.
- First double click was refused by macOS; after "Open Anyway" in System Settings the launcher ran, printed `Philotes is running at http://127.0.0.1:3777` and opened the browser at the setup page. **The exact words of the macOS dialogs were not written down**: that is still wanted. The second start showed no warning (the launcher removes the quarantine mark from the folder).
- Account, person, reminder and journal entry created; Settings → System showed the portable mode, 0.9.0 and the data folder inside the unpacked folder.
- Components: `llama`, `embeddinggemma-2`, `gemma-4-e2b` and `icloud-bridge` installed, ran and were removed by their buttons; their folders were gone and no process was left. Embeddings: 768 numbers (12.5 s the first time, 37 ms the second). Text: 3.2 s, then 0.2 s. Image: 1.1 s, then 0.5 s. The audio test (a tone) answered empty, then "[music]". The bridge started and the Apple sign-in was offered (not done).
- Quit from Settings → System twice: no lock file and no process left; the data were there at the next start.
- `packaging/smoke.mjs` on a fresh copy: `SMOKE OK`, 22 checks (it took port 3778 because the first copy was running).
- After deleting the folder: nothing under `~/Library`, no new LaunchAgent.

What the run noticed, not fixed here unless said:

- The text window showed a Fastify deprecation warning (`FSTDEP022`). Fixed after the report (`routerOptions` in `server/src/app.ts`).
- The bridge binary is downloaded by Philotes, so it carries no quarantine mark and macOS never evaluates it; it is signed ad hoc only. See [`code-signing.md`](code-signing.md).
- The image description came with Markdown marks shown as typed (`**Red**`).
- The bridge's process shows as `icloud-bridge serve` (the folder's name), not as `skykeep-bridge`.
- Empty `data/components/.downloads` and `.staging` folders stay after everything is removed, and the bridge's data live in `data/icloud-bridge`, removed only when the box is ticked. Both are as designed.
- The interface followed the browser's language (English there).

## Proposed approach

1. **A volunteer runs the checklist** below on Windows (10 or 11) and on macOS (Apple Silicon and, if available, Intel), from the archive of a tagged release or of the `portable` artifact of a green workflow run. The steps 1-8 are `packaging/NOTES.md` lines 78-88; 9-11 are new for v0.9.
   1. Download the archive in a browser (not with a command line tool, which sets no download mark). Windows: optionally right-click the ZIP, Properties, Unblock. Check the SHA-256 against `SHA256SUMS.txt` (not verified here that the release carries it: the `release` job uploads `dist/*`, `build.yml:127`, and `build.yml:79` lists it in the artifact).
   2. Unzip into a folder with a space and an accent (for example `Meus Documentos\Philotes teste`).
   3. Double-click the launcher. Write down the first dialog word for word (SmartScreen, Smart App Control, Gatekeeper, an antivirus), and every click it took.
   4. A text window must say `Philotes is running at http://127.0.0.1:...` and the browser must open on it. Note how long that took.
   5. Create the owner account; add a person.
   6. Close the window by its X; start again: the person must still be there.
   7. Start a second copy while the first runs: it must say where the first one is and not break it.
   8. Quit with the button in Configurações → Sistema: the page must say Philotes stopped and the window must close or end by itself.
   9. Close the window and delete the folder: nothing may be left elsewhere (the user profile, and on Windows the registry, for anything called Philotes).
   10. (New) In Configurações → Componentes install the smallest part: the iCloud bridge, 16,148,992 bytes on Windows, 12,675,248 on Apple Silicon, 13,340,904 on Intel (`server/src/components/catalog.ts`, entry `icloud-bridge`). Write down the row's state; if it shows a failure reason or a failed process, copy its text (it may hold a path: remove your user name).
   11. (New) Also try once from a folder inside OneDrive (Windows) or iCloud Drive / Desktop and Documents sync (macOS), because the text says not to. Say whether the start, the second start and the quit still work. Not verified what happens.
   12. macOS only, also on the other chip if available. Optionally a Linux desktop double click (`NOTES.md` step 8).
2. **Where reports go.** Open an issue and say which system and version (`CONTRIBUTING.md:9`). There is no issue template (`.github/` holds only `workflows/build.yml`); adding one that asks for the fields above is a small first step. Do not paste conversations, e-mail addresses or file paths with a user name.
3. **When a step fails, change the file the table says**, one failure per pull request:

| What failed | Where to look first |
|---|---|
| The dialog text, or the way past it, is not what the folder's text says | `packaging/text/README.txt` and `LEIA-ME.txt` (sections "FIRST RUN: SYSTEM WARNINGS"); then the evidence goes into `packaging/NOTES.md` and `code-signing.md` |
| Double click does nothing, closes at once, or the window text is wrong | `packaging/launchers/Philotes.cmd`, `Philotes.command`, `philotes.sh`. `verify-archives.py` requires the `.cmd` to be CRLF and ASCII and the shell launchers LF with the executable bit (`NOTES.md`, "Checked automatically"): keep that |
| The server does not start, or says the port or the folder is busy | `server/src/embedded/instance.ts` (`takeInstanceLock` line 86, `listenOnFirstFree` line 151), `server/src/main.ts` |
| The browser does not open | `browserCommand` / `openBrowser`, `server/src/embedded/instance.ts:177-196`, and `PHILOTES_OPEN_BROWSER` in the launcher |
| The database fails in a synced folder, a long path, or a path with accents | `openEmbedded`, `server/src/db/client.ts:86`; if it is the folder's place, the warning text `README.txt:19-22` becomes stronger |
| A file name from a message is refused on the disk | `sanitizeFileName`, `server/src/lib/media.ts` (ARCHITECTURE v0.8, "File names on disk") |
| The window close or Ctrl+C leaves a lock or a half-written database | the shutdown sequence in `server/src/main.ts:79-100` and the lock in `instance.ts` |
| A component does not unpack or start on Windows or macOS | `tarCommand`, `server/src/components/platform.ts:15`; `ComponentManager.tar`, `server/src/components/manager.ts`; the start line in `server/src/ai/index.ts` or `server/src/components/hooks.ts`; ARCHITECTURE v0.9, "The supervisor". Note: no test unpacks a zip, because only Windows and macOS have the tool (`server/src/components/manager.test.ts:384`) |
| The archive itself is wrong (modes, missing files) | `packaging/assemble.py`, `packaging/verify-archives.py` |

4. **Fold what was found back into the text.** When a step was run on real systems, replace the "HONEST WARNING" paragraph in both text files with what was tested (system, version, date) and what was not. The Portuguese text is the main one.
5. **Optional, small:** make the CI smoke test cover one more thing it can: install the bridge component against a local test server, or start from a path with a space and an accent. Each is a change to `packaging/smoke.mjs` and `.github/workflows/build.yml`; the workflow's own rule is "no third-party actions" (`build.yml:5`).

## Decisions the owner must make

- Where reports are collected (issues with a template, or another place), and whether a report may be posted with screenshots.
- Whether a failing step blocks the next release, or is documented first.
- Wording changes in `README.txt` / `LEIA-ME.txt` are what users read first: the owner approves them.
- Whether the "HONEST WARNING" is removed after one successful report per system, or after more. The plan does not pick a number.

## Out of scope

- Signing, notarisation, a `.app` bundle or a native launcher (`code-signing.md`).
- Linux packaging beyond the existing `.tar.gz`.
- Testing the optional AI models on real hardware (`gpu-builds-and-bigger-models.md`).
- Automatic updates.

## How to verify

- Each pull request that changes a launcher, a text or a script: `python3 -I packaging/verify-archives.py` and `packaging/verify-linux.sh` stay green (through `tools/check.sh run`, as `packaging/NOTES.md` describes); the `smoke` job of the workflow is green on all four systems.
- `tools/check.sh test-server-embedded` if `server/src/embedded/` or the start or shutdown sequence changes.
- The real check is a person on a real system repeating the failed step on the new build. Say so in the pull request.

## Risks

- A tester with real data: the folder must be fresh (`data/` absent); `smoke.mjs` refuses to run over an existing one for the same reason.
- Reports may contain a user name or a path. Ask the tester to remove them.
- Changing a launcher can break the CI smoke test or the CRLF/ASCII/executable-bit checks; run both.
- A fix made only for Windows 11 may break Windows 10: say which version each fix was seen on.

## Size

The checklist: small (about an hour per system). Fixes: unknown until the reports exist; each is probably small. A real fix for something like a synced folder may be medium.
