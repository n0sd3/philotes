// The send flow: upload, idempotency key, origin headers, build, SMTP, sent copy and origin flag.
// mail_sends holds one row per (account, clientId): the same key twice never sends twice, and a send that may have
// gone out (uncertain) is never retried.
import { createHash } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import type { MultipartFile, Multipart } from "@fastify/multipart";
import { MAIL_SEND_LIMITS, type MailSendResult, mailSendInputSchema } from "@philotes/shared";
import type { z } from "zod";
import { and, eq } from "drizzle-orm";
import type { FastifyRequest } from "fastify";
import type { Db } from "../../db/client.js";
import { account as ownerAccount, mailSends } from "../../db/schema.js";
import { AppError, validationError } from "../../lib/errors.js";
import { publish } from "../../lib/events.js";
import { buildRawMessage, forwardSubject, type OutgoingAttachment, referencesFor, replySubject } from "../../mail/compose.js";
import { mailNotFound } from "../../mail/errors.js";
import { assertCommandOk, assertUidValidity, decodeFolderId, roleFolders } from "../../mail/folders.js";
import { MAIL_LIMITS, sentCopyRule } from "../../mail/providers.js";
import type { MailRuntime } from "../../mail/runtime.js";
import type { MailClient } from "../../mail/sessions.js";
import { sendRawMessage } from "../../mail/smtp.js";
import type { MailProvider } from "@philotes/shared";

type SendInput = z.output<typeof mailSendInputSchema>;
type SentCopy = MailSendResult["sentCopy"];
type StoredResult = Omit<MailSendResult, "duplicate">;

export const MULTIPART_LIMITS = {
  files: MAIL_SEND_LIMITS.files,
  fields: 1,
  fieldSize: MAIL_LIMITS.payloadBytes,
  parts: MAIL_SEND_LIMITS.files + 1,
  fileSize: MAIL_SEND_LIMITS.attachmentBytes,
};

const tooLarge = () => new AppError(413, "PAYLOAD_TOO_LARGE", "The attachments are too large", { max: MAIL_SEND_LIMITS.attachmentBytes });

/** The `payload` field first, then the files; all of it in memory, within the caps. */
export async function readSendUpload(request: FastifyRequest): Promise<{ input: SendInput; files: OutgoingAttachment[] }> {
  let input: SendInput | null = null;
  const files: OutgoingAttachment[] = [];
  let total = 0;
  for await (const part of request.parts() as AsyncIterableIterator<Multipart>) {
    if (part.type === "field") {
      if (part.fieldname !== "payload" || input || files.length) throw validationError("payload", "The payload field must come first, once");
      let json: unknown;
      try {
        json = JSON.parse(String(part.value));
      } catch {
        throw validationError("payload", "The payload is not valid JSON");
      }
      input = mailSendInputSchema.parse(json);
      continue;
    }
    const file = part as MultipartFile;
    if (!input) throw validationError("payload", "The payload field must come first, once");
    if (file.fieldname !== "attachments") throw validationError(file.fieldname, "Unexpected file field");
    const content = await file.toBuffer();
    total += content.length;
    if (file.file.truncated || total > MAIL_SEND_LIMITS.attachmentBytes) throw tooLarge();
    files.push({ filename: file.filename || "file", contentType: file.mimetype, content });
  }
  if (!input) throw validationError("payload", "The payload field is required");
  return { input, files };
}

const sha256 = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");

/** Same content, same fingerprint: fixed key order, and each file by name, type, size and hash. */
export function sendFingerprint(input: SendInput, files: OutgoingAttachment[]): string {
  const recipients = (list: SendInput["to"]) => list.map((r) => [r.name, r.address.toLowerCase()]);
  return sha256(
    JSON.stringify([
      input.mode,
      recipients(input.to),
      recipients(input.cc),
      recipients(input.bcc),
      input.subject,
      input.text,
      input.source ? [input.source.folderId, input.source.uidValidity, input.source.uid] : null,
      files.map((f) => [f.filename, f.contentType, f.content.length, sha256(f.content)]),
    ]),
  );
}

