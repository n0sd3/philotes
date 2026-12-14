# WhatsApp connector (optional)

`@philotes/connector-whatsapp` adds the `whatsapp` channel to Philotes. It links Philotes to a WhatsApp account as a companion device (like WhatsApp Web), through the `libzapitu-rf` library. The server loads it with a dynamic import: if it is not installed, the channel simply isn't offered.

## What it does

- One session per connection, started and stopped by the server. Pairing works by QR code or by an 8-digit code, and the connector stops (and disables the connection) after 3 QR codes nobody scanned. A code pairing that never completed is discarded at the next start.
- On stop, the events already received are handled and the credentials saved before the session lets go. Logging out ends the socket even when the unlink request fails (for example while still connecting).
- **Reconnects:**
  - Close code 515 (the restart right after pairing) and any unknown close: reconnects with a backoff of 2 s doubling up to 60 s, plus jitter.
  - 401/403 (unlinked on the phone, or banned): logs out, forgets the credentials and keys, and disables the connection so the next boot doesn't start it again.
  - 440 (another session took over): stops but keeps the credentials.
  - The presence is never set to "available" when it connects, so the phone keeps its notifications.
- **Storage:** the credentials live in the connection's sealed secret, and the Signal keys in the `wa_keys` table. Credential writes are serialized and retried, and a failed read is reported as an error, never as a missing key. A start without paired credentials clears the connection's old keys first. The alternate id map (LID ↔ phone) lives in `wa_lid_map`; it describes contacts, so it is kept.
- **Inbound messages:**
  - Message types: text, image, video and GIF, round video, audio and voice notes, document, sticker, location, contact cards, reactions, edits, deletions, and polls (stored as readable text).
  - View-once media can't be received by a linked device, so it is stored as an `unsupported` message with `raw.subtype = "view_once"`. Unknown types are stored as `unsupported` too.
  - An incoming call is stored as a `system` message with `raw.subtype = "call"`. Calls are never answered or rejected.
  - Group messages are stored with their author.
  - Messages from the history synchronisation don't count as unread, and their media is not downloaded. Messages delivered late, after Philotes was offline, count as unread.
  - Media is downloaded through the server's size cap, with 60 s to get the server's answer and a 60 s idle timeout after it.
  - Receipts move the ack forward only: delivered 3, read 4, played 5.
  - Edits and deletions carry who sent them; the server applies them only to a message from the same side (and, in groups, the same author).
- **Not in this version:** status updates (`status@broadcast`), channels (`@newsletter`) and broadcast lists are ignored. The library still decrypts status updates and channels (skipping one acks it without processing the Signal state it carries); the connector then drops them. Only broadcast lists are skipped inside the library.
- **Logs:** only the library's warnings and errors, with their ids and stanzas (`key`, `node`, `attrs`, `jid`...) redacted.
- **Identity:**
  - A contact who writes from an alternate id (`…@lid`) is stored under the phone id the server reveals, when it reveals one, so people link automatically by phone. Replies go to the id the contact writes from.
  - A typed number is checked with the server, and the id the server returns is the one stored. The Brazilian ninth digit is tried both ways and never guessed.
  - Profile names come with each message. A contact's profile picture is fetched lazily, when a message arrives and the stored picture is missing or more than a week old (at most once per contact per server run).
- **Outbound:**
  - Text: link previews are always off, and Markdown `**bold**`/`~~strike~~` becomes WhatsApp's `*bold*`/`~strike~`.
  - Images, video (with dimensions and duration when `ffprobe` exists), documents and stickers. JPEG and PNG go as images; with `ffmpeg`, a GIF goes as a looping mp4 and any other image (HEIC, AVIF, WebP...) is converted to JPEG. Voice notes are converted to ogg/opus mono 16 kHz. Without `ffmpeg` (or when a conversion fails), audio and images other than JPEG/PNG go as documents, and the connector logs that once.
  - Replies with a quote, reactions, edits, delete for everyone, typing, and read receipts. Read receipts are sent only when the owner marks messages read; opening a conversation sends nothing.
  - Block and unblock.
- **No automatic behaviour:** no throttles, queues or automatic messages.

The Docker image installs `ffmpeg` from Debian. Outside Docker, install `ffmpeg` yourself to get voice notes and image conversion.

## Licenses

The connector's own code is under the Philotes license (`LICENSE`, the same file as the project root). Its dependencies keep their own licenses.

> **This connector pulls in GPL-licensed code.** The WhatsApp library (`libzapitu-rf`, MIT) depends on `libsignal`, a copy of `@whiskeysockets/libsignal-node` 2.0.1 licensed **GPL-3.0**. It is installed from the HTTPS tarball of a fixed commit (an `overrides` entry in the root `package.json`), so no SSH key or Git credentials are needed. The library also depends on audio decoders that use `codec-parser`, licensed **LGPL-3.0-or-later**. The project owner accepts these licenses for this optional connector only; nothing in `shared`, `server` or `web` depends on them. If you don't want them, remove the connector (see below).

Other licenses in the connector's dependency tree:
- All permissive: MIT, BSD, Apache-2.0, ISC.
- `jimp` (MIT, image thumbnails) pulls in `sax` (BlueOak-1.0.0) and `pako` (MIT AND Zlib), both permissive.
- No native modules: `sharp` and `link-preview-js` are not installed.

`THIRD_PARTY_LICENSES.md` at the project root lists them under "Optional connectors".

Known risk: GitHub doesn't promise that the commit tarball stays byte-identical. If GitHub regenerates it, `npm ci` fails with an integrity error. To fix it, run `tools/check.sh install` again, which records the new checksum after you check that the commit is the same.

