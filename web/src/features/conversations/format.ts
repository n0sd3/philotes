import type { Conversation, Message, MessageKind } from "@philotes/shared";
import type { TFunction } from "i18next";
import { todayIn } from "../dates/format";

type Named = Pick<Conversation, "identity" | "person">;

/** The linked person's name, else what the channel calls the contact, else the phone or the channel id. */
export const conversationName = (c: Named) => c.person?.displayName ?? c.identity.displayName ?? c.identity.phone ?? c.identity.externalId;

const KIND_LABELS: Partial<Record<MessageKind, string>> = {
  image: "conversations.kind.image",
  video: "conversations.kind.video",
  audio: "conversations.kind.audio",
  document: "conversations.kind.document",
  sticker: "conversations.kind.sticker",
  location: "conversations.kind.location",
  contact: "conversations.kind.contact",
  unsupported: "conversations.kind.unsupported",
};

/** One line describing a message: its text, or the kind of content when there is no text. */
export function messagePreview(t: TFunction, m: Pick<Message, "kind" | "body" | "isDeleted">): string {
  if (m.isDeleted) return t("conversations.message.deleted");
  if (m.kind === "contact") return t("conversations.kind.contact");
  const label = KIND_LABELS[m.kind];
  const text = m.body?.trim();
  if (label && text) return `${t(label)}: ${text}`;
  return text || (label ? t(label) : "");
}

/** Day of an instant in the account timezone, `YYYY-MM-DD`. */
export const dayOf = (iso: string, timeZone: string | undefined) => todayIn(timeZone, new Date(iso));

/** List time: the hour today, the date otherwise. */
export function listTime(iso: string, locale: string, timeZone: string | undefined, now = new Date()): string {
  const sameDay = dayOf(iso, timeZone) === todayIn(timeZone, now);
  return new Intl.DateTimeFormat(locale, { timeZone, ...(sameDay ? { timeStyle: "short" } : { dateStyle: "short" }) }).format(new Date(iso));
}

export const messageTime = (iso: string, locale: string, timeZone: string | undefined) =>
  new Intl.DateTimeFormat(locale, { timeZone, timeStyle: "short" }).format(new Date(iso));

/** "Today", "Yesterday" or the full date, for the day separators. */
export function dayLabel(t: TFunction, day: string, locale: string, timeZone: string | undefined, now = new Date()): string {
  const today = todayIn(timeZone, now);
  const yesterday = todayIn(timeZone, new Date(now.getTime() - 86_400_000));
  if (day === today) return t("conversations.day.today");
  if (day === yesterday) return t("conversations.day.yesterday");
  return new Intl.DateTimeFormat(locale, { timeZone: "UTC", dateStyle: "long" }).format(new Date(`${day}T00:00:00Z`));
}

export function fileSize(bytes: number, locale: string): string {
  const units = ["B", "kB", "MB", "GB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit++;
  }
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: unit === 0 ? 0 : 1 }).format(value)} ${units[unit]}`;
}

/** Muted until a future instant. */
export const isMuted = (c: Pick<Conversation, "mutedUntil">, now = Date.now()) => !!c.mutedUntil && new Date(c.mutedUntil).getTime() > now;

/** "Mute" without an end, as the API suggests: a far date. */
export const MUTED_FOREVER = "9999-12-31T00:00:00.000Z";

/** Name and phones of a vCard body (contact messages carry the card as their text). */
export function parseVCard(body: string | null): { name: string | null; phones: string[] } | null {
  if (!body || !/BEGIN:VCARD/i.test(body)) return null;
  const lines = body.replace(/\r?\n[ \t]/g, "").split(/\r?\n/);
  const value = (line: string) => line.slice(line.indexOf(":") + 1).trim();
  const name = lines.find((l) => /^FN[:;]/i.test(l));
  return { name: name ? value(name) : null, phones: lines.filter((l) => /^(item\d+\.)?TEL[:;]/i.test(l)).map(value).filter(Boolean) };
}

/** "lat,lng" on the last line of a location body (after the place's name and address), or at its start. */
export function parseLocation(body: string | null): { lat: number; lng: number } | null {
  const point = "(-?\\d{1,2}(?:\\.\\d+)?)\\s*,\\s*(-?\\d{1,3}(?:\\.\\d+)?)";
  const match = new RegExp(`(?:^|\\n)\\s*${point}\\s*$`).exec(body ?? "") ?? new RegExp(`^\\s*${point}`).exec(body ?? "");
  if (!match) return null;
  const lat = Number(match[1]);
  const lng = Number(match[2]);
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
}
