// The iCloud contacts import: on demand, the cards go through the import plan of `transfer` (preview, duplicates,
// apply). A link table remembers which card became which person. Nothing is ever written to iCloud.
import { randomUUID } from "node:crypto";
import {
  type IcloudContactField,
  type IcloudContactRejected,
  type IcloudContactsImportInput,
  type IcloudContactsPreview,
  type IcloudContactsResult,
  icloudContactFields,
  transferPreviewLimit,
  type TransferPerson,
  type TransferWarning,
} from "@philotes/shared";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { groups, icloudContactLinks, people } from "../../db/schema.js";
import { type ListedCard, listBooks, listCards, multigetCards } from "../../dav/carddav.js";
import { ICLOUD_LIMITS } from "../../dav/providers.js";
import type { DavRuntime } from "../../dav/runtime.js";
import { type CardCounters, fingerprints, readCard } from "../../dav/vcards.js";
import { AppError } from "../../lib/errors.js";
import { findDuplicate, loadDuplicateIndex } from "../transfer/duplicates.js";
import { applyPlan } from "../transfer/import.js";
import { planWarnings, type TransferPlan } from "../transfer/plan.js";
import { vcardLabels } from "../transfer/service.js";
import { accountRow } from "./accounts.js";

type Hashes = Record<IcloudContactField, string>;
type Existing = { id: string; displayName: string };
type NewCard = { position: number; path: string; etag: string | null; hashes: Hashes; ref: string; duplicateOf: Existing | null };

type PreviewState = {
  plan: TransferPlan;
  newCards: NewCard[];
  changed: Array<{ path: string; etag: string | null; hashes: Hashes }>;
  /** Linked cards whose etag moved while every field stayed the same. */
  refreshed: Array<{ path: string; etag: string | null }>;
  removed: string[];
  rejected: number;
  warnings: TransferWarning[];
};

const expired = () => new AppError(409, "ICLOUD_IMPORT_EXPIRED", "The preview expired; read the contacts again");

const primaryValue = (person: TransferPerson, kind: "phone" | "email") => {
  const ofKind = (person.contactPoints ?? []).filter((p) => p.kind === kind);
  return (ofKind.find((p) => p.isPrimary) ?? ofKind[0])?.value ?? null;
};

const displayNameOf = (person: TransferPerson) => person.displayName || [person.firstName, person.lastName].filter(Boolean).join(" ") || person.nickname || "";

