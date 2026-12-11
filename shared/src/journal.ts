// API contract of the "journal" feature: zod schemas and inferred types.
import { z } from "zod";
import { calendarDateSchema, idSchema, listParamsSchema } from "./common.js";

export const journalKinds = ["note", "call", "meeting", "message", "other"] as const;
export const journalKindSchema = z.enum(journalKinds);
export type JournalKind = z.infer<typeof journalKindSchema>;

const journalEntryFields = z.object({
  happenedOn: calendarDateSchema,
  kind: journalKindSchema,
  title: z.string().trim().max(200).nullish(),
  body: z.string().trim().max(20000).nullish(),
  /** People linked to the entry; on update, when present, they replace the current links. */
  personIds: z.array(idSchema).max(50),
});

export const hasJournalContent = (entry: { title?: string | null; body?: string | null }): boolean =>
  !!entry.title || !!entry.body;

export const createJournalEntryInputSchema = journalEntryFields
  .extend({ kind: journalKindSchema.default("note"), personIds: journalEntryFields.shape.personIds.default([]) })
  .refine(hasJournalContent, { message: "An entry needs a title or a body", path: ["title"] });
export type CreateJournalEntryInput = z.infer<typeof createJournalEntryInputSchema>;

// Partial: the "title or body" rule is checked by the server on the merged result.
export const updateJournalEntryInputSchema = journalEntryFields.partial();
export type UpdateJournalEntryInput = z.infer<typeof updateJournalEntryInputSchema>;

export const journalListParamsSchema = listParamsSchema.extend({
  personId: idSchema.optional(),
  kind: journalKindSchema.optional(),
  from: calendarDateSchema.optional(),
  to: calendarDateSchema.optional(),
  /** Case- and accent-insensitive match on title and body. */
  q: z.string().trim().min(1).max(200).optional(),
});
export type JournalListParams = z.infer<typeof journalListParamsSchema>;

export const journalEntryPersonSchema = z.object({ id: idSchema, displayName: z.string() });
export type JournalEntryPerson = z.infer<typeof journalEntryPersonSchema>;

export const journalEntrySchema = z.object({
  id: idSchema,
  happenedOn: calendarDateSchema,
  kind: journalKindSchema,
  title: z.string().nullable(),
  body: z.string().nullable(),
  /** Linked people that are not in the trash. */
  people: z.array(journalEntryPersonSchema),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type JournalEntry = z.infer<typeof journalEntrySchema>;
