// API contract of the "people" feature: zod schemas and inferred types.
// Every export starts with Person/People/person/people (shared/src/index.ts re-exports all features).
import { z } from "zod";
import { calendarDateSchema, idSchema, listParamsSchema } from "./common.js";

/** Limits that code outside the schemas (the merge) must respect too. */
export const PERSON_LIMITS = { notes: 20000, items: 100 } as const;

/** Optional free text; the server stores "" as null. */
const personText = (max: number) => z.string().trim().max(max).nullish();

export const personContactPointKinds = ["phone", "email", "address", "url", "social"] as const;
export const personContactPointKindSchema = z.enum(personContactPointKinds);
export type PersonContactPointKind = z.infer<typeof personContactPointKindSchema>;

export const personContactPointInputSchema = z.object({
  kind: personContactPointKindSchema,
  label: personText(100),
  value: z.string().trim().min(1).max(1000),
  /** Address parts, coordinates... kept as given. */
  details: z.record(z.string(), z.unknown()).nullish(),
  isPrimary: z.boolean().optional(),
  /** Defaults to the index in the array. */
  position: z.number().int().min(0).optional(),
});
export type PersonContactPointInput = z.infer<typeof personContactPointInputSchema>;

export const personFieldInputSchema = z.object({
  label: z.string().trim().min(1).max(100),
  value: z.string().trim().min(1).max(2000),
  position: z.number().int().min(0).optional(),
});
export type PersonFieldInput = z.infer<typeof personFieldInputSchema>;

const personContactPointsSchema = z
  .array(personContactPointInputSchema)
  .max(PERSON_LIMITS.items)
  .superRefine((points, ctx) => {
    const seen = new Set<string>();
    points.forEach((point, index) => {
      if (!point.isPrimary) return;
      if (seen.has(point.kind)) {
        ctx.addIssue({ code: "custom", message: "Only one primary contact point per kind", path: [index, "isPrimary"] });
      }
      seen.add(point.kind);
    });
  });

const personFields = {
  firstName: personText(100),
  lastName: personText(100),
  nickname: personText(100),
  /** When empty: "first last", otherwise the nickname. 201 = the longest derived name (100 + space + 100), which a backup must be able to carry. */
  displayName: personText(201),
  pronouns: personText(50),
  howWeMet: personText(5000),
  notes: personText(PERSON_LIMITS.notes),
  favorite: z.boolean().optional(),
  keepInTouchDays: z.number().int().positive().max(3650).nullish(),
  /** On PATCH, each array that is present replaces the stored set. */
  contactPoints: personContactPointsSchema.optional(),
  fields: z.array(personFieldInputSchema).max(PERSON_LIMITS.items).optional(),
  groupIds: z.array(idSchema).max(PERSON_LIMITS.items).optional(),
};

/** The display name derived from the names: "first last", otherwise the nickname ("" when there is none). */
export function personDisplayNameFrom(names: { firstName?: string | null; lastName?: string | null; nickname?: string | null }): string {
  return [names.firstName, names.lastName].filter(Boolean).join(" ") || names.nickname || "";
}

/** True when the person has some name to display. */
export function personHasName(p: { firstName?: string | null; lastName?: string | null; nickname?: string | null; displayName?: string | null }): boolean {
  return !!(p.displayName || p.firstName || p.lastName || p.nickname);
}

export const personCreateInputSchema = z.object(personFields).refine(personHasName, {
  message: "A person needs a name",
  path: ["displayName"],
});
export type PersonCreateInput = z.infer<typeof personCreateInputSchema>;

/** PATCH: absent keys are kept; the no-name rule is checked against the stored person. */
export const personUpdateInputSchema = z.object(personFields);
export type PersonUpdateInput = z.infer<typeof personUpdateInputSchema>;

/** POST /people/:id/contacted. Without a date: now. */
export const personContactedInputSchema = z.object({ date: calendarDateSchema.optional() });
export type PersonContactedInput = z.infer<typeof personContactedInputSchema>;

/**
 * Sort orders of GET /people:
 * name = display name A→Z; recent = most recently added first; lastContact = most recent contact first, never contacted last.
 */
export const peopleSorts = ["name", "recent", "lastContact"] as const;
export const peopleSortSchema = z.enum(peopleSorts);
export type PeopleSort = z.infer<typeof peopleSortSchema>;

export const peopleListParamsSchema = listParamsSchema.extend({
  q: z.string().trim().max(200).optional(),
  groupId: idSchema.optional(),
  favorite: z.stringbool().optional(),
  sort: peopleSortSchema.default("name"),
});
export type PeopleListParams = z.infer<typeof peopleListParamsSchema>;

export const personGroupSchema = z.object({ id: idSchema, name: z.string(), color: z.string().nullable() });
export type PersonGroup = z.infer<typeof personGroupSchema>;

/** Row of the people list (and of other features showing people). */
export const personSummarySchema = z.object({
  id: idSchema,
  displayName: z.string(),
  nickname: z.string().nullable(),
  favorite: z.boolean(),
  /** The primary phone/e-mail, or else the first one. */
  primaryPhone: z.string().nullable(),
  primaryEmail: z.string().nullable(),
  groups: z.array(personGroupSchema),
  lastContactAt: z.iso.datetime().nullable(),
  keepInTouchDays: z.number().int().nullable(),
});
export type PersonSummary = z.infer<typeof personSummarySchema>;

export const personContactPointSchema = z.object({
  id: idSchema,
  kind: personContactPointKindSchema,
  label: z.string().nullable(),
  value: z.string(),
  details: z.record(z.string(), z.unknown()).nullable(),
  isPrimary: z.boolean(),
  position: z.number().int(),
});
export type PersonContactPoint = z.infer<typeof personContactPointSchema>;

export const personFieldSchema = z.object({
  id: idSchema,
  label: z.string(),
  value: z.string(),
  position: z.number().int(),
});
export type PersonField = z.infer<typeof personFieldSchema>;

export const personSchema = z.object({
  id: idSchema,
  firstName: z.string().nullable(),
  lastName: z.string().nullable(),
  nickname: z.string().nullable(),
  displayName: z.string(),
  pronouns: z.string().nullable(),
  howWeMet: z.string().nullable(),
  notes: z.string().nullable(),
  favorite: z.boolean(),
  keepInTouchDays: z.number().int().nullable(),
  lastContactAt: z.iso.datetime().nullable(),
  contactPoints: z.array(personContactPointSchema),
  fields: z.array(personFieldSchema),
  groups: z.array(personGroupSchema),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type Person = z.infer<typeof personSchema>;