export async function previewContacts(dav: DavRuntime, accountId: string): Promise<IcloudContactsPreview> {
  const opened = await dav.openAccount(accountId);
  const labels = await vcardLabels(dav.db);

  const { listed, complete: listedComplete, fetched, failed } = await dav.run(opened, (ctx) =>
    dav.withHome(opened, "carddav", async (home) => {
      const { books, complete: booksComplete } = await listBooks(ctx, home);
      let complete = booksComplete;
      const all = new Map<string, ListedCard & { book: string }>();
      for (const book of books) {
        const listing = await listCards(ctx, book.url);
        complete &&= listing.complete;
        for (const card of listing.cards) if (!all.has(card.path)) all.set(card.path, { ...card, book: book.url });
      }
      let listedCards = [...all.values()];
      if (listedCards.length > ICLOUD_LIMITS.cardsMax) {
        listedCards = listedCards.slice(0, ICLOUD_LIMITS.cardsMax);
        complete = false;
      }
      const links = await linksOf(dav, accountId);
      // Only new cards, and linked cards whose etag moved, are fetched.
      const wanted = listedCards.filter((card) => {
        const link = links.get(card.path);
        return !link || (link.state === "linked" && link.person && link.etag !== card.etag);
      });
      const byBook = new Map<string, ListedCard[]>();
      const tooLarge: ListedCard[] = [];
      for (const card of wanted) {
        if (card.size !== null && card.size > ICLOUD_LIMITS.cardMaxBytes) tooLarge.push(card);
        else byBook.set(card.book, [...(byBook.get(card.book) ?? []), card]);
      }
      const got = new Map<string, { etag: string | null; data: string }>();
      for (const [book, cards] of byBook) {
        const result = await multigetCards(ctx, book, cards);
        for (const card of result.cards) got.set(card.path, card);
        tooLarge.push(...result.failed);
      }
      return { listed: listedCards, complete, fetched: { wanted, got, links }, failed: new Set(tooLarge.map((c) => c.path)) };
    }),
  );

  const { wanted, got, links } = fetched;
  const index = await loadDuplicateIndex(dav.db);
  const state: PreviewState = { plan: emptyPlan(), newCards: [], changed: [], refreshed: [], removed: [], rejected: 0, warnings: [] };
  const rejected: IcloudContactRejected[] = [];
  const counters: CardCounters = { photosSkipped: 0, propertiesIgnored: 0, datesIgnored: 0 };
  const groupsByMember = new Map<string, string[]>();
  const fresh: Array<{ position: number; path: string; etag: string | null; uid: string | null; person: TransferPerson }> = [];
  const changedPeople: IcloudContactsPreview["changed"] = [];
  let unchanged = 0;

  wanted.forEach((card, i) => {
    const position = i + 1;
    const data = got.get(card.path);
    if (failed.has(card.path) || (data && Buffer.byteLength(data.data) > ICLOUD_LIMITS.cardMaxBytes)) {
      rejected.push({ position, reason: "too_large" });
      return;
    }
    // Not returned by the server (gone meanwhile): nothing is said about it.
    if (!data) return;
    const read = readCard(data.data, labels);
    if (read.kind === "group") {
      for (const member of read.members) if (read.name) groupsByMember.set(member, [...(groupsByMember.get(member) ?? []), read.name]);
      return;
    }
    if (read.kind === "rejected") {
      rejected.push({ position, reason: read.reason });
      return;
    }
    const link = links.get(card.path);
    if (!link) {
      counters.photosSkipped += read.photosSkipped;
      counters.propertiesIgnored += read.propertiesIgnored;
      counters.datesIgnored += read.datesIgnored;
      fresh.push({ position, path: card.path, etag: data.etag ?? card.etag, uid: read.uid, person: read.person });
      return;
    }
    const hashes = fingerprints(read.person);
    const fields = icloudContactFields.filter((f) => link.fingerprints[f] !== hashes[f]);
    if (fields.length) {
      state.changed.push({ path: card.path, etag: data.etag ?? card.etag, hashes });
      changedPeople.push({ person: link.person!, fields });
    } else {
      state.refreshed.push({ path: card.path, etag: data.etag ?? card.etag });
      unchanged++;
    }
  });

  for (const card of fresh) {
    const memberOf = card.uid ? (groupsByMember.get(card.uid) ?? []) : [];
    const person: TransferPerson = { ...card.person, ref: `card:${card.position}`, groups: uniqueNames([...(card.person.groups ?? []), ...memberOf]) };
    const duplicateOf = findDuplicate(index, person);
    state.plan.people.push({ position: card.position, person });
    state.newCards.push({ position: card.position, path: card.path, etag: card.etag, hashes: fingerprints(card.person), ref: person.ref!, duplicateOf });
  }

  const listedPaths = new Set(listed.map((c) => c.path));
  let ignored = 0;
  for (const card of listed) {
    const link = links.get(card.path);
    if (link?.state === "ignored") ignored++;
    else if (link?.state === "linked" && link.person && link.etag === card.etag) unchanged++;
  }
  const removedPeople: IcloudContactsPreview["removed"] = [];
  // Only a complete listing proves a card is gone.
  if (listedComplete) {
    for (const [path, link] of links) {
      if (link.state === "linked" && link.person && !listedPaths.has(path)) {
        state.removed.push(path);
        removedPeople.push({ person: link.person });
      }
    }
  }

  state.plan.photosSkipped = counters.photosSkipped;
  state.plan.propertiesIgnored = counters.propertiesIgnored;
  state.plan.datesIgnored = counters.datesIgnored;
  state.warnings = planWarnings(state.plan);
  state.rejected = rejected.length;

  const stored = new Set((await dav.db.select({ name: groups.name }).from(groups)).map((g) => g.name.toLowerCase()));
  const groupsToCreate = new Map<string, string>();
  for (const name of state.plan.people.flatMap((p) => p.person.groups ?? [])) if (!stored.has(name.toLowerCase())) groupsToCreate.set(name.toLowerCase(), name);

  const token = randomUUID();
  const expiresAt = dav.now() + ICLOUD_LIMITS.previewTtlMs;
  // One per account: a new preview replaces the old one.
  dav.previews.set(accountId, { token, expiresAt, state });

  return {
    token,
    expiresAt: new Date(expiresAt).toISOString(),
    complete: listedComplete,
    counts: {
      cards: listed.length,
      new: state.newCards.length,
      duplicates: state.newCards.filter((c) => c.duplicateOf).length,
      unchanged,
      changed: state.changed.length,
      removed: state.removed.length,
      ignored,
      rejected: rejected.length,
    },
    people: state.plan.people.slice(0, transferPreviewLimit).map(({ position, person }) => ({
      position,
      displayName: displayNameOf(person),
      primaryPhone: primaryValue(person, "phone"),
      primaryEmail: primaryValue(person, "email"),
      duplicateOf: state.newCards.find((c) => c.position === position)!.duplicateOf,
    })),
    groupsToCreate: [...groupsToCreate.values()].slice(0, transferPreviewLimit),
    changed: changedPeople.slice(0, transferPreviewLimit),
    removed: removedPeople.slice(0, transferPreviewLimit),
    warnings: state.warnings,
    rejected: rejected.slice(0, transferPreviewLimit),
  };
}

