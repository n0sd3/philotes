// One iCloud card: a group card (its name and members), or a person candidate read by the same reader as a .vcf
// file, plus the per-field hashes that tell "changed on Apple's side" without storing any contact data.
import { createHash } from "node:crypto";
import type { IcloudContactField, TransferPerson, TransferRejected } from "@philotes/shared";
import { parseProperty, unescapeText, unfold } from "../modules/transfer/vcard-lines.js";
import { readVCards, type VCardReadOptions } from "../modules/transfer/vcard-read.js";

export type CardCounters = { photosSkipped: number; propertiesIgnored: number; datesIgnored: number };

export type CardRead =
  | { kind: "group"; name: string; members: string[] }
  | ({ kind: "person"; uid: string | null; person: TransferPerson } & CardCounters)
  | { kind: "rejected"; reason: TransferRejected["reason"] };

/** Group cards are Apple's groups (vCard 3 `X-ADDRESSBOOKSERVER-KIND`) or vCard 4 `KIND:group`; they are not people. */
export function readCard(text: string, options: VCardReadOptions): CardRead {
  let uid: string | null = null;
  let group = false;
  let name = "";
  const members: string[] = [];
  const lines = unfold(text);
  // One card per CardDAV resource: with two, the UID, the groups and the person would come from different cards.
  const marks = (word: string) => lines.filter((l) => l.trim().toUpperCase() === `${word}:VCARD`).length;
  if (marks("BEGIN") !== 1 || marks("END") !== 1) return { kind: "rejected", reason: "malformed" };
  let inside = false;
  for (const line of lines) {
    const mark = line.trim().toUpperCase();
    if (mark === "BEGIN:VCARD") inside = true;
    else if (mark === "END:VCARD") inside = false;
    if (!inside) continue;
    const property = parseProperty(line);
    if (!property) continue;
    const value = unescapeText(property.raw).trim();
    if (property.name === "UID") uid = value.replace(/^urn:uuid:/i, "") || null;
    else if ((property.name === "KIND" || property.name === "X-ADDRESSBOOKSERVER-KIND") && value.toLowerCase() === "group") group = true;
    else if (property.name === "FN") name ||= value;
    else if (property.name === "MEMBER" || property.name === "X-ADDRESSBOOKSERVER-MEMBER") members.push(value.replace(/^urn:uuid:/i, ""));
  }
  if (group) return { kind: "group", name: name.slice(0, 100), members };
  const read = readVCards(text, options);
  const person = read.people[0];
  if (person) return { kind: "person", uid, person, photosSkipped: read.photosSkipped, propertiesIgnored: read.propertiesIgnored, datesIgnored: read.datesIgnored };
  return { kind: "rejected", reason: read.rejected[0]?.reason ?? "malformed" };
}

/** JSON with sorted keys and undefined as null, so equal data always hashes the same. */
function canonical(value: unknown): string {
  if (value === undefined || value === null) return "null";
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

const sha256 = (value: unknown) => createHash("sha256").update(canonical(value)).digest("hex");

/** SHA-256 of each field's projection. Groups are not hashed. */
export function fingerprints(person: TransferPerson): Record<IcloudContactField, string> {
  const points = (kind: string) =>
    (person.contactPoints ?? []).filter((p) => p.kind === kind).map((p) => ({ value: p.value, label: p.label ?? null, isPrimary: p.isPrimary ?? false }));
  return {
    name: sha256({ firstName: person.firstName, lastName: person.lastName, nickname: person.nickname, displayName: person.displayName }),
    phone: sha256(points("phone")),
    email: sha256(points("email")),
    address: sha256(points("address")),
    url: sha256(points("url")),
    social: sha256(points("social")),
    dates: sha256(person.dates ?? []),
    notes: sha256(person.notes ?? null),
    work: sha256(person.fields ?? []),
  };
}
