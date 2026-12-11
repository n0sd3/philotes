// vCard 3.0 / 4.0 reader: text in, people out. Nothing here touches the database.
// Unknown properties are counted, never errors; a malformed card is reported and skipped.
import {
  importantDateCreateInputSchema,
  personDisplayNameFrom,
  type TransferPerson,
  type TransferRejected,
} from "@philotes/shared";
import { parseProperty, splitUnescaped, unescapeText, unfold, type VCardProperty } from "./vcard-lines.js";
import { validateTransferPerson } from "./validate.js";

export type VCardReadOptions = {
  /** Labels of the custom fields that ORG and TITLE become (they follow the owner's language). */
  orgLabel: string;
  titleLabel: string;
};

export type VCardReadResult = {
  people: TransferPerson[];
  rejected: TransferRejected[];
  /** True when the text has no BEGIN:VCARD at all (not a vCard file). */
  noCards: boolean;
  photosSkipped: number;
  propertiesIgnored: number;
  datesIgnored: number;
};

type RawCard = { position: number; lines: string[] } | { position: number; malformed: true };

/** Cuts the logical lines into cards; a card without END (or with a nested BEGIN) is malformed. */
function splitCards(lines: string[]): RawCard[] {
  const cards: RawCard[] = [];
  let current: string[] | null = null;
  for (const line of lines) {
    const marker = line.trim().toUpperCase();
    if (marker === "BEGIN:VCARD") {
      if (current) cards.push({ position: cards.length + 1, malformed: true });
      current = [];
    } else if (marker === "END:VCARD") {
      if (current) cards.push({ position: cards.length + 1, lines: current });
      current = null;
    } else if (current) {
      current.push(line);
    }
  }
  if (current) cards.push({ position: cards.length + 1, malformed: true });
  return cards;
}

const IGNORED_SILENTLY = new Set(["VERSION", "PRODID", "REV", "UID", "X-ABLABEL"]);
const SOCIAL_NAMES = new Set(["X-SOCIALPROFILE", "X-TWITTER", "X-FACEBOOK", "X-INSTAGRAM", "X-LINKEDIN", "X-SKYPE", "X-TELEGRAM", "X-GITHUB", "X-MASTODON", "IMPP"]);
const NO_LABEL_TYPES = new Set(["pref", "voice", "internet", "text"]);
const NO_YEAR_MARKERS = new Set([0, 1604]); // 1604 is what some address books store for "year unknown"

type PointDraft = { kind: "phone" | "email" | "address" | "url" | "social"; label: string | null; value: string; details?: Record<string, unknown>; rank: number | null };

/** Apple stores custom labels as `_$!<Home>!$_`. */
function cleanLabel(label: string): string {
  return label.replace(/^_\$!<(.*)>!\$_$/, "$1").trim();
}

/** The PREF parameter (4.0: 1 is the highest priority) or the `pref` type (3.0); null when not preferred. */
function preferenceRank(property: VCardProperty): number | null {
  const pref = property.params.get("PREF")?.[0];
  if (pref !== undefined) return Number.parseInt(pref, 10) || 1;
  return property.params.get("TYPE")?.includes("pref") ? 1 : null;
}

/** `19960415`, `1996-04-15`, `--0415`, `--04-15`, with or without a time part. Null when it is no date. */
export function parseVCardDate(value: string): { year: number | null; month: number; day: number } | null {
  const text = value.trim();
  const full = /^(\d{4})-?(\d{2})-?(\d{2})(?:T.*)?$/.exec(text);
  if (full) {
    const year = Number(full[1]);
    return { year: NO_YEAR_MARKERS.has(year) ? null : year, month: Number(full[2]), day: Number(full[3]) };
  }
  const noYear = /^--(\d{2})-?(\d{2})$/.exec(text);
  return noYear ? { year: null, month: Number(noYear[1]), day: Number(noYear[2]) } : null;
}

type Counters = { photos: number; ignored: number; datesIgnored: number };

function labelOf(property: VCardProperty, groupLabels: Map<string, string>): string | null {
  const grouped = property.group ? groupLabels.get(property.group) : undefined;
  if (grouped) return grouped;
  const type = property.params.get("TYPE")?.find((t) => !NO_LABEL_TYPES.has(t));
  return type ?? null;
}

function addressOf(property: VCardProperty): Pick<PointDraft, "value" | "details"> | null {
  const [poBox, extended, street, city, region, postalCode, country] = splitUnescaped(property.raw, ";").map((part) => unescapeText(part).trim());
  const details = {
    street: [poBox, extended, street].filter(Boolean).join(", "),
    city: city ?? "",
    region: region ?? "",
    postalCode: postalCode ?? "",
    country: country ?? "",
  };
  const value = Object.values(details).filter(Boolean).join(", ");
  if (!value) return null;
  return { value, details: Object.fromEntries(Object.entries(details).filter(([, v]) => v)) };
}

