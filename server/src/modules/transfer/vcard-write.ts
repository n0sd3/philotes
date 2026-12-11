// vCard 4.0 writer: people in, text out. Lines end with CRLF and are folded at 75 octets.
import type { TransferPerson } from "@philotes/shared";
import { escapeText, foldLine } from "./vcard-lines.js";

// Custom fields named like this are written as ORG and TITLE (the reader labels them in the owner's language).
const ORG_LABELS = new Set(["organization", "organisation", "organização", "organizacao", "empresa", "company"]);
const TITLE_LABELS = new Set(["job title", "title", "cargo"]);

/** A parameter value must be a plain token; anything else is left out. */
const token = (label: string | null | undefined) => (label ?? "").replace(/[^A-Za-z0-9-]/g, "").toLowerCase();

function params(point: { label?: string | null; isPrimary?: boolean }): string {
  const type = token(point.label);
  return `${type ? `;TYPE=${type}` : ""}${point.isPrimary ? ";PREF=1" : ""}`;
}

/** URI values are written unescaped (their "," and ";" are legitimate), so a line break in one would start a new property or card. */
const oneLine = (value: string) => value.replace(/[\r\n]+/g, "");

const pad = (n: number, width: number) => String(n).padStart(width, "0");

/** `19960415`, or `--0415` when the year is unknown (RFC 6350 basic format). */
function dateValue(date: { month: number; day: number; year?: number | null }): string {
  return `${date.year ? pad(date.year, 4) : "--"}${pad(date.month, 2)}${pad(date.day, 2)}`;
}

function addressValue(point: { value: string; details?: Record<string, unknown> | null }): string {
  const part = (key: string) => (typeof point.details?.[key] === "string" ? (point.details[key] as string) : "");
  const parts = point.details ? [part("street"), part("city"), part("region"), part("postalCode"), part("country")] : [point.value, "", "", "", ""];
  return `;;${parts.map(escapeText).join(";")}`;
}

function cardOf(person: TransferPerson): string[] {
  const lines = ["BEGIN:VCARD", "VERSION:4.0"];
  const add = (name: string, value: string) => lines.push(`${name}:${value}`);
  const displayName = person.displayName || [person.firstName, person.lastName].filter(Boolean).join(" ") || person.nickname || "";
  add("FN", escapeText(displayName));
  add("N", [person.lastName, person.firstName, "", "", ""].map((part) => escapeText(part ?? "")).join(";"));
  if (person.nickname) add("NICKNAME", escapeText(person.nickname));
  for (const point of person.contactPoints ?? []) {
    switch (point.kind) {
      case "phone":
        add(`TEL${params(point)}`, escapeText(point.value));
        break;
      case "email":
        add(`EMAIL${params(point)}`, escapeText(point.value));
        break;
      case "address":
        add(`ADR${params(point)}`, addressValue(point));
        break;
      case "url":
        add(`URL${params(point)}`, oneLine(point.value));
        break;
      case "social":
        add(`X-SOCIALPROFILE${params(point)}`, oneLine(point.value));
        break;
    }
  }
  for (const date of person.dates ?? []) {
    if (date.kind === "birthday") add("BDAY", dateValue(date));
    else if (date.kind === "anniversary") add("ANNIVERSARY", dateValue(date));
  }
  for (const field of person.fields ?? []) {
    const label = field.label.trim().toLowerCase();
    if (ORG_LABELS.has(label)) add("ORG", escapeText(field.value));
    else if (TITLE_LABELS.has(label)) add("TITLE", escapeText(field.value));
  }
  if (person.groups?.length) add("CATEGORIES", person.groups.map(escapeText).join(","));
  if (person.notes) add("NOTE", escapeText(person.notes));
  lines.push("END:VCARD");
  return lines.map(foldLine);
}

/** One vCard 4.0 per person, CRLF-terminated. */
export function writeVCards(people: readonly TransferPerson[]): string {
  return people.length === 0 ? "" : `${people.flatMap(cardOf).join("\r\n")}\r\n`;
}
