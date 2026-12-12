// One IMAP message as the screens see it (list rows and attachment parts), built from the shape imapflow really
// returns: `flags` is a Set, envelope addresses are {name, address}, `bodyStructure` is a tree with `part`,
// `disposition`, `id` (Content-ID) and `dispositionParameters.filename`.
import type { MailAddress, MailListItem } from "@philotes/shared";
import type { FetchMessageObject, FetchQueryObject, MessageStructureObject } from "imapflow";
import { Transform } from "node:stream";
import { isInlineType, mimeEssence, sanitizeFileName } from "../lib/media.js";
import { mailTooLarge } from "./errors.js";

export type AttachmentPart = { part: string; filename: string; contentType: string; size: number; inline: boolean; contentId: string | null };

/** What a list row needs; never the body. */
export const LIST_QUERY: FetchQueryObject = { uid: true, flags: true, envelope: true, size: true, internalDate: true, bodyStructure: true };

export const normalizeMessageId = (id?: string | null): string | null => id?.replace(/^\s*<|>\s*$/g, "").trim().toLowerCase() || null;

const extensionOf = (type: string) => type.split("/")[1]?.split(";")[0]?.split("+")[0] || "bin";

function attachmentOf(node: MessageStructureObject): AttachmentPart | null {
  const type = (node.type || "application/octet-stream").toLowerCase();
  const disposition = node.disposition?.toLowerCase();
  const contentId = normalizeMessageId(node.id);
  let inline: boolean;
  if (disposition === "attachment") inline = false;
  else if (type === "text/plain" || type === "text/html" || type.startsWith("multipart/")) return null;
  else inline = Boolean(contentId && type.startsWith("image/"));
  const part = node.part!;
  return {
    part,
    filename: node.dispositionParameters?.filename || node.parameters?.name || `attachment-${part}.${extensionOf(type)}`,
    contentType: type,
    size: node.size ?? 0,
    inline,
    contentId,
  };
}

// A forwarded message (message/rfc822) is itself an attachment: never descended into.
function walk(node: MessageStructureObject, found: AttachmentPart[]): void {
  const type = (node.type || "").toLowerCase();
  if (node.childNodes?.length && ((type !== "message/rfc822" && !node.disposition) || type.startsWith("multipart/"))) {
    for (const child of node.childNodes) walk(child, found);
    return;
  }
  if (!node.part) return;
  const attachment = attachmentOf(node);
  if (attachment) found.push(attachment);
}

/** The parts the owner sees as attachments, inline images marked. */
export function collectAttachmentParts(structure: MessageStructureObject | undefined): AttachmentPart[] {
  const found: AttachmentPart[] = [];
  if (structure) walk(structure, found);
  return found;
}

export const hasAttachments = (structure: MessageStructureObject | undefined) => collectAttachmentParts(structure).some((p) => !p.inline);

export type BodyParts = {
  text: { part: string; size: number; charset: string | null } | null;
  html: { part: string; size: number; charset: string | null } | null;
  inline: Array<{ part: string; contentId: string; contentType: string; size: number }>;
};

/** For a message too big to download whole: the first text and HTML parts that are not attachments, and the inline images. */
export function pickBodyParts(structure: MessageStructureObject | undefined): BodyParts {
  const picked: BodyParts = { text: null, html: null, inline: [] };
  const visit = (node: MessageStructureObject) => {
    const type = (node.type || "").toLowerCase();
    if (type === "message/rfc822" || node.disposition?.toLowerCase() === "attachment") return;
    if (node.childNodes?.length) {
      for (const child of node.childNodes) visit(child);
      return;
    }
    if (!node.part) return;
    const size = node.size ?? 0;
    const charset = node.parameters?.charset ?? null;
    if (type === "text/plain" && !picked.text) picked.text = { part: node.part, size, charset };
    else if (type === "text/html" && !picked.html) picked.html = { part: node.part, size, charset };
    else if (type.startsWith("image/") && normalizeMessageId(node.id)) picked.inline.push({ part: node.part, contentId: normalizeMessageId(node.id)!, contentType: type, size });
  };
  if (structure) visit(structure);
  return picked;
}

