import { z } from "zod";
import { idSchema } from "./common.js";

export const groupColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/);

export const createGroupInputSchema = z.object({
  name: z.string().trim().min(1).max(100),
  color: groupColorSchema.nullish(),
  description: z.string().trim().max(1000).nullish(),
});
export type CreateGroupInput = z.infer<typeof createGroupInputSchema>;

export const updateGroupInputSchema = createGroupInputSchema.partial();
export type UpdateGroupInput = z.infer<typeof updateGroupInputSchema>;

export const groupSchema = z.object({
  id: idSchema,
  name: z.string(),
  color: z.string().nullable(),
  description: z.string().nullable(),
  /** People in the group that are not in the trash. */
  memberCount: z.number().int(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type Group = z.infer<typeof groupSchema>;

export const groupMemberSchema = z.object({
  id: idSchema,
  displayName: z.string(),
});
export type GroupMember = z.infer<typeof groupMemberSchema>;