/** Turns one card's properties into a person candidate (validated afterwards). */
/** First occurrence of each name, ignoring case; one pass, since a card may carry any number of categories. */
function uniqueIgnoringCase(names: string[]): string[] {
  const seen = new Set<string>();
  return names.filter((name) => {
    const key = name.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function cardToCandidate(lines: string[], options: VCardReadOptions, counters: Counters): Record<string, unknown> {
  const properties = lines.map(parseProperty);
  const groupLabels = new Map<string, string>();
  for (const p of properties) {
    if (p?.name === "X-ABLABEL" && p.group) groupLabels.set(p.group, cleanLabel(unescapeText(p.raw)));
  }

  let fn = "";
  let names: string[] = [];
  const nicknames: string[] = [];
  const notes: string[] = [];
  const groups: string[] = [];
  const points: PointDraft[] = [];
  const fields: Array<{ label: string; value: string }> = [];
  const dates: Array<Record<string, unknown>> = [];
  let hasBirthday = false;
  let version = "";

  for (const [index, property] of properties.entries()) {
    if (!property) {
      if (lines[index]!.trim()) counters.ignored++;
      continue;
    }
    const text = () => unescapeText(property.raw).trim();
    switch (property.name) {
      case "VERSION":
        version = text();
        break;
      case "FN":
        fn = fn || text();
        break;
      case "N":
        names = splitUnescaped(property.raw, ";").map((part) => unescapeText(part).trim());
        break;
      case "NICKNAME":
        nicknames.push(...splitUnescaped(property.raw, ",").map((part) => unescapeText(part).trim()).filter(Boolean));
        break;
      case "TEL":
      case "EMAIL": {
        const value = text().replace(property.name === "TEL" ? /^tel:/i : /^mailto:/i, "");
        if (value) points.push({ kind: property.name === "TEL" ? "phone" : "email", label: labelOf(property, groupLabels), value, rank: preferenceRank(property) });
        break;
      }
      case "ADR": {
        const address = addressOf(property);
        if (address) points.push({ kind: "address", label: labelOf(property, groupLabels), ...address, rank: preferenceRank(property) });
        break;
      }
      case "URL":
        if (text()) points.push({ kind: "url", label: labelOf(property, groupLabels), value: text(), rank: preferenceRank(property) });
        break;
      case "BDAY":
      case "ANNIVERSARY": {
        const date = parseVCardDate(text());
        const kind = property.name === "BDAY" ? "birthday" : "anniversary";
        const candidate = date && { kind, month: date.month, day: date.day, year: date.year, recurring: true };
        if (!candidate || !importantDateCreateInputSchema.safeParse(candidate).success || (kind === "birthday" && hasBirthday)) {
          counters.datesIgnored++;
        } else {
          hasBirthday ||= kind === "birthday";
          dates.push(candidate);
        }
        break;
      }
      case "NOTE":
        if (text()) notes.push(text());
        break;
      case "ORG": {
        const value = splitUnescaped(property.raw, ";").map((part) => unescapeText(part).trim()).filter(Boolean).join(", ");
        if (value) fields.push({ label: options.orgLabel, value });
        break;
      }
      case "TITLE":
        if (text()) fields.push({ label: options.titleLabel, value: text() });
        break;
      case "CATEGORIES":
        groups.push(...splitUnescaped(property.raw, ",").map((part) => unescapeText(part).trim().slice(0, 100)).filter(Boolean));
        break;
      case "PHOTO":
      case "LOGO":
        counters.photos++;
        break;
      default:
        if (SOCIAL_NAMES.has(property.name) && text()) {
          const scheme = property.name === "IMPP" ? text().split(":")[0]! : property.name === "X-SOCIALPROFILE" ? null : property.name.slice(2).toLowerCase();
          points.push({ kind: "social", label: property.params.get("TYPE")?.[0] ?? scheme, value: text(), rank: preferenceRank(property) });
        } else if (!IGNORED_SILENTLY.has(property.name)) {
          counters.ignored++;
        }
    }
  }

  if (version && version !== "3.0" && version !== "4.0") return { unsupportedVersion: true };

  const [lastName, firstName, additional] = names;
  const personNames = { firstName: [firstName, additional].filter(Boolean).join(" ") || null, lastName: lastName || null, nickname: nicknames[0] ?? null };
  // A display name equal to what the names produce is stored as "derived", so it follows later edits of the names.
  const displayName = fn && fn !== personDisplayNameFrom(personNames) ? fn : null;

  // One primary per kind (the lowest PREF), as the people rules require.
  const primaries = new Map<string, number>();
  points.forEach((point, i) => {
    const best = primaries.get(point.kind);
    if (point.rank !== null && (best === undefined || point.rank < (points[best]!.rank ?? Infinity))) primaries.set(point.kind, i);
  });

  return {
    ...personNames,
    displayName,
    notes: notes.join("\n") || null,
    contactPoints: points.map((point, i) => ({
      kind: point.kind,
      label: point.label,
      value: point.value,
      details: point.details,
      isPrimary: primaries.get(point.kind) === i,
    })),
    fields,
    groups: uniqueIgnoringCase(groups),
    dates,
  };
}

/** Reads every card of a vCard file. */
export function readVCards(text: string, options: VCardReadOptions): VCardReadResult {
  const result: VCardReadResult = { people: [], rejected: [], noCards: false, photosSkipped: 0, propertiesIgnored: 0, datesIgnored: 0 };
  const cards = splitCards(unfold(text));
  result.noCards = cards.length === 0;
  const counters = { photos: 0, ignored: 0, datesIgnored: 0 };
  for (const card of cards) {
    if ("malformed" in card) {
      result.rejected.push({ position: card.position, reason: "malformed" });
      continue;
    }
    const candidate = cardToCandidate(card.lines, options, counters);
    if ("unsupportedVersion" in candidate) {
      result.rejected.push({ position: card.position, reason: "unsupported_version" });
      continue;
    }
    const checked = validateTransferPerson(candidate, card.position);
    if ("rejected" in checked) result.rejected.push(checked.rejected);
    else result.people.push(checked.person);
  }
  result.photosSkipped = counters.photos;
  result.propertiesIgnored = counters.ignored;
  result.datesIgnored = counters.datesIgnored;
  return result;
}
