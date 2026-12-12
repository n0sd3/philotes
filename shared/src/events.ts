// Events of GET /api/v1/events (Server-Sent Events). They carry ids only; the web refetches.
import { z } from "zod";
import { idSchema } from "./common.js";

export const eventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("message"), conversationId: idSchema, id: z.string() }),
  z.object({ type: z.literal("conversation"), id: idSchema }),
  z.object({ type: z.literal("connection"), id: idSchema }),
]);
export type AppEvent = z.infer<typeof eventSchema>;