const conflict = () => new AppError(409, "MAIL_SEND_CONFLICT", "This send key was used for another message");
const inProgress = () => new AppError(409, "MAIL_SEND_IN_PROGRESS", "This message is being sent");
const uncertainLater = () => new AppError(409, "MAIL_SEND_UNCERTAIN", "The message may have been sent; it will not be sent again");

/** Takes the key, or answers from the row that already holds it. */
async function claimKey(db: Db, accountId: string, clientId: string, fingerprint: string): Promise<StoredResult | null> {
  const inserted = await db
    .insert(mailSends)
    .values({ accountId, clientId, fingerprint, state: "pending" })
    .onConflictDoNothing()
    .returning({ state: mailSends.state });
  if (inserted.length) return null;
  const [row] = await db.select().from(mailSends).where(and(eq(mailSends.accountId, accountId), eq(mailSends.clientId, clientId)));
  // Deleted between the two statements (a failed send released it): take it again.
  if (!row) return claimKey(db, accountId, clientId, fingerprint);
  if (row.fingerprint !== fingerprint) throw conflict();
  if (row.state === "pending") throw inProgress();
  if (row.state === "uncertain" || !row.result) throw uncertainLater();
  return row.result;
}

type Origin = { path: string; uidValidity: string; uid: number; subject: string; messageId: string | null; references: string[]; inReplyTo: string | null };

const idsOf = (value: string | undefined) => (value ?? "").match(/<[^<>\s]+>/g)?.map((id) => id.slice(1, -1)) ?? [];

function headerValue(headers: Buffer | undefined, name: string): string | undefined {
  // Unfold, then take the field (the header block holds only the requested fields).
  const text = (headers ?? Buffer.alloc(0)).toString("utf8").replace(/\r?\n[ \t]+/g, " ");
  return new RegExp(`^${name}:\\s*(.*)$`, "im").exec(text)?.[1];
}

/** The origin's identity and threading headers, read from the server, never from the client. */
async function readOrigin(client: MailClient, source: NonNullable<SendInput["source"]>): Promise<Origin> {
  const path = decodeFolderId(source.folderId);
  let box;
  try {
    box = await client.mailboxOpen(path, { readOnly: true });
  } catch (error) {
    if ((error as { mailboxMissing?: boolean }).mailboxMissing) throw mailNotFound("folder");
    throw error;
  }
  assertUidValidity(box, source.uidValidity);
  const found = await client.fetchOne(String(source.uid), { uid: true, envelope: true, headers: ["references", "in-reply-to"] }, { uid: true });
  if (!found) throw mailNotFound("message");
  return {
    path,
    uidValidity: source.uidValidity,
    uid: source.uid,
    subject: found.envelope?.subject ?? "",
    messageId: found.envelope?.messageId ?? null,
    references: idsOf(headerValue(found.headers, "references")),
    inReplyTo: idsOf(headerValue(found.headers, "in-reply-to"))[0] ?? null,
  };
}

/** Sent copy for providers whose SMTP does not keep one: look first, append only when certainly missing. */
export async function copyToSent(client: MailClient, messageId: string, raw: Buffer): Promise<SentCopy> {
  const sent = (await roleFolders(client)).find((f) => f.role === "sent");
  if (!sent) return "skipped";
  for (let attempt = 0; attempt < MAIL_LIMITS.sentProbeTries; attempt += 1) {
    if (attempt > 0) await sleep(MAIL_LIMITS.sentProbeDelayMs);
    await client.mailboxOpen(sent.path, { readOnly: true });
    const hits = await client.search({ header: { "message-id": messageId } }, { uid: true });
    // Unknown is not missing: appending could duplicate the copy.
    if (!Array.isArray(hits)) return "failed";
    if (hits.length) return "provider";
  }
  return (await client.append(sent.path, raw, ["\\Seen"], new Date())) ? "appended" : "failed";
}

export async function flagOrigin(client: MailClient, origin: Origin, flag: string): Promise<void> {
  const box = await client.mailboxOpen(origin.path);
  if (String(box.uidValidity) !== origin.uidValidity) return;
  assertCommandOk(await client.messageFlagsAdd(String(origin.uid), [flag], { uid: true }));
}

