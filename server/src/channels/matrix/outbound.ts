// What goes out to a room: text, media, reactions, edits, deletes, typing and read receipts, plus the text rules of
// each network (Philotes marks to HTML for the bridges that format only from HTML; Instagram's wire text).
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, parse } from "node:path";
import { mimeEssence } from "../../lib/media.js";
import { ChannelRejectedError, type OutgoingMedia } from "../types.js";
import { MatrixHttpError } from "./http.js";
import { upload } from "./media.js";
import type { Network } from "./networks.js";
import type { MatrixConnection } from "./sync.js";

// ---- Text rules ----

const escapeHtml = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** A mark that opens and closes against text, with no letter or digit outside: "5*2*3" and "a * b" are not marks. */
const delimited = (mark: string) => {
  // In unicode mode only syntax characters may be escaped: "*" is one, "_" and "~" are not.
  const m = mark === "*" ? "\\*" : mark;
  return new RegExp(`(^|[^\\p{L}\\p{N}${m}])${m}(?=[^\\s${m}])([^\\n]*?[^\\s${m}])${m}(?![\\p{L}\\p{N}${m}])`, "gu");
};
const BOLD = delimited("*");
const ITALIC = delimited("_");
const STRIKE = delimited("~");
// Links stay as they are: "*", "_" and "~" are common inside URLs.
const LINK = /(?:https?:\/\/|www\.)\S+/gi;

function inline(text: string): string {
  const kept: string[] = [];
  const keep = (html: string) => `\uE000${kept.push(html) - 1}\uE000`;
  const out = escapeHtml(text.replace(/`([^`\n]+)`/g, (_m, code: string) => keep(`<code>${escapeHtml(code)}</code>`)).replace(LINK, (url) => keep(escapeHtml(url))))
    .replace(BOLD, "$1<strong>$2</strong>")
    .replace(ITALIC, "$1<em>$2</em>")
    .replace(STRIKE, "$1<del>$2</del>");
  return out.replace(/\uE000(\d+)\uE000/g, (_m, i: string) => kept[Number(i)]!);
}

const QUOTE = /^> ?(.*)$/;

/** Philotes marks (*bold*, _italic_, ~strike~, `code`, ``` blocks, "> " quotes) as Matrix HTML. */
export function marksToHtml(text: string): string {
  return text
    .split(/```\n?([\s\S]*?)```/)
    .map((part, index) => {
      if (index % 2 === 1) return `<pre><code>${escapeHtml(part)}</code></pre>`;
      const lines = part.split("\n");
      let html = "";
      for (let i = 0; i < lines.length; ) {
        if (QUOTE.test(lines[i]!)) {
          // Consecutive "> " lines are one quote, as in WhatsApp.
          const quoted: string[] = [];
          while (i < lines.length && QUOTE.test(lines[i]!)) quoted.push(inline(QUOTE.exec(lines[i++]!)![1]!));
          html += `<blockquote>${quoted.join("<br>")}</blockquote>`;
        } else {
          html += inline(lines[i]!);
          const next = lines[i + 1];
          if (next !== undefined && !QUOTE.test(next)) html += "<br>";
          i++;
        }
      }
      return html;
    })
    .join("");
}

/**
 * Instagram's server handles ``` , "> " and ~strike~ itself and, with several of them in one text, eats letters and
 * digits of the content. The bridge passes the text unchanged, so these marks are not sent. *bold* and _italic_ are safe.
 */
