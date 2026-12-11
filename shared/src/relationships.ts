// API contract of the "relationships" feature: zod schemas and inferred types.
// Reading direction (the contract of every edge): a stored edge (from, to, type) says "`to` is <type> of `from`".
// So A -parent-> B means B is the parent of A. Seen from A it lists B with type "parent"; seen from B it lists
// A with the inverse type "child" (A is the child of B).
import { z } from "zod";
import { idSchema } from "./common.js";

const nameSchema = z.string().trim().min(1).max(100);
const notesSchema = z.string().trim().max(2000).nullish();

export const relationshipTypeSchema = z.object({
  id: idSchema,
  /** System types only: translated in the UI by this key. */
  key: z.string().nullable(),
  /** Custom types only. */
  name: z.string().nullable(),
  /** Equals `id` when the type is symmetric. */
  inverseTypeId: idSchema.nullable(),
  position: z.number().int(),
});
export type RelationshipType = z.infer<typeof relationshipTypeSchema>;

export const relationshipTypeCreateInputSchema = z.object({
  name: nameSchema,
  /** Name of the inverse type (parent / child); null or absent makes the type symmetric (friend / friend). */
  inverseName: nameSchema.nullish(),
});
export type RelationshipTypeCreateInput = z.infer<typeof relationshipTypeCreateInputSchema>;

export const relationshipTypeUpdateInputSchema = z.object({ name: nameSchema });
export type RelationshipTypeUpdateInput = z.infer<typeof relationshipTypeUpdateInputSchema>;

export const relationshipPersonSchema = z.object({ id: idSchema, displayName: z.string() });
export type RelationshipPerson = z.infer<typeof relationshipPersonSchema>;

/** One edge seen from a person: `person` is the other end and `type` is what that person is to the viewer. */
export const relationshipSchema = z.object({
  id: idSchema,
  person: relationshipPersonSchema,
  type: relationshipTypeSchema,
  notes: z.string().nullable(),
});
export type Relationship = z.infer<typeof relationshipSchema>;

/** `toPersonId` is a `typeId` of `fromPersonId` (see the reading direction above). */
export const relationshipCreateInputSchema = z
  .object({ fromPersonId: idSchema, toPersonId: idSchema, typeId: idSchema, notes: notesSchema })
  .refine((v) => v.fromPersonId !== v.toPersonId, { path: ["toPersonId"], message: "A person cannot relate to themself" });
export type RelationshipCreateInput = z.infer<typeof relationshipCreateInputSchema>;

/** `typeId` is in the stored direction, like on creation. */
export const relationshipUpdateInputSchema = z.object({ typeId: idSchema.optional(), notes: notesSchema });
export type RelationshipUpdateInput = z.infer<typeof relationshipUpdateInputSchema>;
