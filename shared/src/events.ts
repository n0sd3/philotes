// Events of GET /api/v1/events (Server-Sent Events). They carry ids only; the web refetches.
import { z } from "zod";
import { idSchema } from "./common.js";
import { componentIdSchema } from "./components.js";

export const eventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("message"), conversationId: idSchema, id: z.string() }),
  z.object({ type: z.literal("conversation"), id: idSchema }),
  z.object({ type: z.literal("connection"), id: idSchema }),
  /** Something of this mail account changed: its inbox (new mail, flags), its status, or the account itself. */
  z.object({ type: z.literal("mail"), accountId: idSchema }),
  /** A component's state, progress (at most once a second per component) or process changed: refetch GET /components and /ai/settings (v0.9). */
  z.object({ type: z.literal("component"), id: componentIdSchema }),
]);
export type AppEvent = z.infer<typeof eventSchema>;
