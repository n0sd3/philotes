// The bridge's reminder ids carry a slash (`Reminder/<UUID>`): Philotes puts them in its own paths as base64url.
import { appleReminderIdSchema } from "@philotes/shared";
import { notFound } from "../lib/errors.js";
import { appleNotFound } from "./errors.js";

/** An id the bridge can take back: 1 to 128 characters, no control character and no comma (its batch query). */
export const isBridgeId = (id: string) => id.length > 0 && id.length <= 128 && ![...id].some((c) => c === "," || c.charCodeAt(0) < 0x20 || c.charCodeAt(0) === 0x7f);

export const toReminderId = (bridgeId: string) => Buffer.from(bridgeId, "utf8").toString("base64url");

/** The bridge id of a route's `:id`: a malformed one is 404 NOT_FOUND, one that decodes to no usable id 404 APPLE_NOT_FOUND. */
export function fromReminderId(id: string): string {
  if (!appleReminderIdSchema.safeParse(id).success) throw notFound("Reminder");
  const bytes = Buffer.from(id, "base64url");
  const decoded = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  // Only the canonical form: a second spelling of the same bytes, or invalid UTF-8, is not an id we gave.
  if (toReminderId(decoded) !== id || !isBridgeId(decoded)) throw appleNotFound("reminder");
  return decoded;
}