/** Paging by sequence from the end: the first page is the newest; `nextBefore` cuts the next one. */
export function pageRange(exists: number, before: number | undefined, limit: number): { from: number; to: number; nextBefore: number | null } | null {
  const to = before === undefined ? exists : Math.min(before - 1, exists);
  if (exists < 1 || to < 1) return null;
  const from = Math.max(1, to - limit + 1);
  return { from, to, nextBefore: from > 1 ? from : null };
}

type RawAddress = { name?: string; address?: string };
export const toAddress = (raw?: RawAddress): MailAddress | null =>
  raw?.address ? { name: (raw.name ?? "").trim(), address: raw.address.trim().toLowerCase() } : null;
export const toAddresses = (list?: RawAddress[]): MailAddress[] => (list ?? []).flatMap((a) => toAddress(a) ?? []);

export const isoOrNull = (value?: Date | string | null): string | null => {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
};

export function toListItem(fetched: FetchMessageObject): MailListItem {
  const flags = fetched.flags ?? new Set<string>();
  const envelope = fetched.envelope ?? {};
  return {
    uid: fetched.uid,
    seen: flags.has("\\Seen"),
    flagged: flags.has("\\Flagged"),
    answered: flags.has("\\Answered"),
    forwarded: flags.has("$Forwarded"),
    draft: flags.has("\\Draft"),
    subject: envelope.subject ?? "",
    from: toAddress(envelope.from?.[0]),
    to: toAddresses(envelope.to),
    cc: toAddresses(envelope.cc),
    date: isoOrNull(envelope.date),
    size: fetched.size ?? 0,
    hasAttachments: hasAttachments(fetched.bodyStructure),
  };
}

/** Rows of a uid or sequence set, newest (highest sequence) first. */
export async function fetchRows(
  client: { fetch: (range: string, query: FetchQueryObject, options?: { uid?: boolean }) => AsyncIterable<FetchMessageObject> },
  range: string,
  options: { uid?: boolean } = {},
): Promise<FetchMessageObject[]> {
  const rows: FetchMessageObject[] = [];
  for await (const fetched of client.fetch(range, LIST_QUERY, options)) rows.push(fetched);
  return rows.sort((a, b) => b.seq - a.seq);
}

/** The part of the message the request names; an arbitrary part number is never downloaded. */
export const findAttachmentPart = (structure: MessageStructureObject | undefined, part: string) => collectAttachmentParts(structure).find((p) => p.part === part) ?? null;

const rfc5987 = (value: string) => encodeURIComponent(value).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/**
 * Headers of an attachment download. Image, audio, video and PDF keep their type; anything else (html, svg, xml,
 * scripts) is a neutral download. Always a download, with an ASCII name for old clients and the UTF-8 name.
 */
export function attachmentHeaders(filename: string, contentType: string): { "content-type": string; "content-disposition": string } {
  const name = sanitizeFileName(filename);
  const ascii = name.replace(/[^\x20-\x7e]|["\\%]/g, "_");
  return {
    "content-type": isInlineType(contentType) ? mimeEssence(contentType) : "application/octet-stream",
    "content-disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${rfc5987(name)}`,
  };
}

/** Passes bytes until the cap and fails past it: the announced size is not trusted. */
export class ByteCap extends Transform {
  private size = 0;
  constructor(private readonly max: number) {
    super();
  }
  override _transform(chunk: Buffer, _encoding: BufferEncoding, done: (error?: Error | null, data?: Buffer) => void) {
    this.size += chunk.length;
    if (this.size > this.max) done(mailTooLarge(this.max));
    else done(null, chunk);
  }
}
