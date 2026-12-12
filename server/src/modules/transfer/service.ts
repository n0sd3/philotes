// Import (with preview) and export. Pure parsing lives in plan.ts / vcard-*.ts; this file only talks to the database.
import {
  transferPreviewLimit,
  type TransferExport,
  type TransferImportInput,
  type TransferPreview,
  type TransferPreviewInput,
  type TransferResult,
} from "@philotes/shared";
import { account, groups } from "../../db/schema.js";
import type { PeopleDb } from "../people/service.js";
import { findDuplicate, loadDuplicateIndex } from "./duplicates.js";
import { buildExport } from "./export.js";
import { applyPlan } from "./import.js";
import { buildPlan, planWarnings, type TransferPlan } from "./plan.js";
import { writeVCards } from "./vcard-write.js";

/** ORG and TITLE become custom fields; their labels follow the owner's language. */
export async function vcardLabels(db: PeopleDb) {
  const [row] = await db.select({ locale: account.locale }).from(account);
  return row?.locale === "pt-BR" ? { orgLabel: "Organização", titleLabel: "Cargo" } : { orgLabel: "Organization", titleLabel: "Job title" };
}

const plan = async (db: PeopleDb, input: TransferPreviewInput): Promise<TransferPlan> =>
  buildPlan(input.format, input.content, await vcardLabels(db));

function primaryValue(points: TransferPlan["people"][number]["person"]["contactPoints"], kind: "phone" | "email"): string | null {
  const ofKind = (points ?? []).filter((p) => p.kind === kind);
  return (ofKind.find((p) => p.isPrimary) ?? ofKind[0])?.value ?? null;
}

/** What importing the file would create, without writing anything. */
export async function previewImport(db: PeopleDb, input: TransferPreviewInput): Promise<TransferPreview> {
  const parsed = await plan(db, input);
  const index = await loadDuplicateIndex(db);
  const people = parsed.people.map(({ position, person }) => ({
    position,
    displayName: person.displayName || [person.firstName, person.lastName].filter(Boolean).join(" ") || person.nickname || "",
    primaryPhone: primaryValue(person.contactPoints, "phone"),
    primaryEmail: primaryValue(person.contactPoints, "email"),
    duplicateOf: findDuplicate(index, person),
  }));

  const stored = new Set((await db.select({ name: groups.name }).from(groups)).map((g) => g.name.toLowerCase()));
  const wanted = new Map<string, string>();
  for (const name of [...parsed.groups.map((g) => g.name), ...parsed.people.flatMap((p) => p.person.groups ?? [])]) {
    if (!stored.has(name.toLowerCase())) wanted.set(name.toLowerCase(), name);
  }
  const groupsToCreate = [...wanted.values()];

  return {
    format: input.format,
    counts: {
      people: people.length,
      groups: groupsToCreate.length,
      importantDates: parsed.people.reduce((n, p) => n + (p.person.dates?.length ?? 0), 0),
      relationships: parsed.relationships.length,
      reminders: parsed.reminders.length,
      journalEntries: parsed.journalEntries.length,
      duplicates: people.filter((p) => p.duplicateOf).length,
      rejected: parsed.rejected.length,
    },
    people: people.slice(0, transferPreviewLimit),
    groupsToCreate: groupsToCreate.slice(0, transferPreviewLimit),
    warnings: planWarnings(parsed),
    rejected: parsed.rejected.slice(0, transferPreviewLimit),
  };
}

/** Creates everything in the file in one transaction. */
export async function importFile(db: PeopleDb, input: TransferImportInput): Promise<TransferResult> {
  const parsed = await plan(db, input);
  return db.transaction((tx) => applyPlan(tx, parsed, input.skipDuplicates));
}

export const exportJson = (db: PeopleDb, now: Date): Promise<TransferExport> => buildExport(db, now);

export async function exportVCard(db: PeopleDb, now: Date): Promise<string> {
  return writeVCards((await buildExport(db, now)).people);
}
