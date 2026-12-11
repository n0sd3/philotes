// API contract of the "merge" feature: zod schemas and inferred types.
// Every export starts with Merge/Duplicate (shared/src/index.ts re-exports all features).
import { z } from "zod";
import { idSchema, listParamsSchema } from "./common.js";
import { personSummarySchema } from "./people.js";

/** Why two people look alike. When several apply, the first of this list wins. */
export const duplicateReasons = ["email", "phone", "name"] as const;
export const duplicateReasonSchema = z.enum(duplicateReasons);
export type DuplicateReason = z.infer<typeof duplicateReasonSchema>;

export const duplicatePairSchema = z.object({
  a: personSummarySchema,
  b: personSummarySchema,
  reason: duplicateReasonSchema,
});
export type DuplicatePair = z.infer<typeof duplicatePairSchema>;

export const duplicatesParamsSchema = listParamsSchema;
export type DuplicatesParams = z.infer<typeof duplicatesParamsSchema>;

/** Scalar fields where the owner picks the value of the surviving person or of the other one. */
export const mergeScalarFields = [
  "firstName",
  "lastName",
  "nickname",
  "displayName",
  "pronouns",
  "howWeMet",
  "keepInTouchDays",
] as const;
export const mergeScalarFieldSchema = z.enum(mergeScalarFields);
export type MergeScalarField = z.infer<typeof mergeScalarFieldSchema>;

/** `winner` keeps the surviving person's value, `other` takes the other person's (when it has one). */
export const mergeSideSchema = z.enum(["winner", "other"]);
export type MergeSide = z.infer<typeof mergeSideSchema>;

/** POST /people/:id/merge: merges `otherId` into the person in the URL. */
export const mergeInputSchema = z.object({
  otherId: idSchema,
  /** Fields not listed keep the winner's value, filled from the other when empty. */
  keep: z.partialRecord(mergeScalarFieldSchema, mergeSideSchema).optional(),
});
export type MergeInput = z.infer<typeof mergeInputSchema>;
