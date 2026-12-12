import multipart, { type Multipart } from "@fastify/multipart";
import {
  conversationListParamsSchema,
  conversationPersonInputSchema,
  conversationSearchParamsSchema,
  conversationStartInputSchema,
  conversationUpdateInputSchema,
  messageEditInputSchema,
  messageIdSchema,
  messageListParamsSchema,
  messageMediaFieldsSchema,
  messageReactionInputSchema,
  messageSendInputSchema,
  messageStarInputSchema,
} from "@philotes/shared";
import type { FastifyInstance } from "fastify";
import { AppError, notFound } from "../../lib/errors.js";
import { readId } from "../../lib/ids.js";
import { mediaKindOf, mediaPath, storeMedia } from "../../lib/media.js";
import { mediaFiles } from "../../db/schema.js";
import { eq } from "drizzle-orm";
import * as queries from "./queries.js";
import * as service from "./service.js";

const conversationId = (params: unknown) => readId(params, "id", "Conversation");

function messageId(params: unknown): string {
  const parsed = messageIdSchema.safeParse((params as Record<string, unknown>).messageId);
  if (!parsed.success) throw notFound("Message");
  return parsed.data;
}

const fieldValue = (field: Multipart | Multipart[] | undefined) => (field && !Array.isArray(field) && field.type === "field" ? field.value : undefined);

export default async function conversationsRoutes(app: FastifyInstance): Promise<void> {
  // One file per request; the byte cap itself is enforced while streaming (lib/media.ts), one byte past the limit.
  await app.register(multipart, { limits: { files: 1, fields: 10, fieldSize: 70_000, parts: 11, fileSize: app.media.maxBytes + 1 } });

  app.get("/conversations", async (request) => queries.listConversations(app.db, conversationListParamsSchema.parse(request.query)));

  app.get("/conversations/unread", async () => queries.listUnread(app.db));

  app.get("/conversations/search", async (request) => queries.searchMessages(app.db, conversationSearchParamsSchema.parse(request.query)));

  app.post("/conversations/start", async (request) => service.startConversation(app.db, app.channels, conversationStartInputSchema.parse(request.body)));

  app.get("/conversations/:id", async (request) => queries.getConversation(app.db, conversationId(request.params)));

  app.patch("/conversations/:id", async (request) =>
    service.updateConversation(app.db, app.channels, conversationId(request.params), conversationUpdateInputSchema.parse(request.body)),
  );

  app.post("/conversations/:id/read", async (request) => service.markConversationRead(app.db, conversationId(request.params)));

  app.put("/conversations/:id/person", async (request) =>
    service.linkPerson(app.db, conversationId(request.params), conversationPersonInputSchema.parse(request.body).personId),
  );

  app.delete("/conversations/:id/person", async (request) => service.linkPerson(app.db, conversationId(request.params), null));

  app.get("/conversations/:id/messages", async (request) => {
    const id = conversationId(request.params);
    const params = messageListParamsSchema.parse(request.query);
    await queries.getConversation(app.db, id);
    return queries.listMessages(app.db, id, params);
  });

  app.post("/conversations/:id/messages", async (request, reply) => {
    const ctx = await service.loadContext(app.db, conversationId(request.params));
    const input = messageSendInputSchema.parse(request.body);
    const { message, created } = await service.sendMessage(app.db, app.channels, ctx, input);
    return reply.status(created ? 201 : 200).send(message);
  });

  // Multipart: the text fields (clientId, caption, quotedId) must come before the single file part.
  app.post("/conversations/:id/messages/media", async (request, reply) => {
    const ctx = await service.loadContext(app.db, conversationId(request.params));
    const file = await request.file();
    if (!file) throw new AppError(400, "VALIDATION_ERROR", "A file is required", { issues: [{ path: "file", code: "custom", message: "A file is required" }] });
    const fields = messageMediaFieldsSchema.parse({
      clientId: fieldValue(file.fields.clientId),
      caption: fieldValue(file.fields.caption) || undefined,
      quotedId: fieldValue(file.fields.quotedId) || undefined,
    });
    service.driverOf(app.channels, ctx, "sendMedia");
    if (ctx.blocked) throw new AppError(409, "CONVERSATION_BLOCKED", "Unblock the conversation to send messages");
    const repeated = await service.findByClientId(app.db, ctx.conversationId, fields.clientId);
    if (repeated) {
      file.file.resume();
      return reply.status(200).send(repeated);
    }
    const stored = await storeMedia(app.db, app.media, ctx.conversationId, file.file, { mime: file.mimetype, name: file.filename });
    const [row] = await app.db.select().from(mediaFiles).where(eq(mediaFiles.id, stored.mediaId));
    // shortcut: two concurrent uploads with the same clientId keep one unused file on disk; fine for one owner.
    const { message, created } = await service.sendMessage(app.db, app.channels, ctx, {
      clientId: fields.clientId,
      body: fields.caption ?? null,
      quotedId: fields.quotedId,
      media: { mediaId: row!.id, path: mediaPath(app.media, row!.path), mime: row!.mime, name: row!.name ?? "file", size: row!.size, kind: mediaKindOf(row!.mime) },
    });
    return reply.status(created ? 201 : 200).send(message);
  });

  app.patch("/conversations/:id/messages/:messageId", async (request) => {
    const ctx = await service.loadContext(app.db, conversationId(request.params));
    return service.editMessage(app.db, app.channels, ctx, messageId(request.params), messageEditInputSchema.parse(request.body).body);
  });

  app.delete("/conversations/:id/messages/:messageId", async (request, reply) => {
    const ctx = await service.loadContext(app.db, conversationId(request.params));
    await service.deleteMessage(app.db, app.channels, ctx, messageId(request.params));
    return reply.status(204).send();
  });

  app.put("/conversations/:id/messages/:messageId/reaction", async (request) => {
    const ctx = await service.loadContext(app.db, conversationId(request.params));
    return service.reactToMessage(app.db, app.channels, ctx, messageId(request.params), messageReactionInputSchema.parse(request.body).emoji);
  });

  app.put("/conversations/:id/messages/:messageId/star", async (request) =>
    service.starMessage(app.db, conversationId(request.params), messageId(request.params), messageStarInputSchema.parse(request.body).starred),
  );
}
