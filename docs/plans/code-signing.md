# Code signing and notarisation of the portable folder

Status: not started — help wanted

## Goal

Someone who downloads the portable folder for Windows or macOS opens it without a security warning that needs workarounds, or, if signing is not affordable, gets the smallest and clearest set of steps. The owner learns what each option costs before deciding.

## Where the code stands today

- The portable folder is unsigned and says so: `packaging/text/README.txt:54` ("This program is not digitally signed (signing costs money and has not been done)"). The same text covers first-run steps for Windows (an "Open File - Security Warning" or SmartScreen "Windows protected your PC", then "More info", "Run anyway"), for Smart App Control (unsigned scripts downloaded from the internet "can be blocked with no per-app override"; suggested workaround: unblock the ZIP before extracting; marked UNTESTED), and for macOS Gatekeeper (quarantined `Philotes.command`; "Open Anyway" in Privacy & Security, or `xattr -dr com.apple.quarantine`). Portuguese version: `packaging/text/LEIA-ME.txt:51-80`.
- The folder holds: a launcher script per platform (`packaging/launchers/Philotes.cmd`, `Philotes.command`, `philotes.sh`), the official unmodified Node.js binary of the platform under `runtime/` (version and SHA-256 pinned in `packaging/assemble.py`; `packaging/NOTES.md`, "Updating the Node pin"), and the built JavaScript. There is no Philotes-built executable. `packaging/NOTES.md`, "Layout".
- Output archives: `.zip` for Windows, `.tar.gz` for macOS and Linux, plus `SHA256SUMS.txt`, built by `tools/portable.sh` and `packaging/assemble.py` (sorted entries, fixed mtimes) and checked by `packaging/verify-archives.py` (which also checks the node header type: PE x86-64, Mach-O arm64, Mach-O x86-64, ELF x86-64).
- `packaging/NOTES.md`, "Needs a human on Windows and macOS" (line 74): one run by hand exists, on macOS with Apple Silicon ([`portable-on-windows-and-macos.md`](portable-on-windows-and-macos.md), "First report"); the first-run dialog text was not written down, and nobody has run these builds on Windows or on an Intel Mac. That text is exactly the information still missing. Since v0.9 the GitHub workflow (`.github/workflows/build.yml`, job `smoke`) unpacks each archive on a Windows, an Apple Silicon, an Intel macOS and a Linux runner and starts it with `packaging/smoke.mjs`; the workflow's own comment (line 83) says it does not see SmartScreen or Gatekeeper, because a file fetched by a runner carries no download mark. The checklist for a person is `portable-on-windows-and-macos.md`.
- **The app now also downloads programs and runs them** (v0.9): `llama-server`, `whisper-server`, `ffmpeg` and the iCloud bridge binary, from `<DATA_DIR>/components/` (`server/src/components/catalog.ts`). The project does not sign them and cannot: they are other projects' builds, pinned by SHA-256. ARCHITECTURE v0.9, "What is not promised": "Files that Philotes downloads carry no quarantine flag, but Gatekeeper's verdict on unsigned binaries is untried." What Windows (SmartScreen, antivirus) or an Apple Silicon Mac does with them is not verified. Signing the launcher would not change that.
- The macOS launcher already clears the quarantine flag of its own folder at every start (`packaging/launchers/Philotes.command:6`, `xattr -dr com.apple.quarantine .`), after the owner has opened it once. A notarised `.app` would have to rethink that line.
- The Node binary is signed by the Node.js project (not verified here; check on a Windows and a macOS machine). The scripts are not signed, and a script is what the user double-clicks.
- Reproducible archives (fixed mtimes, explicit modes) matter for any signing step that must not change the bytes after it is done.

## Proposed approach

1. **Collect evidence first (free).** Ask testers to run the checklist in `packaging/NOTES.md` and record, per OS version, exactly which dialog appears and whether the existing workarounds work, especially Smart App Control on Windows 11, and the macOS 15+ "Open Anyway" path. Put the findings into `packaging/NOTES.md` and correct `README.txt` and `LEIA-ME.txt`.
2. **What can be done for free:**
   - Publish `SHA256SUMS.txt` next to every archive and describe how to check it (already produced).
   - Make the launchers friendlier: print what they are about to do; keep the existing "Terminate batch job" note.
   - macOS: ship `Philotes.command` with the executable bit (already checked by `verify-archives.py`) and document the "Open Anyway" steps with screenshots. Consider a `.tar.gz` that avoids the quarantine flag only if the owner's download path does not set it (not verified; it is set by the browser, not by the archive).
   - Windows: the ZIP "Unblock" tip, once tested.
3. **Windows signing options (cost is an open question for the owner):** sign the launcher and any executable with a code-signing certificate from a certificate authority, or use a managed signing service. Which services exist, their prices and eligibility for an individual are not verified here; the owner must research and decide. Note that SmartScreen reputation is built over time even for signed files, depending on the certificate type (to be checked). A `.cmd` script cannot carry a normal Authenticode signature the way an executable does (PowerShell scripts can); the practical consequence is that a signed small launcher executable (new code, e.g. a tiny program that starts `runtime\node.exe`) might be needed. That is new native code; weigh it.
4. **macOS options (open questions):** the Apple Developer Program has a yearly fee (the owner should read the current price from Apple, not from this plan). Notarisation applies to signed apps, disk images or zipped apps; whether a folder of scripts plus the Node binary can be notarised as is, or needs to be packaged as an `.app` bundle (and signed with the hardened runtime, with the Node binary re-signed), is unverified. Packaging as an `.app` would change `packaging/assemble.py` and the launcher.
5. **If signing is chosen:** add a signing step after `assemble.py` and before archiving, keep archives reproducible apart from signatures, and extend `verify-archives.py` to check the signature fields. Keys and certificates must never enter the repository; the signing happens on the owner's machine.
6. Update `docs/ARCHITECTURE.md` v0.8 and the packaging notes if the layout changes.

## Decisions the owner must make

- Is any paid signing acceptable? What yearly budget, if any?
- Is a new small native launcher acceptable (Windows), or a `.app` bundle (macOS)?
- Who holds the certificates and does the signing (the repository must not).
- Whether to wait for tester evidence (step 1) before spending anything.

## Out of scope

- Signing the Docker image.
- Auto-update inside the app.
- Linux packaging beyond the existing `.tar.gz`.

## How to verify

- `python3 -I packaging/verify-archives.py` and `packaging/verify-linux.sh` stay green after any packaging change (run through `tools/check.sh run`, as `packaging/NOTES.md` describes).
- `tools/check.sh typecheck`, `tools/check.sh lint`, and the server/web suites are unaffected by packaging; run `tools/check.sh test-server-embedded` if the launcher or the start sequence changes.
- Manual, on a clean Windows 11 (Smart App Control on, and off) and a clean macOS (Apple Silicon and, if available, Intel; `packaging/text/README.txt` says macOS 13.5 or newer is required): download in a browser, extract, double-click, record every dialog, then run a second start.

## Risks

- Money spent without a guaranteed end of warnings (reputation systems).
- Signing can change bytes and break the reproducible-archive check.
- Certificates and notarisation credentials are secrets; a leak would let someone sign malware as the project.
- A native launcher adds code to maintain and to build for each platform.

## Size

Evidence and free improvements: small. Windows signing: medium. macOS notarisation (maybe an `.app` bundle): medium to large.