function uniqueNames(names: string[]): string[] {
  const seen = new Set<string>();
  return names.filter((n) => !seen.has(n.toLowerCase()) && seen.add(n.toLowerCase()));
}

function emptyPlan(): TransferPlan {
  return {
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
}

type Link = { state: string; etag: string | null; fingerprints: Record<string, string>; person: Existing | null };

/** The account's links; a link whose person is in the trash or gone has `person` null and stays silent. */
async function linksOf(dav: DavRuntime, accountId: string): Promise<Map<string, Link>> {
  const rows = await dav.db
    .select({ link: icloudContactLinks, personId: people.id, displayName: people.displayName })
    .from(icloudContactLinks)
    .leftJoin(people, and(eq(people.id, icloudContactLinks.personId), isNull(people.deletedAt)))
    .where(eq(icloudContactLinks.accountId, accountId));
  return new Map(
    rows.map(({ link, personId, displayName }) => [
      link.cardPath,
      { state: link.state, etag: link.etag, fingerprints: link.fingerprints, person: personId && displayName !== null ? { id: personId, displayName } : null },
    ]),
  );
}

/** Applies exactly what was previewed, in one transaction; Apple is not read again. */
export async function importContacts(dav: DavRuntime, accountId: string, input: IcloudContactsImportInput): Promise<IcloudContactsResult> {
  await accountRow(dav, accountId);
  const pending = dav.previews.get(accountId);
  if (!pending || pending.token !== input.token) throw expired();
  // Consumed at once: a second apply of the same preview gets the same answer as an expired one.
  dav.previews.delete(accountId);
  if (pending.expiresAt < dav.now()) throw expired();
  const state = pending.state as PreviewState;
  const ignore = new Set(input.ignore);

  return dav.db.transaction(async (tx) => {
    const duplicateIds = state.newCards.flatMap((c) => (c.duplicateOf ? [c.duplicateOf.id] : []));
    const alive = new Set(
      duplicateIds.length ? (await tx.select({ id: people.id }).from(people).where(and(inArray(people.id, duplicateIds), isNull(people.deletedAt)))).map((r) => r.id) : [],
    );
    type LinkRow = typeof icloudContactLinks.$inferInsert;
    const links: LinkRow[] = [];
    const toCreate = new Set<number>();
    let linked = 0;
    let ignored = 0;
    for (const card of state.newCards) {
      const base = { accountId, cardPath: card.path, etag: card.etag, fingerprints: card.hashes };
      if (ignore.has(card.position)) {
        links.push({ ...base, state: "ignored", personId: null });
        ignored++;
      } else if (card.duplicateOf && input.duplicates === "link" && alive.has(card.duplicateOf.id)) {
        // Linked to the person he already has: nothing created, merged or overwritten.
        links.push({ ...base, state: "linked", personId: card.duplicateOf.id });
        linked++;
      } else toCreate.add(card.position);
    }
    const createdIds = new Map<string, string>();
    const plan = { ...state.plan, people: state.plan.people.filter((p) => toCreate.has(p.position)) };
    const result = await applyPlan(tx, plan, false, createdIds);
    for (const card of state.newCards) {
      if (toCreate.has(card.position)) links.push({ accountId, cardPath: card.path, etag: card.etag, fingerprints: card.hashes, state: "linked", personId: createdIds.get(card.ref)! });
    }
    for (const link of links) {
      await tx
        .insert(icloudContactLinks)
        .values(link)
        .onConflictDoUpdate({ target: [icloudContactLinks.accountId, icloudContactLinks.cardPath], set: { state: link.state, personId: link.personId, etag: link.etag, fingerprints: link.fingerprints } });
    }
    const at = (path: string) => and(eq(icloudContactLinks.accountId, accountId), eq(icloudContactLinks.cardPath, path));
    // Acknowledged: a change is not reported again, and nothing of the person is touched.
    for (const change of state.changed) await tx.update(icloudContactLinks).set({ etag: change.etag, fingerprints: change.hashes }).where(at(change.path));
    for (const refresh of state.refreshed) await tx.update(icloudContactLinks).set({ etag: refresh.etag }).where(at(refresh.path));
    if (state.removed.length) {
      await tx.delete(icloudContactLinks).where(and(eq(icloudContactLinks.accountId, accountId), inArray(icloudContactLinks.cardPath, state.removed)));
    }
    return {
      created: { people: result.created.people, groups: result.created.groups, importantDates: result.created.importantDates },
      linked,
      ignored,
      changedAcknowledged: state.changed.length,
      removedAcknowledged: state.removed.length,
      rejected: state.rejected,
      warnings: state.warnings,
    };
  });
}
