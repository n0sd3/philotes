# Portable builds: notes for maintainers

End users get ONE folder (`Philotes/`) they unzip and double-click. It ships the official, unmodified
Node.js binary of the platform plus the built JavaScript. It does NOT ship the WhatsApp connector's
dependencies (GPL-3.0 code): only the connector's own code and a manifest of its packages, which the app
downloads when the owner installs the connector from Configurações → Componentes (v0.9). Without them the
server treats the connector as "channel not offered".

## Producing the archives

```
tools/portable.sh [linux-x64|win-x64|macos-arm64|macos-x64|all]     # default: all
python3 -I packaging/verify-archives.py                              # structural checks on the archives
packaging/verify-linux.sh                                            # runs the linux folder with no Node and no network
```

Output (git-ignored) in `dist-portable/`: `Philotes-<version>-<platform>/` (the folder), `.zip` for Windows,
`.tar.gz` for macOS and Linux, and `SHA256SUMS.txt` (covers every archive present). The version comes from the
root `package.json` if it has `version`, else `server/package.json`. Everything heavy runs through
`tools/check.sh run` (`packaging/build-inner.sh`, then `packaging/assemble.py`).

Steps: build shared, server, web and the WhatsApp connector; run `packaging/connector-manifest.test.py`; `npm ci --omit=dev --ignore-scripts -w @philotes/shared -w @philotes/server`
in `.cache/portable/stage` (only workspace package.json files, so no connector deps are fetched); workspace
symlinks become real copies; download the Node archive (cached in `.cache/portable/`), verify its pinned SHA-256,
keep only the node binary and Node's LICENSE; write the folder; archive with sorted entries, fixed mtimes,
numeric owner 0 (tar) and explicit modes. `.bin` shim folders of node_modules are left out (symlinks, unused).
The connector's `package.json`, `README.md`, `LICENSE`, `dist/` and `scripts/patch-lib.mjs` go to
`app/connectors/whatsapp/`, with `component-manifest.json` from `python3 -I packaging/connector-manifest.py
package-lock.json <out>`: the connector's production dependency closure walked the way Node resolves, one entry per
lockfile location (`path`, `version`, `resolved`, `integrity`, `license`, `hasInstallScript`). It exits 1 on a
non-https `resolved`, an integrity that is not sha512, or two packages landing on one path; its `version` (12 hex
digits of the SHA-256 of the compact `packages` JSON followed by `patch-lib.mjs`) names the component's folder.
Today: 189 packages; install scripts (never run) in `libzapitu-rf` and both `protobufjs`; no native code.

## Layout

```
Philotes/
  Philotes.cmd | Philotes.command | philotes.sh   launcher (sources: packaging/launchers/)
  LEIA-ME.txt, README.txt                         pt-BR and English (sources: packaging/text/)
  runtime/node(.exe), NODE-LICENSE
  app/  node_modules/  server/dist/main.js  shared/  web/dist/  LICENSE  THIRD_PARTY_LICENSES.md
        connectors/whatsapp/  package.json  dist/  scripts/patch-lib.mjs  component-manifest.json  README.md  LICENSE
  data/                                            NOT in the archive; created on first run
```

Launchers set `DATA_DIR=<folder>/data` and `PHILOTES_OPEN_BROWSER=1`, then run `app/server/dist/main.js`
(`WEB_DIST` defaults to `app/web/dist`). The `.cmd` is made CRLF at build time; the shell launchers are LF with
the executable bit set in the archive.

## Updating the Node pin

Edit `NODE_VERSION` and `PINS` in `packaging/assemble.py`: fetch
`https://nodejs.org/dist/v<version>/SHASUMS256.txt` and copy the four values (win-x64.zip, darwin-arm64.tar.gz,
darwin-x64.tar.gz, linux-x64.tar.xz). Also change the image tag in `tools/check.sh`. A mismatch aborts the build
and deletes the bad download. Pins now: v24.22.3, copied 2026-12-14.

## Checked automatically

- `verify-archives.py`: entries under `Philotes/`; no symlinks; no `.ts` sources of ours; no typescript, vitest,
  vite, eslint, drizzle-kit, libzapitu-rf, libsignal; launcher present; node header is PE x86-64 / Mach-O arm64 /
  Mach-O x86-64 / ELF x86-64; `.cmd` is CRLF ASCII; shell launchers LF + exec bit; runtime holds only node + licence.
- `verify-archives.py` also requires the licences (PostgreSQL's included), the migrations and the embedded
  database's `.wasm`, and refuses a build-only `package.json` in `app/`.
- `verify-archives.py` requires the connector's `dist/index.js`, `package.json`, `scripts/patch-lib.mjs`,
  `LICENSE` and a `component-manifest.json` that names libsignal and libzapitu-rf, and refuses any
  `node_modules/` under `app/connectors/` (libzapitu-rf and libsignal stay refused everywhere). It checks every
  archive in `dist-portable/`, so build all four of one version before running it.
- `verify-linux.sh`: the linux `.tar.gz`, unpacked, in `debian:bookworm-slim` (no Node, `--network none`): health
  200, `/` is the web app, second start says "already running" and exits 0, nothing written elsewhere inside the
  folder than `data/` (the rest of the machine is not watched), a database under `data/db`, SIGTERM exits 0,
  restart keeps `data/secret.key`, SIGHUP exits 0 and leaves no lock.

## Needs a human on Windows and macOS (nobody has run these builds there yet)

Since this was written: one run by hand on macOS (Apple Silicon, v0.9.0) passed every step; it is in
`docs/plans/portable-on-windows-and-macos.md`, "First report". Windows and Intel Macs are still open.

Please report: OS and version, and what you saw at each step.

1. Download the archive; (Windows: optionally right-click the ZIP, Properties, Unblock). Unzip into a folder
   with a space and an accent in its path (for example `Meus Documentos\Philotes teste`).
2. Double-click the launcher. Note the first-run dialog (SmartScreen / Smart App Control / Gatekeeper) and what
   it took to get past it.
3. A text window shows "Philotes is running at http://127.0.0.1:...", and the browser opens.
4. Create the owner account; add a person.
5. Close the window; start again: the person is still there (data kept in `data/`).
6. Start a second copy while the first runs: it says where the first one is and does not break it.
7. Close the window and delete the folder: nothing is left elsewhere (check the user profile and the registry
   for a "Philotes" entry; there should be none).
8. macOS: also try on both Apple Silicon and Intel if available, and a Linux desktop double-click.
