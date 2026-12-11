// API contract of the "transfer" feature: import (vCard, JSON) with preview, and the shape of the JSON backup.
// Every export starts with "transfer".
import { z } from "zod";
import { calendarDateSchema } from "./common.js";
import { groupColorSchema } from "./groups.js";
import { importantDateCreateInputSchema, reminderRecurrenceSchema } from "./dates.js";
import { journalKindSchema } from "./journal.js";
import { personUpdateInputSchema } from "./people.js";

/** Largest import body (the server raises the global 1 MiB limit to this on the two import routes). */
export const transferMaxContentBytes = 20 * 1024 * 1024;

export const transferFormatSchema = z.enum(["vcard", "json"]);
export type TransferFormat = z.infer<typeof transferFormatSchema>;

/** Characters, not bytes: a character takes at least one byte, so this never admits more than the body limit. */
const content = z.string().min(1).max(transferMaxContentBytes);

export const transferPreviewInputSchema = z.object({ format: transferFormatSchema, content });
export type TransferPreviewInput = z.infer<typeof transferPreviewInputSchema>;

export const transferImportInputSchema = transferPreviewInputSchema.extend({ skipDuplicates: z.boolean().default(false) });
export type TransferImportInput = z.infer<typeof transferImportInputSchema>;

// ---- The JSON backup ---------------------------------------------------------

/** A person as stored in the backup and as read from a vCard. `ref` only ties the backup's records together. */
export const transferPersonSchema = personUpdateInputSchema
  .omit({ groupIds: true })
  .extend({
    ref: z.string().max(64).optional(),
    lastContactAt: z.iso.datetime().nullish(),
    /** Group names; groups are created when missing. */
    groups: z.array(z.string().trim().min(1).max(100)).max(100).optional(),
    dates: z.array(importantDateCreateInputSchema).max(100).optional(),
  })
  .refine((p) => !!(p.displayName || p.firstName || p.lastName || p.nickname), {
    message: "A person needs a name",
    path: ["displayName"],
  })
  // The database allows one birthday per person.
  .refine((p) => (p.dates ?? []).filter((d) => d.kind === "birthday").length <= 1, {
    message: "A person has one birthday",
    path: ["dates"],
  });
export type TransferPerson = z.infer<typeof transferPersonSchema>;

const ref = z.string().min(1).max(64);

export const transferExportSchema = z.object({
  format: z.literal("philotes-export"),
  version: z.literal(1),
  exportedAt: z.iso.datetime(),
  groups: z.array(
    z.object({
      name: z.string().trim().min(1).max(100),
      color: groupColorSchema.nullish(),
      description: z.string().trim().max(1000).nullish(),
    }),
  ),
  /** System types have a `key`; custom ones a `name`. `inverseRef` is the type seen from the other end. */
  relationshipTypes: z.array(
    z.object({
      ref,
      key: z.string().max(100).nullable(),
      name: z.string().trim().max(100).nullable(),
      inverseRef: ref.nullable(),
    }),
  ),
  people: z.array(transferPersonSchema),
  /** Stored direction: `to` is `type` of `from`. */
  relationships: z.array(
    z.object({ from: ref, to: ref, type: ref, notes: z.string().trim().max(2000).nullish() }),
  ),
  reminders: z.array(
    z.object({
      personRef: ref.nullable(),
      title: z.string().trim().min(1).max(200),
      notes: z.string().trim().max(2000).nullish(),
      dueOn: calendarDateSchema,
      /** The day of the month the owner chose (a monthly reminder on the 31st sits on Feb 28 in February). */
      anchorDay: z.number().int().min(1).max(31).nullish(),
      recurrence: reminderRecurrenceSchema,
      doneAt: z.iso.datetime().nullable(),
    }),
  ),
  journalEntries: z.array(
    z.object({
      happenedOn: calendarDateSchema,
      kind: journalKindSchema,
      title: z.string().trim().max(200).nullish(),
      body: z.string().trim().max(20000).nullish(),
      personRefs: z.array(ref).max(50),
    }),
  ),
});
export type TransferExport = z.infer<typeof transferExportSchema>;

/** The import reads people one by one, so one bad person is reported instead of rejecting the file. */
export const transferExportFileSchema = transferExportSchema.extend({ people: z.array(z.unknown()) });

// ---- Preview and result ----------------------------------------------------------

export const transferWarningCodes = ["photos_skipped", "properties_ignored", "dates_ignored", "references_dropped"] as const;
export const transferWarningSchema = z.object({ code: z.enum(transferWarningCodes), count: z.number().int().positive() });
export type TransferWarning = z.infer<typeof transferWarningSchema>;

/** A card or person that was skipped. `position` is 1-based in the file; `path` names the offending field. */
export const transferRejectedReasons = ["malformed", "unsupported_version", "no_name", "invalid"] as const;
export const transferRejectedSchema = z.object({
  position: z.number().int().positive(),
  reason: z.enum(transferRejectedReasons),
  path: z.string().optional(),
});
export type TransferRejected = z.infer<typeof transferRejectedSchema>;

const transferExistingPersonSchema = z.object({ id: z.uuid(), displayName: z.string() });

export const transferPreviewPersonSchema = z.object({
  position: z.number().int().positive(),
  displayName: z.string(),
  primaryPhone: z.string().nullable(),
  primaryEmail: z.string().nullable(),
  /** A stored person with the same e-mail, phone or name. */
  duplicateOf: transferExistingPersonSchema.nullable(),
});
export type TransferPreviewPerson = z.infer<typeof transferPreviewPersonSchema>;

/** Lists are capped; `counts` always covers the whole file. */
export const transferPreviewLimit = 500;

export const transferCountsSchema = z.object({
  people: z.number().int(),
  groups: z.number().int(),
  importantDates: z.number().int(),
  relationships: z.number().int(),
  reminders: z.number().int(),
  journalEntries: z.number().int(),
  duplicates: z.number().int(),
  rejected: z.number().int(),
});
export type TransferCounts = z.infer<typeof transferCountsSchema>;

export const transferPreviewSchema = z.object({
  format: transferFormatSchema,
  counts: transferCountsSchema,
  people: z.array(transferPreviewPersonSchema),
  /** Names of the groups that do not exist yet. */
  groupsToCreate: z.array(z.string()),
  warnings: z.array(transferWarningSchema),
  rejected: z.array(transferRejectedSchema),
});
export type TransferPreview = z.infer<typeof transferPreviewSchema>;

export const transferResultSchema = z.object({
  created: z.object({
    people: z.number().int(),
    groups: z.number().int(),
    importantDates: z.number().int(),
    relationshipTypes: z.number().int(),
    relationships: z.number().int(),
    reminders: z.number().int(),
    journalEntries: z.number().int(),
  }),
  skippedDuplicates: z.number().int(),
  rejected: z.number().int(),
  warnings: z.array(transferWarningSchema),
});
export type TransferResult = z.infer<typeof transferResultSchema>;
