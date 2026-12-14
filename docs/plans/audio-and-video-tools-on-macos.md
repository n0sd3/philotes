# Audio and video tools (ffmpeg, whisper) on macOS

Status: not started — help wanted. **Mostly research and a decision; the code part is small whichever option is chosen.**

## Goal

On a Mac (Apple Silicon or Intel, portable folder) the owner can do as much as possible with voice notes, images and videos, and when something needs a tool the app cannot install there, the app says so truthfully and says what to do. Today the catalog offers neither `ffmpeg` nor `whisper` on macOS, and one error message sends the owner to a screen where the tool cannot be installed.

## Where the code stands today

- **The catalog marks both as unavailable on macOS.** `server/src/components/catalog.ts`: entry `ffmpeg` has artifacts for `win32-x64` and `linux-x64` only and `unavailable: { "darwin-arm64": "no_lgpl_macos_build", "darwin-x64": "no_lgpl_macos_build" }` (lines 179-191); entry `whisper` has `win32-x64` and `linux-x64` and `no_macos_build` for both Mac keys (line 98). The reason texts the owner sees are `components.unavailable.no_lgpl_macos_build` ("no build with a free licence is published for macOS") and `no_macos_build` in `web/src/i18n/locales/{pt-BR,en}/components.json` (lines 93-94). The claim that no LGPL build is published for macOS is in ARCHITECTURE v0.9, "Dependencies" (the `opus-decoder` bullet) and in the doc comment of `componentUnavailableReasons` (`shared/src/components.ts:52-53`); it was not re-checked for this plan. The `whisper-large-v3-turbo` model is unavailable there too (`needs_unavailable`).
- **What works on macOS without ffmpeg** (`server/src/ai/audio.ts`; ARCHITECTURE v0.9, "Audio and images in"):
  - Audio sent to the engine as it is: WAV, MP3, FLAC (`AS_IS_AUDIO`, lines 15-24).
  - **Ogg/Opus, which is what WhatsApp voice notes are, is decoded inside the server process:** `isOggOpus` and `oggOpusToWav` in `server/src/ai/ogg.ts` read the Ogg pages and give the packets to `opus-decoder` (WebAssembly, MIT; `THIRD_PARTY_LICENSES.md`), producing a 16 kHz mono WAV (`audio.ts:38-46`). A test with a stored sample covers it (`server/src/ai/ogg.test.ts`, "a voice note becomes WAV without ffmpeg").
  - Images sent as they are: JPEG, PNG, GIF, BMP (`AS_IS_IMAGE`, line 27).
  - What the engine does with the audio then is another matter: on macOS there is no whisper, so transcription needs an audio-capable model (the Gemma models declare `audio`, `catalog.ts` entries `gemma-4-e2b` line 100 and `gemma-4-e4b` line 116) or an external server. See `gpu-builds-and-bigger-models.md` for how little of that was run on a Mac.
- **What needs ffmpeg** (found with `grep` for `spawn("ffmpeg"`, `ffprobe` and `execFile` over `server/src` and `connectors/`):
  | Call site | When | Without ffmpeg |
  |---|---|---|
  | `convert` in `server/src/ai/audio.ts:55-73` | AI "Transcrever"/"Descrever" on m4a, aac, amr, webm, Ogg Vorbis, and on images that are not JPEG, PNG, GIF or BMP (WebP, HEIC...; `ogg.test.ts` pins that a WebP needs it) | 409 `AI_NEEDS_FFMPEG` (`audio.ts:66`) |
  | `toVoiceNote`, `gifToVideo`, `toJpeg` and `probeVideo` in `connectors/whatsapp/src/media.ts` (lines 43-110; used at `session.ts:637`, `:663-669`) | the owner sends audio as a voice note, a GIF, an image that is not JPEG or PNG, or a video | the original goes as a document, the video without width, height and duration; one warning is logged (`media.ts:50-54`, `session.ts:651`) |
  | `convertToM4a` in `server/src/channels/matrix/outbound.ts:111` | sending audio to Instagram (`audioToM4a: true`, `networks.ts`) | the original is sent and the bridge decides (`outbound.ts:186-197`). The Matrix networks exist only in the Docker install, so this is not a Mac-portable case |
- **Where ffmpeg comes from.** Every call site runs plain `ffmpeg` or `ffprobe`, so the system `PATH` decides. The installed component puts its folder first on `PATH` (`server/src/components/hooks.ts`, `ffmpegHooks`, line 240), otherwise the system's is used. ARCHITECTURE v0.9, "What is not promised": "ffmpeg on macOS comes only from `PATH`. Without it, m4a and similar files cannot be transcribed there; WhatsApp voice notes can." Whether a double-clicked `Philotes.command` has the user's usual `PATH` (a tool installed by a package manager may live outside the default one): not verified.
- **The Docker image has ffmpeg** (Debian package, `docker/Dockerfile:25`; `THIRD_PARTY_LICENSES.md:148`). A Mac that runs the Docker install has all of the above.
- **A message that misleads on macOS:** `ai.errors.AI_NEEDS_FFMPEG` says "This format needs ffmpeg. Install it in Settings → Components." (`web/src/i18n/locales/en/ai.json:95`; Portuguese, same line). On a Mac that screen lists ffmpeg as "not available on this system".
- **A possible mismatch on every system that uses the component, to check as part of this plan.** The component is an LGPL build "with no GPL parts" (`THIRD_PARTY_LICENSES.md:123`). The connector's GIF conversion asks for the encoder `libx264` (`connectors/whatsapp/src/media.ts:103`), and x264 is a GPL library. Whether the pinned build has an encoder by that name was not checked: not verified. If it has not, GIF sending with the component installed falls back to a document (`media.ts:56-66`). The voice-note conversion asks for `libopus` (`media.ts:90`) and the Matrix path for the native `aac` encoder (`outbound.ts:116`); also not verified against the pinned build.
- The repository states no licence or availability of any macOS ffmpeg build other than "no LGPL build is published". No macOS download is named here, on purpose.

