// Routes of the owner's mailboxes (v0.4 contract in docs/ARCHITECTURE.md). Every path is behind the session and
// every write needs the request header, as for the rest of /api/v1.
import multipart from "@fastify/multipart";
import {
  mailAccountCreateInputSchema,
  mailAccountPasswordInputSchema,
  mailDeleteInputSchema,
  mailFlagsInputSchema,
  mailMessageListParamsSchema,
  mailMoveInputSchema,
  mailPartSchema,
  mailUidSchema,
  mailUidValiditySchema,
  personMailParamsSchema,
} from "@philotes/shared";
import type { FastifyInstance, FastifyReply } from "fastify";
import { pipeline } from "node:stream/promises";
import { AppError, notFound } from "../../lib/errors.js";
import { readId } from "../../lib/ids.js";
import { mailNotFound, mailTooLarge } from "../../mail/errors.js";
import { assertUidValidity, decodeFolderId } from "../../mail/folders.js";
import { ByteCap, attachmentHeaders, findAttachmentPart } from "../../mail/messageView.js";
import { MAIL_LIMITS } from "../../mail/providers.js";
import { MULTIPART_LIMITS, readSendUpload, sendMail } from "./send.js";
import * as service from "./service.js";

const accountId = (params: unknown) => readId(params, "id", "Mail account");

function folderId(params: unknown): string {
  const value = (params as Record<string, string>).folderId ?? "";
  decodeFolderId(value);
  return value;
}

function messageRef(params: unknown): { uidValidity: string; uid: number } {
  const p = params as Record<string, string>;
  const uidValidity = mailUidValiditySchema.safeParse(p.uidValidity);
  const uid = /^\d{1,10}$/.test(p.uid ?? "") ? mailUidSchema.safeParse(p.uid) : null;
  if (!uidValidity.success || !uid?.success) throw notFound("Message");
  return { uidValidity: uidValidity.data, uid: uid.data };
}

function partOf(params: unknown): string {
  const parsed = mailPartSchema.safeParse((params as Record<string, string>).part);
  if (!parsed.success) throw notFound("Attachment");
  return parsed.data;
}

const tooManySends = () => new AppError(429, "RATE_LIMITED", "Two messages are already being sent");

