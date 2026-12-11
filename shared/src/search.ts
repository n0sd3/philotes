// API contract of the "search" feature: zod schemas and inferred types.
import { z } from "zod";
import { calendarDateSchema, idSchema } from "./common.js";
import { journalKindSchema } from "./journal.js";

/** Shortest query that is searched; shorter ones answer empty lists without touching the database. */
export const SEARCH_MIN_LENGTH = 2;

export const searchParamsSchema = z.object({
  q: z.string().trim().max(200).default(""),
  /** Maximum results in each category. */
  limit: z.coerce.number().int().min(1).max(20).default(5),
});
export type SearchParams = z.infer<typeof searchParamsSchema>;

export const searchPersonSchema = z.object({ id: idSchema, displayName: z.string() });
export type SearchPerson = z.infer<typeof searchPersonSchema>;

export const searchGroupSchema = z.object({ id: idSchema, name: z.string(), color: z.string().nullable() });
export type SearchGroup = z.infer<typeof searchGroupSchema>;

export const searchJournalEntrySchema = z.object({
  id: idSchema,
  happenedOn: calendarDateSchema,
  kind: journalKindSchema,
  title: z.string().nullable(),
  /** Start of the body (at most 200 characters), null when the entry has none. */
  snippet: z.string().nullable(),
});
export type SearchJournalEntry = z.infer<typeof searchJournalEntrySchema>;

export const searchResultsSchema = z.object({
  people: z.array(searchPersonSchema),
  groups: z.array(searchGroupSchema),
  journal: z.array(searchJournalEntrySchema),
});
export type SearchResults = z.infer<typeof searchResultsSchema>;
