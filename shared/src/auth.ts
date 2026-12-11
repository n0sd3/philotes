import { z } from "zod";
import { idSchema } from "./common.js";
import { displayNameSchema, emailSchema, localeSchema, themeSchema, timezoneSchema } from "./settings.js";

export const passwordSchema = z.string().min(10).max(200);

/** The owner account (`GET /auth/me`, `GET /settings`). */
export const accountSchema = z.object({
  id: idSchema,
  displayName: z.string(),
  email: z.string(),
  locale: localeSchema,
  timezone: z.string(),
  theme: themeSchema,
  createdAt: z.iso.datetime(),
});
export type Account = z.infer<typeof accountSchema>;

export const setupStatusSchema = z.object({ needsSetup: z.boolean() });
export type SetupStatus = z.infer<typeof setupStatusSchema>;

export const setupInputSchema = z.object({
  displayName: displayNameSchema,
  email: emailSchema,
  password: passwordSchema,
  // Sent by the setup page from the browser, so "today" and the language are right from the first minute.
  // An unknown zone is ignored instead of blocking the setup.
  timezone: timezoneSchema.optional().catch(undefined),
  locale: localeSchema.optional().catch(undefined),
});
export type SetupInput = z.infer<typeof setupInputSchema>;

export const loginInputSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(200),
});
export type LoginInput = z.infer<typeof loginInputSchema>;

export const changePasswordInputSchema = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: passwordSchema,
});
export type ChangePasswordInput = z.infer<typeof changePasswordInputSchema>;

export const sessionSchema = z.object({
  id: idSchema,
  createdAt: z.iso.datetime(),
  lastSeenAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  userAgent: z.string().nullable(),
  current: z.boolean(),
});
export type Session = z.infer<typeof sessionSchema>;
