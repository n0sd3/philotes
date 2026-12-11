// API contract of the "trash" feature: zod schemas and inferred types.
import { z } from "zod";
import { calendarDateSchema, idSchema } from "./common.js";

/** Days an item stays in the trash before the scheduled purge removes it. */
export const TRASH_RETENTION_DAYS = 30;

export const trashKindSchema = z.enum(["person", "journal"]);
export type TrashKind = z.infer<typeof trashKindSchema>;

export const trashItemSchema = z.object({
  kind: trashKindSchema,
  id: idSchema,
  /** Display name of the person; title (or the start of the text) of the journal entry; null for an entry with neither. */
  title: z.string().nullable(),
  /** Journal entries only: the day the entry is about. */
  happenedOn: calendarDateSchema.nullable(),
  /** People only: merged into another person, so it cannot be restored. */
  merged: z.boolean(),
  deletedAt: z.iso.datetime(),
  /** When the scheduled purge will delete it for good. */
  purgeAt: z.iso.datetime(),
});
export type TrashItem = z.infer<typeof trashItemSchema>;
