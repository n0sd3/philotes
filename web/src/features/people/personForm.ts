// Form state of the person dialog and its conversion to the API input (pure, tested on its own).
import {
  personCreateInputSchema,
  personDisplayNameFrom,
  type Person,
  type PersonContactPointKind,
  type PersonCreateInput,
} from "@philotes/shared";

export type ContactRow = {
  key: string;
  kind: PersonContactPointKind;
  label: string;
  value: string;
  isPrimary: boolean;
  /** Kept as stored (address parts...): the form does not edit them. */
  details: Record<string, unknown> | null;
};
export type FieldRow = { key: string; label: string; value: string };

export type PersonFormValues = {
  firstName: string;
  lastName: string;
  nickname: string;
  displayName: string;
  pronouns: string;
  keepInTouchDays: string;
  howWeMet: string;
  notes: string;
  contactPoints: ContactRow[];
  fields: FieldRow[];
  groupIds: string[];
};

/** Error keys: `name` (no name at all), other top-level field names, `contact:<rowKey>:value|isPrimary`, `field:<rowKey>`. */
export type PersonFormErrors = ReadonlySet<string>;

let nextKey = 0;
export const newRowKey = () => `row-${++nextKey}`;

export function toFormValues(person: Person | null): PersonFormValues {
  return {
    firstName: person?.firstName ?? "",
    lastName: person?.lastName ?? "",
    nickname: person?.nickname ?? "",
    // Empty when derived, so it keeps following the names after an edit.
    displayName: person && person.displayName !== personDisplayNameFrom(person) ? person.displayName : "",
    pronouns: person?.pronouns ?? "",
    keepInTouchDays: person?.keepInTouchDays?.toString() ?? "",
    howWeMet: person?.howWeMet ?? "",
    notes: person?.notes ?? "",
    contactPoints: (person?.contactPoints ?? []).map((p) => ({
      key: newRowKey(),
      kind: p.kind,
      label: p.label ?? "",
      value: p.value,
      isPrimary: p.isPrimary,
      details: p.details,
    })),
    fields: (person?.fields ?? []).map((f) => ({ key: newRowKey(), label: f.label, value: f.value })),
    groupIds: (person?.groups ?? []).map((g) => g.id),
  };
}

/**
 * Validates the form with the shared schema. Blank rows are dropped; every array is sent, so on edit the
 * stored sets are replaced by what the form shows.
 */
export function parsePersonForm(values: PersonFormValues): { input: PersonCreateInput } | { errors: PersonFormErrors } {
  const contactRows = values.contactPoints.filter((row) => row.value.trim() || row.label.trim());
  const fieldRows = values.fields.filter((row) => row.label.trim() || row.value.trim());
  const days = values.keepInTouchDays.trim();
  const parsed = personCreateInputSchema.safeParse({
    firstName: values.firstName,
    lastName: values.lastName,
    nickname: values.nickname,
    displayName: values.displayName,
    pronouns: values.pronouns,
    howWeMet: values.howWeMet,
    notes: values.notes,
    keepInTouchDays: days ? Number(days) : null,
    contactPoints: contactRows.map(({ kind, label, value, isPrimary, details }) => ({ kind, label, value, isPrimary, details })),
    fields: fieldRows.map(({ label, value }) => ({ label, value })),
    groupIds: values.groupIds,
  });
  if (parsed.success) return { input: parsed.data };

  const errors = new Set<string>();
  for (const { path } of parsed.error.issues) {
    const [top, index, prop] = path;
    if (top === "contactPoints" && typeof index === "number") {
      errors.add(`contact:${contactRows[index]?.key}:${prop === "isPrimary" ? "isPrimary" : "value"}`);
    } else if (top === "fields" && typeof index === "number") {
      errors.add(`field:${fieldRows[index]?.key}`);
    } else {
      // The no-name rule reports on displayName.
      errors.add(top === "displayName" ? "name" : String(top));
    }
  }
  return { errors };
}
