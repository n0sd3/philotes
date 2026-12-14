# Third-party licenses

Philotes' own code is under the license in `LICENSE`. The packages below keep their own licenses; their copyright notices ship inside each package (`node_modules/<package>/LICENSE`) and, for the web app, inside the built bundle where the package provides one.

This list covers the **direct** dependencies declared in the `package.json` files, with the license read from each installed package. Update it whenever a dependency is added, removed or upgraded. The core accepts only MIT, Apache-2.0, BSD and ISC; anything else must be an optional, separate component listed in its own section.

## Shipped in the application

| Package | Version | License | Where |
|---|---|---|---|
| @electric-sql/pglite | 0.6.3 | Apache-2.0 OR PostgreSQL (its PostgreSQL code: PostgreSQL License) | server (the embedded database, loaded only without `DATABASE_URL`; includes its `pg_trgm` and `unaccent` modules) |
| @fastify/cookie | 11.1.5 | MIT | server |
| @fastify/multipart | 10.1.9 | MIT | server |
| drizzle-orm | 0.45.4 | Apache-2.0 | server |
| fastify | 5.12.9 | MIT | server |
| imapflow | 2.11.0 | MIT | server (e-mail: IMAP) |
| mailparser | 3.14.3 | MIT | server (e-mail: reading messages) |
| nodemailer | 10.5.0 | MIT-0 | server (e-mail: building and sending messages) |
| opus-decoder | 0.7.12 | MIT | server (local AI: decodes Ogg/Opus voice notes to WAV for transcription, v0.9). Its dependencies: `@wasm-audio-decoders/common` 9.0.7 (MIT), `simple-yenc` 1.0.4 (MIT), `@eshaz/web-worker` 1.2.2 (Apache-2.0) |
| pg | 8.23.1 | MIT | server |
| sanitize-html | 2.18.2 | MIT | server (e-mail: the HTML of received messages) |
| ws | 8.23.2 | MIT | server (Discord login QR over WebSocket) |
| zod | 4.6.7 | MIT | shared, server, web bundle |
| @emotion/react | 11.14.0 | MIT | web bundle |
| @emotion/styled | 11.14.1 | MIT | web bundle |
| @mui/icons-material | 9.6.0 | MIT | web bundle |
| @mui/material | 9.6.0 | MIT | web bundle |
| @tanstack/react-query | 5.108.7 | MIT | web bundle |
| i18next | 27.2.12 | MIT | web bundle |
| react | 19.3.1 | MIT | web bundle |
| react-dom | 19.3.1 | MIT | web bundle |
| react-i18next | 18.0.3 | MIT | web bundle |
| qrcode.react | 4.2.0 | ISC | web bundle |
| react-router | 8.5.4 | MIT | web bundle |