export const instagramWireText = (text: string): string =>
  text
    .replace(/```/g, "")
    .replace(/^>[ \t]?/gm, "| ")
    .replace(/~(?=\S)([^~\n]+?)(?<=\S)~/g, "$1");

/** The `m.text` content of a text on this network. */
export function textContent(network: Network, text: string): Record<string, string> {
  const content: Record<string, string> = { msgtype: "m.text", body: network.wireTextSafe ? instagramWireText(text) : text };
  if (network.htmlOut) {
    const html = marksToHtml(text);
    if (html !== escapeHtml(text).replace(/\n/g, "<br>")) Object.assign(content, { format: "org.matrix.custom.html", formatted_body: html });
  }
  return content;
}

export function editContent(network: Network, targetId: string, text: string): Record<string, unknown> {
  const replacement = textContent(network, text);
  return {
    msgtype: "m.text",
    body: `* ${replacement.body}`,
    "m.new_content": replacement,
    "m.relates_to": { rel_type: "m.replace", event_id: targetId },
  };
}

export function msgtypeOf(mime: string): string {
  const type = mimeEssence(mime).split("/")[0];
  return type === "image" ? "m.image" : type === "video" ? "m.video" : type === "audio" ? "m.audio" : "m.file";
}

export const mediaCapOf = (network: Network, mime: string) => (mimeEssence(mime).startsWith("image/") ? network.mediaCap.image : network.mediaCap.other);

/** Instagram takes only AAC audio: anything else is converted before sending. */
export const needsM4a = (network: Network, mime: string) =>
  network.audioToM4a && mimeEssence(mime).startsWith("audio/") && !/^audio\/(mp4|aac|x-m4a|mpeg|wav)$/.test(mimeEssence(mime));

/** Converts an audio file to m4a (AAC) with ffmpeg; the caller removes `dir`. */
export async function convertToM4a(path: string, timeoutMs = 120_000): Promise<{ path: string; dir: string }> {
  const dir = await mkdtemp(join(tmpdir(), "philotes-m4a-"));
  const out = join(dir, "audio.m4a");
  try {
    await new Promise<void>((resolve, reject) => {
      const child = spawn("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-i", path, "-vn", "-c:a", "aac", "-b:a", "128k", "-f", "ipod", out], {
        stdio: "ignore",
        timeout: timeoutMs,
      });
      child.on("error", reject);
      child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exited with ${code}`))));
    });
    return { path: out, dir };
  } catch (error) {
    await rm(dir, { recursive: true, force: true });
    throw error;
  }
}

// ---- Sends ----

/** A 4xx answer means the homeserver did not take the event: certainly not sent. Anything else stays uncertain. */
async function rejectedOn4xx<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    if (error instanceof MatrixHttpError && error.status !== null && error.status >= 400 && error.status < 500 && error.status !== 429) {
      throw new ChannelRejectedError(error.message, error.errcode ?? undefined);
    }
    throw error;
  }
}

const replyTo = (quotedId?: string | null) => (quotedId ? { "m.relates_to": { "m.in_reply_to": { event_id: quotedId } } } : {});

async function sendEvent(conn: MatrixConnection, roomId: string, type: string, txnId: string, content: Record<string, unknown>): Promise<string> {
  const sent = await conn.api<{ event_id?: string }>({
    method: "PUT",
    path: "/_matrix/client/v3/rooms/{room}/send/{type}/{txn}",
    params: { room: roomId, type, txn: txnId },
    body: content,
  });
  if (!sent.event_id) throw new MatrixHttpError("PUT", "/_matrix/client/v3/rooms/{room}/send/{type}/{txn}", 200, "NO_EVENT_ID");
  return sent.event_id;
}

/** Read receipts go out only when the owner acts: before a reply, for the last incoming event of the room. Best effort. */
export async function receiptBeforeReply(conn: MatrixConnection, roomId: string): Promise<void> {
  const eventId = conn.lastIncoming.get(roomId);
  if (!eventId) return;
  try {
    await sendReceipt(conn, roomId, eventId);
    if (conn.lastIncoming.get(roomId) === eventId) conn.lastIncoming.delete(roomId);
  } catch (error) {
    conn.log.warn({ err: { message: (error as Error).message } }, "matrix read receipt not sent");
  }
}

export const sendReceipt = (conn: MatrixConnection, roomId: string, eventId: string) =>
  conn.api({ method: "POST", path: "/_matrix/client/v3/rooms/{room}/receipt/m.read/{event}", params: { room: roomId, event: eventId }, body: {} });

/** The transaction id is the clientId: the echo carries it back and Synapse deduplicates a repeated one. */
export async function sendText(conn: MatrixConnection, roomId: string, text: string, opts: { quotedId?: string; clientId: string }): Promise<string> {
  await receiptBeforeReply(conn, roomId);
  return rejectedOn4xx(() => sendEvent(conn, roomId, "m.room.message", opts.clientId, { ...textContent(conn.network, text), ...replyTo(opts.quotedId) }));
}

