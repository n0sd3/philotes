// Local AI (v0.9): its settings, the settings screen's test, and transcribing or describing a stored message.
import { aiSettingsInputSchema, aiTestInputSchema, messageIdSchema } from "@philotes/shared";
import type { FastifyInstance } from "fastify";
import { notFound } from "../../lib/errors.js";
import { readId } from "../../lib/ids.js";
import * as service from "./service.js";

function messageId(params: unknown): string {
  const parsed = messageIdSchema.safeParse((params as Record<string, unknown>).messageId);
  if (!parsed.success) throw notFound("Message");
  return parsed.data;
}

export default async function aiRoutes(app: FastifyInstance): Promise<void> {
  app.get("/ai/settings", async () => service.getAiSettings(app));
  app.put("/ai/settings", async (request) => service.putAiSettings(app, aiSettingsInputSchema.parse(request.body)));
  app.post("/ai/test", async (request) => service.testCapability(app, aiTestInputSchema.parse(request.body).capability));
  for (const use of ["transcribe", "describe"] as const) {
    app.post(`/ai/${use}/:conversationId/:messageId`, async (request) =>
      service.runOnMessage(app, use, readId(request.params, "conversationId", "Conversation"), messageId(request.params)),
    );
  }
}