PGlite is PostgreSQL compiled to WebAssembly. Its npm package carries only the Apache-2.0 `LICENSE`; the PostgreSQL License asks that its copyright notice travel with every copy of the PostgreSQL code, so a build that ships PGlite (the portable folder) includes the PostgreSQL License text next to this file, as `POSTGRESQL-LICENSE.txt` (kept in `packaging/`, copied from PostgreSQL's own `COPYRIGHT` file). PGlite has no dependencies of its own.

## Development only (build, lint, tests; not in the runtime image)

| Package | Version | License |
|---|---|---|
| @eslint/js | 10.0.1 | MIT |
| @testing-library/dom | 10.4.2 | MIT |
| @testing-library/jest-dom | 8.0.0 | MIT |
| @testing-library/react | 16.3.3 | MIT |
| @testing-library/user-event | 14.6.15 | MIT |
| @types/node | 24.19.5 | MIT |
| @types/pg | 8.23.1 | MIT |
| @types/react | 19.3.3 | MIT |
| @types/react-dom | 19.3.0 | MIT |
| @types/sanitize-html | 2.16.2 | MIT |
| @types/ws | 8.18.1 | MIT |
| @vitejs/plugin-react | 6.3.1 | MIT |
| drizzle-kit | 0.31.11 | MIT |
| eslint | 10.17.0 | MIT |
| eslint-plugin-react-hooks | 7.1.1 | MIT |
| globals | 17.15.0 | MIT |
| jsdom | 31.2.0 | MIT |
| typescript | 6.0.3 | Apache-2.0 |
| typescript-eslint | 8.75.0 | MIT |
| vite | 8.4.2 | MIT |
| vitest | 5.1.2 | MIT |

## Transitive, shipped with the e-mail code

The four e-mail packages above bring these into the runtime image (read from `package-lock.json`). Everything else they pull in is MIT. BSD and ISC require their notices to travel with the code: each package's `LICENSE` file is kept inside `node_modules` in the image.

| Package | License | Pulled in by |
|---|---|---|
| @zone-eu/mailsplit | MIT OR EUPL-1.1+ (used under MIT) | mailparser |
| domelementtype, domhandler, domutils, entities (several versions) | BSD-2-Clause | htmlparser2 (sanitize-html, mailparser) |
| deepmerge-ts | BSD-3-Clause | html-to-text (mailparser) |
| source-map-js | BSD-3-Clause | postcss (sanitize-html) |
| picocolors | ISC | postcss (sanitize-html) |
| split2 | ISC | pino-abstract-transport (imapflow's own logger, which Philotes switches off) |

## Transitive, build-time only

These packages come in through `package-lock.json` under a license other than MIT, Apache-2.0, BSD or ISC. All are marked `dev` in the lockfile: they are used only while building, linting or testing, and are not shipped in the application image (the build stage ends with `npm prune --omit=dev`, and only `node_modules` after the prune is copied to the final image).

| Package | License | Pulled in by |
|---|---|---|
| lightningcss (and its per-platform `lightningcss-*` binaries) | MPL-2.0 | vite |
| caniuse-lite | CC-BY-4.0 | browserslist (build tooling) |
| lru-cache (copy nested under jsdom), minimatch, @isaacs/nonrecursive-glob-match | BlueOak-1.0.0 | jsdom (tests), eslint and typescript-eslint (lint) |

## Fonts (shipped in the web app)

| Font | File | License | Notice |
|---|---|---|---|
| Inter Variable (The Inter Project Authors, https://github.com/rsms/inter) | `web/public/fonts/inter/InterVariable.woff2` | OFL-1.1 | `web/public/fonts/inter/OFL.txt` |

## Container images

| Image | Use |
|---|---|
| `node:24.22.3-slim` | builds and runs the application |
| `postgres:18.7-alpine` | database (PostgreSQL License) |

## Optional: Matrix homeserver and bridges (separate containers)

Used only when the owner sets up Instagram, Messenger, Discord or Telegram (`docker-compose.bridges.yml`, `tools/bridges-setup.sh`). **These programs are AGPL-3.0.** They run unmodified, from the images below, each in its own container; Philotes includes none of their code and reaches them only over HTTP (the Matrix client-server API and the bridges' provisioning API). Their source code is at the links below. The licence was read from the upstream projects; the exact SPDX variant shipped inside each image was not checked. Each image also contains its own base system and libraries under their own licences.

| Image (pinned by digest in `docker-compose.bridges.yml`) | Version | License | Source |
|---|---|---|---|
| `ghcr.io/element-hq/synapse` | 1.167.0 | AGPL-3.0 (Element also offers it under a commercial licence) | https://github.com/element-hq/synapse |
| `dock.mau.dev/mautrix/meta` (Messenger) | v26.11+dev | AGPL-3.0 | https://github.com/mautrix/meta |
| `dock.mau.dev/mautrix/meta` (Instagram build) | v26.11+dev | AGPL-3.0 | https://github.com/mautrix/meta |
| `dock.mau.dev/mautrix/discord` | 0.7.7+dev | AGPL-3.0 | https://github.com/mautrix/discord |
| `dock.mau.dev/mautrix/telegram` | v26.11+dev | AGPL-3.0 | https://github.com/mautrix/telegram |

They use the existing `postgres:18.7-alpine` container, with their own role and databases.

## Optional: components installed from the app (v0.9)

Nothing below ships with Philotes. Each is downloaded only when the owner installs it from Configurações → Componentes (`server/src/components/catalog.ts` pins the URL, size and SHA-256), runs as a separate program (or is a model file read by one), and is removed from the same screen.

| Component | Version | License | Source |
|---|---|---|---|
| llama.cpp `llama-server` (CPU and Vulkan builds) | b13171 | MIT | https://github.com/ggml-org/llama.cpp |
| PrismML fork of llama.cpp (CPU and Vulkan builds) | prism-b12368-cefef7c | MIT (fork of llama.cpp; the fork's licence file was not read) | https://github.com/PrismML-Eng/llama.cpp |
| whisper.cpp `whisper-server` | b5907 | MIT | https://github.com/ggml-org/whisper.cpp |
| ffmpeg (BtbN LGPL build) | n8.1.3-1018-g945159fc5b | LGPL-3.0-or-later (as built: `--enable-version3`, no GPL parts) | https://github.com/BtbN/FFmpeg-Builds |
| The iCloud bridge | v0.1.0 | **GPL-3.0-only** (a separate program, reached over HTTP on 127.0.0.1) | https://github.com/n0sd3/philotes-icloud-bridge |
| Gemma 4 E2B (ggml-org Q4_0 + mmproj Q8_0), Gemma 4 E4B (unsloth Q4_K_M + mmproj F16) | | Apache-2.0 (Hugging Face metadata) | https://huggingface.co/ggml-org/gemma-4-E2B-it-GGUF, https://huggingface.co/unsloth/gemma-4-E4B-it-GGUF |
| Ternary Bonsai 2.5 27B (PTQ1_0 + mmproj Q8_0) | | Apache-2.0 | https://huggingface.co/prism-ml/Ternary-Bonsai-2.5-27B-GGUF |
| EmbeddingGemma 2 (Q8_0) | | Apache-2.0 | https://huggingface.co/ggml-org/embeddinggemma-2-GGUF |
| Whisper large-v3-turbo (ggml q5_0) | | MIT | https://huggingface.co/ggerganov/whisper.cpp |

## Optional connectors

### WhatsApp (`connectors/whatsapp`)

An optional workspace package (see `connectors/whatsapp/README.md`). It is the only part of Philotes that installs the packages below; removing the directory removes them. **It brings GPL-3.0 and LGPL-3.0 code into the installation**, accepted by the owner for this optional connector only.

| Package | Version | License | Note |
|---|---|---|---|
| libzapitu-rf | 1.0.0-alpha.26 | MIT | the WhatsApp library; patched after install by `connectors/whatsapp/scripts/patch-lib.mjs` |
| libsignal (`@whiskeysockets/libsignal-node`) | 2.0.1 | **GPL-3.0** | dependency of libzapitu-rf, installed from `https://codeload.github.com/renatoiub/libsignal-node/tar.gz/4d08331a833727c338c1a90041d17b870210dfae` (root `package.json` `overrides`) |
| codec-parser | 2.5.0 | **LGPL-3.0-or-later** | used by the audio decoders that libzapitu-rf pulls in through `audio-decode` |
| jimp | 1.6.1 | MIT | image thumbnails and profile pictures (optional peer of libzapitu-rf) |
| sax | 1.6.1 | BlueOak-1.0.0 | through jimp |
| pako | 1.0.11 | MIT AND Zlib | through jimp |
| drizzle-orm | 0.45.4 | Apache-2.0 | the same copy as the server |

Everything else in the connector's dependency tree is MIT, BSD, Apache-2.0 or ISC.

The runtime image also installs `ffmpeg` (Debian package, run as a separate program; LGPL-2.1-or-later/GPL-2.0-or-later as built by Debian), which the connector uses for voice notes and video dimensions when it is present.
