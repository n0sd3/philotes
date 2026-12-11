// What an import file contains, independent of its format: the same plan feeds the preview and the import.
import { type TransferExport, type TransferFormat, transferExportFileSchema, type TransferRejected, type TransferWarning } from "@philotes/shared";
import { AppError } from "../../lib/errors.js";
import { validateTransferPerson } from "./validate.js";
import { readVCards, type VCardReadOptions } from "./vcard-read.js";

export type PlannedPerson = { position: number; person: TransferExport["people"][number] };

export type TransferPlan = {
  people: PlannedPerson[];
  groups: TransferExport["groups"];
  relationshipTypes: TransferExport["relationshipTypes"];
  relationships: TransferExport["relationships"];
  reminders: TransferExport["reminders"];
  journalEntries: TransferExport["journalEntries"];
  rejected: TransferRejected[];
  photosSkipped: number;
  propertiesIgnored: number;
  datesIgnored: number;
  /** Relationships, reminders and journal links dropped because the person they point to is not imported. */
  droppedReferences: number;
};

const emptyPlan: TransferPlan = {
  people: [],
  groups: [],
  relationshipTypes: [],
  relationships: [],
  reminders: [],
  journalEntries: [],
  rejected: [],
  photosSkipped: 0,
  propertiesIgnored: 0,
  datesIgnored: 0,
  droppedReferences: 0,
};

const invalidFile = (reason: string) => new AppError(400, "TRANSFER_INVALID_FILE", "The file is not a valid import file", { reason });

function planFromVCard(content: string, options: VCardReadOptions): TransferPlan {
  const read = readVCards(content, options);
  if (read.noCards) throw invalidFile("no_vcards");
  return {
    ...emptyPlan,
    people: read.people.map((person, i) => ({ position: i + 1, person })),
    rejected: read.rejected,
    photosSkipped: read.photosSkipped,
    propertiesIgnored: read.propertiesIgnored,
    datesIgnored: read.datesIgnored,
  };
}

function planFromJson(content: string): TransferPlan {
  let data: unknown;
  try {
    data = JSON.parse(content);
  } catch {
    throw invalidFile("not_json");
  }
  const file = transferExportFileSchema.safeParse(data);
  if (!file.success) throw invalidFile("not_a_philotes_export");
  const people: PlannedPerson[] = [];
  const rejected: TransferRejected[] = [];
  file.data.people.forEach((candidate, i) => {
    const checked = validateTransferPerson(candidate, i + 1);
    if ("rejected" in checked) rejected.push(checked.rejected);
    else people.push({ position: i + 1, person: checked.person });
  });
  const { groups, relationshipTypes, relationships, reminders, journalEntries } = file.data;
  return { ...emptyPlan, people, groups, relationshipTypes, relationships, reminders, journalEntries, rejected };
}

/** Drops every record that points to a person (or type) the plan does not contain. Safe to run again after removing people. */
export function pruneReferences(plan: TransferPlan): TransferPlan {
  const refs = new Set(plan.people.flatMap((p) => (p.person.ref ? [p.person.ref] : [])));
  const typeRefs = new Set(plan.relationshipTypes.map((t) => t.ref));
  let dropped = 0;
  const keep = <T>(items: T[], ok: (item: T) => boolean): T[] => {
    const kept = items.filter(ok);
    dropped += items.length - kept.length;
    return kept;
  };
  const relationships = keep(plan.relationships, (r) => r.from !== r.to && refs.has(r.from) && refs.has(r.to) && typeRefs.has(r.type));
  const reminders = keep(plan.reminders, (r) => r.personRef === null || refs.has(r.personRef));
  const journalEntries = keep(plan.journalEntries, (e) => e.personRefs.length === 0 || e.personRefs.some((r) => refs.has(r)));
  return {
    ...plan,
    relationships,
    reminders,
    journalEntries: journalEntries.map((e) => ({ ...e, personRefs: e.personRefs.filter((r) => refs.has(r)) })),
    droppedReferences: plan.droppedReferences + dropped,
  };
}

/** Parses an import file. Throws 400 `TRANSFER_INVALID_FILE` when it is not a vCard or backup file at all. */
export function buildPlan(format: TransferFormat, content: string, options: VCardReadOptions): TransferPlan {
  return pruneReferences(format === "vcard" ? planFromVCard(content, options) : planFromJson(content));
}

export function planWarnings(plan: TransferPlan, extraDropped = 0): TransferWarning[] {
  const counts: Array<[TransferWarning["code"], number]> = [
    ["photos_skipped", plan.photosSkipped],
    ["properties_ignored", plan.propertiesIgnored],
    ["dates_ignored", plan.datesIgnored],
    ["references_dropped", plan.droppedReferences + extraDropped],
  ];
  return counts.flatMap(([code, count]) => (count > 0 ? [{ code, count }] : []));
}
