import { type MergeInput, type MergeScalarField, mergeScalarFields, type Person } from "@philotes/shared";

/** For each conflicting field, the id of the person whose value is kept; absent means the winner's. */
export type MergeChoices = Partial<Record<MergeScalarField, string>>;

/** Fields where both people have a value and the values differ: the only ones the owner must decide. */
export function conflictingFields(a: Person, b: Person): MergeScalarField[] {
  return mergeScalarFields.filter((field) => a[field] != null && b[field] != null && a[field] !== b[field]);
}

/** The `keep` of the merge request: only the fields where the other person's value was chosen. */
export function buildKeep(winnerId: string, choices: MergeChoices): MergeInput["keep"] {
  const entries = Object.entries(choices).filter(([, personId]) => personId !== winnerId);
  return entries.length > 0 ? Object.fromEntries(entries.map(([field]) => [field, "other"])) : undefined;
}
