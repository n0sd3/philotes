import { idSchema } from "@philotes/shared";
import { notFound } from "./errors.js";

/** Reads a uuid route parameter; a malformed id is an unknown id (404). */
export function readId(params: unknown, name = "id", what?: string): string {
  const parsed = idSchema.safeParse((params as Record<string, unknown> | undefined)?.[name]);
  if (!parsed.success) throw notFound(what);
  return parsed.data;
}
