import { z } from "zod";

export const locales = ["pt-BR", "en"] as const;
export const localeSchema = z.enum(locales);
export type Locale = z.infer<typeof localeSchema>;

export const themeSchema = z.enum(["system", "light", "dark"]);
export type ThemePreference = z.infer<typeof themeSchema>;

export const timezoneSchema = z.string().refine(isTimeZone, { message: "Unknown time zone" });

function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export const displayNameSchema = z.string().trim().min(1).max(100);
export const emailSchema = z.string().trim().toLowerCase().max(254).pipe(z.email());

/** PATCH /api/v1/settings: profile and preferences of the owner. */
export const updateSettingsInputSchema = z
  .object({
    displayName: displayNameSchema,
    email: emailSchema,
    locale: localeSchema,
    timezone: timezoneSchema,
    theme: themeSchema,
  })
  .partial();
export type UpdateSettingsInput = z.infer<typeof updateSettingsInputSchema>;
