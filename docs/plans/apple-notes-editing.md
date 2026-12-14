# Editing Apple Notes from Philotes

Status: not started — help wanted

## Goal

The owner edits the text of an existing Apple Note in Philotes, with basic formatting, and sees attachments as more than a count. Today a note can be read and created as plain text but not edited. Everything goes through the optional iCloud bridge.

## Where the code stands today

- **Read:** folders, list (with search), and one note as sanitised HTML built by Philotes from the bridge's plain text plus formatting runs: `server/src/modules/apple/notes.ts` (`listFolders` line 56, `listNotes` 60, `getNote` 71), `server/src/bridge/noteHtml.ts` (never passes bridge markup; output goes through `server/src/mail/sanitize.ts`), routes in `server/src/modules/apple/routes.ts:101-107`. `docs/ARCHITECTURE.md`, v0.6 "Notes" documents the run model and the style table.
- **Write today:** create (plain text only; `POST /notes {id, folder?, body}`), move to another folder, move to Recently Deleted, restore. Idempotent create by a client-made id; a locked note, a shared note or one in the trash is read-only (`APPLE_NOTE_READ_ONLY`); an unconfirmed write is `APPLE_UNCONFIRMED` (ARCHITECTURE v0.6 "Notes", "Writing"). Input schema `appleNoteCreateInputSchema` (`shared/src/apple.ts:373-381`). There is no route that changes the text of an existing note.
- **Explicit gaps** (ARCHITECTURE "Gaps of v0.6"; README "O que esta versão não faz"): editing a note's text or formatting ("needs a rich editor and paragraph-level conflicts"), attachments (names, contents, adding), creating, renaming or deleting folders, pinning, locked notes, Apple's highlight colours.
- **Attachments today:** each attachment character (U+FFFC) becomes the text "📎" and counts in `attachmentCount`; "The bridge gives only ids, never names or contents" (ARCHITECTURE v0.6 "Notes", point 5).
- **Web:** `web/src/features/apple/NotesPage.tsx`, `NoteReader.tsx` (read-only frame), `NewNoteDialog.tsx` (plain text create). Design rules for these pages: `docs/DESIGN.md`, "Apple services (Reminders, Notes, Files, Photos)".
- **Bridge limits in use:** one note write at a time, reread before writing, deadline 60 s (`server/src/bridge/client.ts`, `noteWriteMs`), text capped at 300 000 UTF-16 units (`noteTextMaxUnits`).
- **The bridge is a separate GPL-3.0 program.** Philotes only talks to it over HTTP and includes none of its code. Since v0.9 it is also an installable component, `icloud-bridge`, release `v0.1.0`, one binary per platform (`server/src/components/catalog.ts:202-215`; the repository's address is in the `BRIDGE` constant at `catalog.ts:12`). Philotes downloads it from Configurações → Componentes, starts it on `127.0.0.1` and writes the link itself (`server/src/components/hooks.ts:142-216`; ARCHITECTURE v0.9, "The iCloud bridge as a component"; README, section "Lembretes, Notas, Arquivos e Fotos da Apple", `README.md:114`). A link the owner typed by hand is never replaced. A bridge change that adds note editing therefore reaches Philotes as a new release and a catalog bump (see `component-updates.md`), not as code in this repository.
- This plan cannot see the bridge's HTTP API from here. What the bridge offers for editing text, formatting and attachments is **not verified**; the bridge README must be read first.

## Proposed approach

1. **Read the bridge's README** (and its API list) and answer in the pull request, with links: does it have a route to replace or patch a note's body? Does it accept formatting runs (the same shape Philotes reads: `[{length, style, indent, checked, start, quote, bold, italic, underline, strike, link, attachment}]`)? How does it detect that a note changed on another device (an etag or modified time)? Can it list attachment names, types and bytes, and add one? If any answer is no, the matching step below waits for a bridge change (in the bridge's own repository, not here).
2. **Smallest edit: plain-text replacement.** A route `PUT /apple/notes/:id` with `{ text, expectedModifiedAt }` in `server/src/modules/apple/notes.ts`, using the bridge route found in step 1. Same safeguards as the other writes: reread first, refuse locked, shared, trashed notes, conflict (409) when `modifiedAt` differs from what the form was opened with, uncertain-write handling like `APPLE_UNCONFIRMED`. Input schema in `shared/src/apple.ts`. Notes that contain attachments or formatting that the text-only editor would destroy must open read-only in the editor, with a message (do not silently drop runs).
3. **Editor in the web.** A plain-text editor in `NoteReader` ("Edit" button), reusing the page's layout; the dirty-state and "discard changes" patterns used elsewhere in the app. Strings in `web/src/i18n/locales/{pt-BR,en}/apple.json`. Appearance: propose with screenshots and wait for approval.
4. **Basic formatting (later).** Only after step 2 is stable: headings, bold, italic, lists and checklists mapped to the run model that `noteHtml.ts` already reads. The editor must produce runs, and `noteHtml.ts` is the single reader, so a round-trip test (runs -> HTML -> runs) is mandatory. Any editor library must be permissively licensed; the web already ships MUI, which has no rich-text editor (open question: which library, if any).
5. **Attachments (last).** Show name and type from the bridge (if it exposes them); download through the same streaming approach as iCloud Drive files (ARCHITECTURE v0.7 "Streams"). Adding an attachment is a separate step and depends entirely on the bridge.
6. Update `docs/ARCHITECTURE.md` (v0.6 "Notes" and "Gaps") and README in the same change.

## Decisions the owner must make

- Is plain-text editing enough as a first delivery, given that it must refuse notes with rich content?
- Is a rich editor wanted at all, and is adding a dependency for it acceptable (permissive licence only)?
- Behaviour on a conflict: refuse (proposed) or offer "keep both".
- Appearance of the editor.

## Out of scope

- Creating, renaming or deleting folders, pinning, locked notes, shared notes.
- Permanent deletion (Philotes never has a route for it).
- Reminders, Drive and Photos.
- Changes inside the bridge itself.

## How to verify

- Server tests with a stub bridge (see `server/src/modules/apple/data.test.ts` and `server/src/bridge/bridge.test.ts`): replace succeeds; stale `expectedModifiedAt` gives 409 and no write; locked, shared, trashed notes refuse before any write; an unconfirmed write is reported as such; a note with attachments is not editable as text; the editor input cannot inject markup (output still passes through the sanitiser).
- `tools/check.sh test-server`, `tools/check.sh test-server-embedded`, `tools/check.sh test-web`, `tools/check.sh typecheck`, `tools/check.sh lint`.
- Manual, with a real bridge and an Apple account (nothing in the repository has been run against a real account yet, README "Estado"): edit a plain note, check it on an iPhone or Mac; edit it on the Mac first, then save in Philotes and confirm the conflict message.

## Risks

- Overwriting a note edited on another device loses text; the conflict check is the main protection and depends on what the bridge exposes.
- Apple Notes' storage is not a public format; a bridge update can change behaviour.
- Plain-text editing of a formatted note flattens it; hence the read-only rule.
- The Apple password and note text must never be logged (ARCHITECTURE v0.6 "Logs").

## Size

Plain-text edit: medium (depends on the bridge answer). Rich formatting: large. Attachments: large and bridge-dependent.