## Library patches

The library ships compiled only. `scripts/patch-lib.mjs` runs as this package's `postinstall` and replaces text in the compiled files.
- It is idempotent.
- It fails the install when a patch no longer matches, so a library upgrade can't silently lose a fix.

The patches, one line each:

| Patch | Why |
|---|---|
| `encrypted-stream-waits-for-flush` | The upload read the encrypted temp file before it was fully written, so media went out truncated. |
| `encrypted-stream-errors-from-open` | Errors opening the temp file (full disk, no permission) were lost; now they fail the send. |
| `device-jids-without-lid` | Accounts paired before alternate ids existed crashed every send. |
| `download-without-direct-path` | A media message without a path produced a bogus URL and a misleading DNS error. |
| `download-pipeline-forwards-errors` | A dropped download hung forever instead of failing. |
| `download-raw-axios-stream` | A stalled download couldn't be aborted by the idle timeout. |
| `jimp-1x-detected` | The library didn't recognize jimp 1.x, so image thumbnails failed. |
| `jimp-1x-namespace` | Reaches jimp 1.x's export with or without a default export. |
| `transaction-rethrows-failed-commit` | A key write that failed every retry was dropped silently (lost keys, "Bad MAC" later). |
| `ack-status-offline` | Acknowledges the server's top-level `<status>` nodes. Without the ack, the server stops delivering new messages about 50 minutes later. |
| `ack-status-live` | The same acknowledgement for `<status>` nodes that arrive live. |
| `empty-message-keeps-bytes` | Stickers with sound decoded as empty messages and vanished. |
| `pre-stanza-failure-mark` | Marks a send that failed before anything left, so it is stored as failed instead of "maybe sent". |
| `presence-name-only-unavailable` | Every credentials update without a name sent a presence with no type (read as "available", which silences the owner's phone). Now only a real name is announced, always as unavailable. |

Patches the original script also had, left out because Philotes has no feature that uses them:
- Posting status updates (the two `status-*-por-pn` patches only change how our own status posts are addressed; receiving and acknowledging `<status>` stanzas is covered by the two `ack-status-*` patches above).
- Favourite stickers, and the app-state operation field they needed.
- The library's in-memory reaction list.
- Skipping archive/mute replays at re-pairing. Philotes doesn't read device archive/mute state yet; add this patch back when it does.

## Known gaps

- Deletions by a group admin of someone else's message are ignored: only the author's own deletion is applied.
- Logging out a connection that isn't running (for example after a reboot with it disabled) can't unlink the device on the phone, because there is no socket to send the request. The credentials are cleared by the server and the old keys at the next start; remove "Chrome (Windows)" under Linked devices on the phone yourself.

## In the portable folder: a component (v0.9)

The portable folder cannot ship the connector's dependencies (libsignal is GPL-3.0). It ships only the connector's own
code (`dist/`, `package.json`, `scripts/patch-lib.mjs`) and `component-manifest.json`, written at packaging time by
`packaging/connector-manifest.py` from `package-lock.json`: the production dependency closure with each tarball's
URL and sha512 integrity. The owner installs it from Configurações → Componentes, after the list of licences is
shown. The server then downloads each tarball over https, checks its integrity, unpacks it under
`<DATA_DIR>/components/whatsapp-connector/<manifest version>/node_modules/`, copies the connector's code there, runs
`scripts/patch-lib.mjs` with Philotes' own Node, and loads the connector without a restart. **No package's install
script is run**: `libzapitu-rf` (`preinstall`, a Node version check) and both copies of `protobufjs` (`postinstall`)
only check versions. The closure has no native code. Removing it from the same screen stops the WhatsApp
connections (without logging out) and deletes the folder. In the Docker image and the repository the connector is
part of the installation, as before, and the screen says so.

## Removing the connector

1. Delete `connectors/whatsapp`.
2. Remove `@philotes/connector-whatsapp` from the `typecheck`, `build` and `test` scripts in the root `package.json`, and remove the `libsignal` override.
3. Remove the connector lines and the `ffmpeg` line from `docker/Dockerfile`.
4. Run `tools/check.sh install` to refresh `package-lock.json`.

The server then no longer offers the channel.

## Not verified against a real phone

Everything above is covered by tests against a fake socket and a real PostgreSQL. Nothing has been tried with a real WhatsApp account. In particular:

- QR pairing, code pairing, and the restart after pairing.
- Real delivery and rendering on the other side: text, markup, quotes, reactions, edits and deletions as the contact's phone shows them.
- Media playback on phones (voice notes on iOS and Android, video dimensions and rotation, stickers, documents).
- Receipts, alternate-id replies (no parallel chat on the paired phone), blocking and unblocking, and group messages.
- Recovery after a long offline period, and the `<status>` acknowledgement keeping the stream alive past an hour.

On first pairing, use a phone you can watch:

1. In Philotes, create a WhatsApp connection and press start.
2. Scan the QR code with WhatsApp → Linked devices, or ask for a pairing code and type it on the phone. The phone should list the device as "Chrome (Windows)".
3. Wait until the status says connected. Send yourself a message from another number and check that it appears in Philotes.
4. Reply from Philotes: plain text, `**bold**`, a quote, a reaction, an edit, a deletion. Check each one on the other phone.
5. Send an image, a video and a voice note recorded in the browser. Play them on an iPhone and on an Android if you can.
6. Stop and start the connection; it should reconnect without a new QR code. Then leave it running for more than an hour and check that new messages still arrive.
7. Logging out from the phone (Linked devices → log out) should set the connection to disconnected. Starting it again should show a new QR code.