async function ownerName(db: Db): Promise<string> {
  const [owner] = await db.select({ displayName: ownerAccount.displayName }).from(ownerAccount).limit(1);
  return owner?.displayName ?? "";
}

export async function sendMail(mail: MailRuntime, accountId: string, input: SendInput, files: OutgoingAttachment[]): Promise<{ result: MailSendResult; created: boolean }> {
  const { row, endpoints, password } = await mail.openAccount(accountId);
  const provider = row.provider as MailProvider;
  const stored = await claimKey(mail.db, accountId, input.clientId, sendFingerprint(input, files));
  if (stored) return { result: { ...stored, duplicate: true }, created: false };

  const releaseKey = () => mail.db.delete(mailSends).where(and(eq(mailSends.accountId, accountId), eq(mailSends.clientId, input.clientId)));
  let origin: Origin | null = null;
  let built: Awaited<ReturnType<typeof buildRawMessage>>;
  let delivery: { accepted: string[]; rejected: string[] };
  try {
    if (input.source) origin = await mail.sessions.run(accountId, (client) => readOrigin(client, input.source!));
    const threading = origin && input.mode !== "forward" ? referencesFor(origin) : null;
    const subject = input.subject || (origin ? (input.mode === "forward" ? forwardSubject(origin.subject) : replySubject(origin.subject)) : "");
    built = await buildRawMessage({
      from: { name: await ownerName(mail.db), address: row.address },
      to: input.to,
      cc: input.cc,
      bcc: input.bcc,
      subject,
      text: input.text,
      ...(threading?.inReplyTo ? { inReplyTo: threading.inReplyTo } : {}),
      ...(threading ? { references: threading.references } : {}),
      attachments: files,
    });
    delivery = await sendRawMessage(mail.connectors, { provider, endpoint: endpoints.smtp, user: row.address, password }, built.envelope, built.raw);
  } catch (error) {
    if (error instanceof AppError && error.code === "MAIL_SEND_UNCERTAIN") {
      await mail.db
        .update(mailSends)
        .set({ state: "uncertain" })
        .where(and(eq(mailSends.accountId, accountId), eq(mailSends.clientId, input.clientId)));
      mail.log.warn({ accountId }, "mail: send uncertain");
    } else {
      await releaseKey();
    }
    throw error;
  }

  // Best effort: nothing here undoes or fails the send.
  let sentCopy: SentCopy = "provider";
  await mail.sessions
    .run(
      accountId,
      async (client) => {
        if (sentCopyRule(provider) === "probe") {
          sentCopy = await copyToSent(client, built.messageId, built.raw).catch((error: Error & { code?: string }) => {
            mail.log.warn({ accountId, code: error.code }, "mail: sent copy failed");
            return "failed" as const;
          });
        }
        if (origin && input.mode !== "new") {
          await flagOrigin(client, origin, input.mode === "forward" ? "$Forwarded" : "\\Answered").catch((error: Error & { code?: string }) =>
            mail.log.warn({ accountId, code: error.code }, "mail: flagging the origin failed"),
          );
        }
      },
      { lane: "transfer" },
    )
    .catch((error: Error & { code?: string }) => {
      if (sentCopyRule(provider) === "probe") sentCopy = "failed";
      mail.log.warn({ accountId, code: error.code }, "mail: work after the send failed");
    });

  const result: StoredResult = { messageId: built.messageId, rejected: delivery.rejected, sentCopy };
  await mail.db
    .update(mailSends)
    .set({ state: "sent", result })
    .where(and(eq(mailSends.accountId, accountId), eq(mailSends.clientId, input.clientId)));
  publish({ type: "mail", accountId });
  return { result: { ...result, duplicate: false }, created: true };
}

/** At boot: a send that was running when the process stopped may have gone out. */
export async function markInterruptedMailSends(db: Db): Promise<void> {
  await db.update(mailSends).set({ state: "uncertain" }).where(eq(mailSends.state, "pending"));
}
