# Test the "untested" AI parts: graphics-card builds, bigger models, whisper

Status: not started — help wanted. **This is a test-and-report job; code changes are one-line edits to the catalog and its texts.**

## Goal

A volunteer who has the hardware (a Windows or Linux PC with a Vulkan graphics card, a Mac, a machine with 16 GB or more) installs one of the parts the catalog marks as untested, runs the built-in tests, reports what happened, and the owner can then remove the "untested" mark from that part, or keep it and write down why.

## Where the code stands today

- **What "untested" means.** Each catalog entry has a boolean `untested` (`shared/src/components.ts:131-132`: "Not tried by the project on real hardware; the screen says so"; the entry type, line 181). It is written by hand in `server/src/components/catalog.ts` and copied to the answer of `GET /components` (`server/src/components/manager.ts`, in `list()`). The web draws a small chip "untested" / "não testado" next to the part's name (`web/src/features/components/ComponentsSection.tsx:65`; text `components.untested` in `web/src/i18n/locales/{en,pt-BR}/components.json`, line 6). It changes nothing else: an untested part installs and runs like any other. No test reads the flag.
- **Which parts carry it today** (`catalog.ts`, the `untested` line of each entry):
  | Entry | Line of `untested` | What it is |
  |---|---|---|
  | `llama-vulkan` | 52 | llama.cpp b13171, Vulkan build, `win32-x64` and `linux-x64` only (lines 47-59) |
  | `llama-prism` | 65 | the PrismML fork `prism-b12368-cefef7c`, processor builds for the four systems (lines 60-73); needed by Bonsai |
  | `llama-prism-vulkan` | 79 | the same fork, Vulkan, `win32-x64` and `linux-x64` (lines 74-86) |
  | `whisper` | 92 | whisper.cpp b5907, `win32-x64` and `linux-x64` only; macOS is `no_macos_build` (lines 87-99) |
  | `gemma-4-e4b` | 121 | the "Padrão" model, Q4_K_M, with an F16 projector; `ramBytes: null` (lines 116-130) |
  | `bonsai-27b` | 136 | text and image, needs `llama-prism`, `args: ["--min-p", "0"]`, `ramBytes: null` (lines 131-153) |
  | `whisper-large-v3-turbo` | 159 | audio, needs `whisper`, `ramBytes: null` (lines 154-165) |
  Entries not flagged: `llama`, `gemma-4-e2b`, `embeddinggemma-2`, `ffmpeg`, `whatsapp-connector`, `icloud-bridge`.
- **What "tested" covers, and what it does not.** ARCHITECTURE v0.9, "The catalog" and "Decisions made while building v0.9 (server core)": the lead ran `llama` b13171 with `gemma-4-e2b` (3.66 GB resident while serving) and `embeddinggemma-2` (370 to 440 MB) on Linux, on the processor. "What is not promised" lists as untested: "Windows, macOS, Vulkan, the PrismML fork, Bonsai, Gemma E4B, whisper.cpp, and audio longer than the lead's few seconds." The flag is **per entry, not per system**: `llama` has `untested: false` and builds for Windows and macOS that nobody has run (`ffmpeg`, `icloud-bridge` and `whatsapp-connector` are unflagged too, although the same section says nothing was run on Windows or macOS).
- **The test button.** Settings → IA, one row per function (text, image, audio, embed) with a "Testar" / "Test" button (`web/src/features/ai/AiSection.tsx:177`, in `Capabilities`). It calls `POST /ai/test` with `{ capability }` (`web/src/features/ai/api.ts`, `useAiTest`; route `server/src/modules/ai/routes.ts`), which runs `testCapability` (`server/src/modules/ai/service.ts:66`). The built-in requests (`server/src/ai/samples.ts`, `PROMPTS`):
  - text: the question "Qual é a capital do Ceará? Responda em uma frase." (English: "What is the capital of Ceará? Answer in one sentence.");
  - image: a built-in 64x32 picture, red left half and blue right half, and the question about its colours;
  - audio: **one second of a 440 Hz tone**, as a WAV (`sampleWav`). The test counts an empty text as success. So a passing audio test proves that the engine started and answered, **not** that it understands speech. A volunteer must also press "Transcrever" on a real voice note;
  - embed: two near-equal sentences; the screen shows the vector length and the similarity.
  The answer shows `ms`, "the whole request, the start of a stopped local process included" (`shared/src/ai.ts:147-148`): press the test twice and compare the second time with the first.
- **Choosing a graphics-card build.** The select "Model engine" (Processor / Graphics card (Vulkan)) appears only when `llama-vulkan` or `llama-prism-vulkan` is installed (`AiSection.tsx:264`, `:283-284`). Saving the settings stops every model process (ARCHITECTURE v0.9, "Lifetime"); the next use starts the chosen build (`runtimeOf`, `server/src/ai/index.ts:83-88`).
- **What the app does not do.** There is no check that a GPU exists or is used: ARCHITECTURE v0.9, "What is not promised": "No GPU detection. Bonsai's 8 GB need is text only." The start line passes no GPU-offload flag; the only extra flags are `-c 4096 -np 1 --reasoning off` and the catalog's `args` (`server/src/ai/index.ts:141`). The engine's own output is kept only as the last 20 lines of stderr, and shown only when the process **failed** (`ComponentsSection.tsx:104-113`; ARCHITECTURE v0.9, "The supervisor"). So the app cannot show a volunteer which device the engine chose: use the system's own tools to watch the graphics card, and say which. Not verified here that the engine uses the card without an extra flag.
- **macOS.** The catalog's builds for it are llama.cpp b13171 `macos-arm64.tar.gz` and `macos-x64.tar.gz` (`catalog.ts:42-43`), the same for the PrismML fork (lines 69-70). There is no Vulkan build for macOS and no `whisper` (line 98). **Whether the arm64 build uses Metal, and whether it needs a flag to do so, is not verified.** Whether macOS runs the unpacked, unsigned `llama-server` at all is untried (ARCHITECTURE v0.9, "What is not promised": "Gatekeeper's verdict on unsigned binaries is untried"). On macOS the tier "Igual à instalação do autor" skips whisper (`shared/src/ai.ts:32-34`), so audio there is served by a Gemma model or an external server.
- **How an entry loses the flag.** There is no mechanism besides editing the file. Nothing automatic enforces evidence.