## Proposed approach

Do step 1 first; then the owner picks among the options in step 2.

1. **Fix what is false today, whatever is chosen.**
   - Make `AI_NEEDS_FFMPEG` truthful on macOS: the server knows the platform (`platformKey()`, `server/src/components/platform.ts:6`) and the component's availability (`GET /components`). Either send a different `details` (for example `details.install: "component" | "system"`) or let the web (`web/src/features/ai/errors.ts`) choose the text from the components list: "Install it in Settings → Components" where it is installable, "Install ffmpeg on this computer so that it is found on the PATH" where it is not. New texts go in `ai.json` of both locales, Portuguese first.
   - Show the same hint on the ffmpeg row when it is unavailable on macOS (the row today only says no build with a free licence is published).
   - Add a test for the message choice (`web/src/features/ai/MessageAiText.test.tsx` already tests the `AI_NEEDS_FFMPEG` path, line 71).
2. **Options for the rest** (not exclusive; each says what it costs):
   - **A. Detect and instruct, nothing hosted.** The app already uses a system ffmpeg if there is one. Add detection (run `ffmpeg -version` once with a short timeout and show "found on this computer" or "not found" on the ffmpeg row) and write plain instructions for installing one with the owner's package manager. Smallest. The licence of whatever the owner installs is the owner's; Philotes does not ship or fetch it. Open: the `PATH` question above.
   - **B. A static build hosted by the project.** The project builds an LGPL, no-GPL-parts ffmpeg for macOS arm64 and x64 in its own CI, publishes it as a release asset, and the catalog gets `darwin-arm64` and `darwin-x64` artifacts with a pinned URL and SHA-256 like the others. Gives the same one-click install as Windows and Linux. Costs: a build recipe, CI time, and a licence file and source offer for LGPL-3.0-or-later (`THIRD_PARTY_LICENSES.md` would list it); the encoders the call sites need (the list above) must be in the build, and some of those may not be allowed in an LGPL-only build: not verified. Notarisation of a downloaded executable on macOS is untried (`code-signing.md`).
   - **C. More decoders in the process.** Add decoders so that more of the transcription path needs no ffmpeg (AAC/m4a, AMR, WebM/Opus, Ogg Vorbis). Each would be a permissive-licence dependency with an exact version in `THIRD_PARTY_LICENSES.md`, used like `opus-decoder` in `server/src/ai/ogg.ts`. ARCHITECTURE v0.9, "Dependencies", already refuses `ogg-opus-decoder` because it depends on an LGPL package (`codec-parser`). Which permissive decoders exist for these formats, and their sizes, is not verified here. This does not help sending: voice notes, GIFs and JPEG conversion in the connector need an encoder, and no permissive in-process encoder is in the repository.
   - **D. Send the original to an external server that accepts it.** In external mode the module converts before sending, the same as in local mode (ARCHITECTURE v0.9: "The rule is the same in local and external mode"). Whether common OpenAI-compatible servers accept m4a directly is not verified; a setting "send the file as it is" would skip the conversion. Small, but it only helps external mode.
   - **E. Say "use the Docker install on a Mac"** where the whole set works. Costs nothing, and is a legitimate answer for the owner who needs all of it.
3. **Record the decision** in ARCHITECTURE (v0.9, "What is not promised": the macOS ffmpeg bullet) and in `README.md` / `packaging/text/*.txt` ("OPTIONAL PARTS").

## Decisions the owner must make

- Which option (A, B, C, D, E, or a mix). B and C add a dependency or a hosted binary: licence review is the owner's.
- Whether the project is willing to host and maintain a binary for macOS at all (a CI recipe, updates, a source offer).
- Whether not being able to send a voice note, GIF or HEIC image from a Mac (they go as documents) is acceptable, or the full set is wanted there.
- Wording of the new texts (appearance and text are the owner's decision).

## Out of scope

- whisper.cpp on macOS (a separate fact: no macOS build is published, per the catalog; `gpu-builds-and-bigger-models.md` covers what a Mac can do).
- Building ffmpeg for Windows or Linux (the pinned BtbN builds; see `component-updates.md`).
- Video transcoding features that do not exist yet.

## How to verify

- Server and web unit tests: `tools/check.sh test-server`, `tools/check.sh test-server-embedded` (the audio path has fake-tool tests, `server/src/ai/ogg.test.ts`), `tools/check.sh test-web`, `tools/check.sh typecheck`, `tools/check.sh lint`.
- Option A detection: a test that runs the detection with a fake `PATH` that has no ffmpeg and one that has a script named `ffmpeg` (as `server/src/components/hooks.test.ts` does for the `PATH` helpers).
- Option B: the catalog test (`server/src/components/catalog.test.ts`) must pass with the new artifacts; then a real install and a real conversion on an Apple Silicon and an Intel Mac. That cannot be automated here.
- Whatever is chosen: on a real Mac, send an m4a voice note to Philotes and press "Transcrever"; the answer must be either a text or the new, truthful message.

## Risks

- A hosted binary is code the project must keep patched; an out-of-date ffmpeg is a security problem.
- LGPL obligations (source offer, licence text, relinking terms) are not met by merely hosting a file.
- Option C adds attack surface: decoders run on untrusted audio inside the server process. A decoder bug is a server bug.
- A `PATH` that differs between a terminal and a double click makes option A look broken for some users.

## Size

Step 1: small. Option A: small. Option B: medium to large, mostly CI and licence work. Option C: medium per format, with an unknown number of formats. Options D and E: small.