export default async function mailRoutes(app: FastifyInstance): Promise<void> {
  await app.register(multipart, { limits: MULTIPART_LIMITS });
  const mail = app.mail;
  const base = "/mail/accounts/:id/folders/:folderId";

  app.get("/mail/accounts", async () => service.listAccounts(mail));

  app.post("/mail/accounts", async (request, reply) => reply.status(201).send(await service.addAccount(mail, mailAccountCreateInputSchema.parse(request.body))));

  app.patch("/mail/accounts/:id", async (request) => service.updatePassword(mail, accountId(request.params), mailAccountPasswordInputSchema.parse(request.body)));

  app.post("/mail/accounts/:id/test", async (request) => service.testAccount(mail, accountId(request.params)));

  app.delete("/mail/accounts/:id", async (request, reply) => {
    await service.removeAccount(mail, accountId(request.params));
    return reply.status(204).send();
  });

  app.get("/mail/accounts/:id/folders", async (request) => service.folderList(mail, accountId(request.params)));

  app.get(`${base}/messages`, async (request) =>
    service.listMessages(mail, accountId(request.params), folderId(request.params), mailMessageListParamsSchema.parse(request.query)),
  );

  app.get(`${base}/messages/:uidValidity/:uid`, async (request) => {
    const { uidValidity, uid } = messageRef(request.params);
    return service.getMessage(mail, accountId(request.params), folderId(request.params), uidValidity, uid);
  });

  app.get(`${base}/messages/:uidValidity/:uid/attachments/:part`, async (request, reply) => {
    const id = accountId(request.params);
    const path = decodeFolderId(folderId(request.params));
    const { uidValidity, uid } = messageRef(request.params);
    const part = partOf(request.params);
    try {
      // The whole stream runs inside the transfer lane's turn, so the lane's connection is never shared mid-download.
      await mail.sessions.run(
        id,
        async (client) => {
          const box = await client.mailboxOpen(path, { readOnly: true }).catch((error: { mailboxMissing?: boolean }) => {
            throw error.mailboxMissing ? mailNotFound("folder") : error;
          });
          assertUidValidity(box, uidValidity);
          const meta = await client.fetchOne(String(uid), { uid: true, bodyStructure: true }, { uid: true });
          if (!meta) throw mailNotFound("message");
          const attachment = findAttachmentPart(meta.bodyStructure, part);
          if (!attachment) throw mailNotFound("attachment");
          if (attachment.size > MAIL_LIMITS.attachmentMaxBytes) throw mailTooLarge(attachment.size);
          const downloaded = await client.download(String(uid), part, { uid: true });
          if (!downloaded.content) throw mailNotFound("attachment");
          await streamTo(reply, downloaded.content, attachmentHeaders(attachment.filename, attachment.contentType));
        },
        { lane: "transfer" },
      );
    } catch (error) {
      // After the first byte the status is gone: cutting the connection is the only way to say it failed.
      if (reply.sent || reply.raw.headersSent) {
        reply.raw.destroy();
        return reply;
      }
      throw error;
    }
    return reply;
  });

  app.post(`${base}/flags`, async (request) =>
    service.updateFlags(mail, accountId(request.params), folderId(request.params), mailFlagsInputSchema.parse(request.body)),
  );

  app.post(`${base}/move`, async (request) => service.moveMessages(mail, accountId(request.params), folderId(request.params), mailMoveInputSchema.parse(request.body)));

  app.post(`${base}/delete`, async (request) =>
    service.deleteMessages(mail, accountId(request.params), folderId(request.params), mailDeleteInputSchema.parse(request.body)),
  );

  // Multipart: the `payload` field (JSON) first, then up to 10 `attachments` files, all in memory.
  app.post("/mail/accounts/:id/send", async (request, reply) => {
    const id = accountId(request.params);
    // Taken before reading the parts: at most two uploads are ever held in memory.
    const release = mail.takeSendSlot();
    if (!release) {
      reply.header("retry-after", 5);
      throw tooManySends();
    }
    try {
      const { input, files } = await readSendUpload(request);
      const { result, created } = await sendMail(mail, id, input, files);
      return reply.status(created ? 201 : 200).send(result);
    } finally {
      release();
    }
  });

  app.get("/people/:id/email", async (request) => service.personMail(mail, readId(request.params, "id", "Person"), personMailParamsSchema.parse(request.query)));

  app.get("/mail/unread", async () => service.unread(mail));
}

/** Sends the stream through the byte cap and resolves when the response is finished or the client went away. */
async function streamTo(reply: FastifyReply, content: NodeJS.ReadableStream & { destroy(error?: Error): void }, headers: Record<string, string>): Promise<void> {
  const cap = new ByteCap(MAIL_LIMITS.attachmentMaxBytes);
  // Whichever comes first: a finished response, or a client that went away.
  const closed = new Promise<void>((resolve) => {
    reply.raw.once("finish", () => resolve());
    reply.raw.once("close", () => resolve());
  });
  const piped = pipeline(content, cap);
  piped.catch(() => undefined);
  // Nothing is sent before the first byte (or the end) is in hand: an error until then is still an HTTP error the
  // mailbox mapping can answer (502/504), not a cut connection.
  await new Promise<void>((resolve, reject) => {
    cap.once("readable", resolve);
    cap.once("error", reject);
  }).catch(async (error) => {
    await piped.catch(() => undefined);
    throw error;
  });
  reply.headers(headers);
  void reply.send(cap);
  try {
    await piped;
  } catch (error) {
    content.destroy();
    reply.raw.destroy();
    throw error;
  } finally {
    await closed;
  }
}