## Proposed approach

1. **A volunteer runs this** (one part at a time, and says which system):
   1. Settings → Componentes: install the part (and what it needs). Note the state, the size shown, the time, and any failure reason.
   2. Settings → IA: mode "Local"; pick the part for the function it serves (the select for each function), or choose a tier. For a Vulkan build, also choose "Graphics card (Vulkan)" in "Model engine".
   3. Press the test for each function the part serves. Press it twice. Write down the text answer and the two `ms` values.
   4. Audio and images need a real check: send or receive a voice note and an image, press "Transcrever" / "Descrever", and judge the text (language, length). Use your own data or a sample, never someone else's private file.
   5. While it runs, note the memory the engine process uses and, for a graphics-card build, whether the card is busy (say which tool you looked at).
   6. If a row shows a failed process, copy its error lines (remove your user name and folder names).
2. **What to report** (in an issue; `CONTRIBUTING.md:9`): the part's id; Philotes version; operating system and version, processor, graphics card and driver, RAM; the build chosen; the state and failure reason from step 1; for each function, the two `ms` values and whether the answer was sensible; memory seen; the engine's error lines when it failed.
3. **Turning a report into a change**, one part per pull request. Edit these together:
   - `server/src/components/catalog.ts`: set `untested: false` on the entry; if memory was measured, set `ai.ramBytes` (a number in bytes, like `gemma-4-e2b`, line 114; `ramBytes` is `null` for the untested models today);
   - the tier descriptions in `web/src/i18n/locales/{pt-BR,en}/ai.json` (lines 22 and 26: "Padrão" says "Ainda não testado", "Igual à instalação do autor" says "Ainda não testado aqui") when the part they name is no longer untested;
   - the description of the part in `web/src/i18n/locales/{pt-BR,en}/components.json` if it says "Not tested yet" / "Ainda não foi testado" (today: `llama-vulkan`, `llama-prism-vulkan` and `gemma-4-e4b`, lines 20, 28 and 40 in both locales) or gives a memory figure (`gemma-4-e2b`);
   - ARCHITECTURE v0.9: the row of the part in "The catalog" and the list in "What is not promised" ("Untested on real hardware");
   - the pull request quotes the report.
4. **Make the flag say which system was tested** (optional, needs a decision below). A part tested on Windows only should not look tested on Linux. That means changing `untested` from a boolean to a list of systems (`PlatformKey`s) in `shared/src/components.ts` and the catalog, and the chip text. Until then, keep the flag on while any system listed for the part is unverified, and say in the description which one was.
5. **If a part does not work**, the fix is in the catalog or in the start line, not in the flag: wrong executable path in the archive (`path`, checked by listing the archive), a missing flag in `specOf` (`server/src/ai/index.ts:133-144`) or in the entry's `args`, a missing library on Linux (ARCHITECTURE v0.9 notes `libgomp1` and the Docker image). Write the fix with the report.

## Decisions the owner must make

- How many reports, from which systems, are enough to drop a flag. The plan does not pick a number.
- Whether to make the flag per system (step 4), or to keep one boolean.
- Whether the Bonsai description's "needs a graphics card with 8 GB" stays (nothing checks it) and whether a GPU check is wanted.
- Whether macOS gets a hint on screen that the Mac builds are unverified (the chip says "untested" for `llama-prism`, `gemma-4-e4b` and the Vulkan builds only; `llama` has no chip on any system).

## Out of scope

- Speed targets or benchmarks as requirements; reports are evidence, not a score.
- Changing which model is the default of a tier, or adding models (that is the catalog's normal change, `component-updates.md`).
- Building llama.cpp or whisper.cpp ourselves; the catalog pins other projects' releases.
- A whisper build for macOS (`audio-and-video-tools-on-macos.md` covers what exists there).

## How to verify

- The change itself is data: `tools/check.sh test-server` (the catalog test, `server/src/components/catalog.test.ts`, checks https, sizes, SHA-256 shape, archive types and the model/runtime links, not the flag), `tools/check.sh test-web`, `tools/check.sh typecheck`, `tools/check.sh lint`.
- If step 4 is done: the web test for the chip (`ComponentsSection.test.tsx`) and a catalog test that every `untested` entry names only systems that have artifacts.
- The proof is the report: a real machine, the real part, the answers.

## Risks

- A flag removed on one report may mislead users on other systems (the reason for step 4).
- The audio test does not hear speech (a tone); do not read a pass as "transcription works".
- Big downloads: Bonsai is 5,993,834,848 bytes plus a 629,246,976-byte projector (`catalog.ts` entry `bonsai-27b`). Tell volunteers the sizes before they start. Free space is checked before an install (ARCHITECTURE v0.9, "Install, step by step").
- Reports may carry paths and user names (the engine's stderr).

## Size

Each test run: small to medium (hours of download). Each flag change: small. The per-system flag: small to medium, touches `shared/`.
