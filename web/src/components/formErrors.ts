import type { z } from "zod";

/** Names of the top-level fields that failed validation, e.g. `{ name: true }`. Show translated messages per field. */
export function invalidFields(error: z.ZodError): Partial<Record<string, true>> {
  return Object.fromEntries(error.issues.map((issue) => [String(issue.path[0]), true as const]));
}
