import { type TransferPerson, type TransferRejected, transferPersonSchema } from "@philotes/shared";

/** Validates one person of an import file with the shared rules; a failure names the card and the field, never its content. */
export function validateTransferPerson(candidate: unknown, position: number): { person: TransferPerson } | { rejected: TransferRejected } {
  const parsed = transferPersonSchema.safeParse(candidate);
  if (parsed.success) return { person: parsed.data };
  const issue = parsed.error.issues[0]!;
  const path = issue.path.join(".");
  return { rejected: { position, reason: path === "displayName" ? "no_name" : "invalid", ...(path && { path }) } };
}