export async function sendMedia(
  conn: MatrixConnection,
  roomId: string,
  media: OutgoingMedia,
  opts: { caption?: string; quotedId?: string; clientId: string },
): Promise<string> {
  let { path, mime, name } = media;
  let tempDir: string | null = null;
  if (needsM4a(conn.network, mime)) {
    try {
      const converted = await convertToM4a(path);
      path = converted.path;
      tempDir = converted.dir;
      mime = "audio/mp4";
      name = `${parse(name).name || "audio"}.m4a`;
    } catch (error) {
      // The original still goes; the bridge says if Instagram refuses it.
      conn.log.warn({ err: { message: (error as Error).message } }, "audio conversion to m4a failed");
    }
  }
  try {
    const bytes = await readFile(path);
    if (bytes.length > mediaCapOf(conn.network, mime)) throw new ChannelRejectedError("media_too_large", "media_too_large");
    await receiptBeforeReply(conn, roomId);
    const contentUri = await rejectedOn4xx(() => upload(conn.session(), bytes, mime, name));
    const eventId = await rejectedOn4xx(() =>
      sendEvent(conn, roomId, "m.room.message", opts.clientId, {
        msgtype: msgtypeOf(mime),
        body: name,
        url: contentUri,
        info: { mimetype: mime, size: bytes.length },
        ...replyTo(opts.quotedId),
      }),
    );
    // None of the networks keeps an attachment caption: it follows as its own message, whose echo is dropped.
    if (opts.caption) {
      await sendEvent(conn, roomId, "m.room.message", `caption~${opts.clientId}`, textContent(conn.network, opts.caption)).catch((error: Error) =>
        conn.log.warn({ err: { message: error.message } }, "matrix caption not sent"),
      );
    }
    return eventId;
  } finally {
    if (tempDir) await rm(tempDir, { recursive: true, force: true });
  }
}

/** Changing or removing a reaction first redacts our previous annotation on the target, found through /relations. */
export async function sendReaction(conn: MatrixConnection, roomId: string, targetId: string, emoji: string): Promise<void> {
  // Every page: ours may be past the first hundred annotations of a busy message.
  const seen = new Set<string>();
  for (let from: string | undefined; ; ) {
    const relations = await conn.api<{ chunk?: Array<{ event_id?: string; sender?: string }>; next_batch?: string }>({
      path: "/_matrix/client/v1/rooms/{room}/relations/{event}/m.annotation",
      params: { room: roomId, event: targetId },
      query: { limit: "100", from },
    });
    for (const annotation of relations.chunk ?? []) {
      if (annotation.sender === conn.userId && annotation.event_id) await redact(conn, roomId, annotation.event_id);
    }
    if (!relations.next_batch || seen.has(relations.next_batch)) break;
    seen.add(relations.next_batch);
    from = relations.next_batch;
  }
  if (!emoji) return;
  await sendEvent(conn, roomId, "m.reaction", `react~${randomUUID()}`, { "m.relates_to": { rel_type: "m.annotation", event_id: targetId, key: emoji } });
}

export const editMessage = (conn: MatrixConnection, roomId: string, targetId: string, text: string) =>
  sendEvent(conn, roomId, "m.room.message", `edit~${randomUUID()}`, editContent(conn.network, targetId, text));

export const redact = (conn: MatrixConnection, roomId: string, eventId: string) =>
  conn.api({ method: "PUT", path: "/_matrix/client/v3/rooms/{room}/redact/{event}/{txn}", params: { room: roomId, event: eventId, txn: `del~${randomUUID()}` }, body: {} });

/** Best effort: typing expires by itself. */
export async function sendTyping(conn: MatrixConnection, roomId: string, typing: boolean): Promise<void> {
  try {
    await conn.api({
      method: "PUT",
      path: "/_matrix/client/v3/rooms/{room}/typing/{user}",
      params: { room: roomId, user: conn.userId },
      body: typing ? { typing: true, timeout: 20_000 } : { typing: false },
    });
  } catch (error) {
    conn.log.debug({ err: { message: (error as Error).message } }, "matrix typing not sent");
  }
}
