// The bridge's error codes as the API answers them. Mapped by code, never by HTTP status (the bridge answers 401 for
// both a wrong token and a wrong Apple password); the bridge's `detail` is never read.
import { APPLE_DRIVE_LIMITS, type appleNotFoundKinds } from "@philotes/shared";
import { AppError, validationError } from "../lib/errors.js";
import type { BridgeError } from "./client.js";

export type NotFoundKind = (typeof appleNotFoundKinds)[number];

const app = (status: number, code: string, message: string, details?: Record<string, unknown>) => new AppError(status, code, message, details);

export const notLinked = () => app(409, "APPLE_NOT_LINKED", "No iCloud bridge is linked");
export const linkUnreadable = () => app(409, "APPLE_LINK_UNREADABLE", "The bridge's token can no longer be read: save the link again");
export const appleNotFound = (what: NotFoundKind) => app(404, "APPLE_NOT_FOUND", `The ${what} is not in the bridge's copy`, { what });
export const contractError = () => app(502, "APPLE_BRIDGE_ERROR", "The iCloud bridge answered outside the contract", { reason: "contract" });
export const unconfirmed = () => app(504, "APPLE_UNCONFIRMED", "No answer in time: the change may or may not have happened");
export const noteReadOnly = (reason: "locked" | "shared" | "in_trash") => app(409, "APPLE_NOTE_READ_ONLY", "This note cannot be changed here", { reason });
export const reminderChanged = () => app(409, "APPLE_REMINDER_CHANGED", "The reminder changed since it was read: nothing was written");

export const driveChanged = () => app(409, "APPLE_DRIVE_CHANGED", "The item changed since it was shown: nothing was written");
export const driveNameTaken = () => app(409, "APPLE_DRIVE_NAME_TAKEN", "An item with this name is already there: nothing was written");
/** The bridge's own cap on an uploaded file (and Philotes'). */
export const uploadTooLarge = (max: number) => app(413, "PAYLOAD_TOO_LARGE", "File too large", { max });

const UNAVAILABLE = new Set(["notes_busy", "apple_busy", "busy", "store_failed", "apple_error", "apple_unreachable", "apple_unavailable", "apple_timeout"]);
/** On a Drive write these come after Apple may already have acted (the bridge's deadline, its bookkeeping after Apple's answer). */
const MAY_HAVE_HAPPENED = new Set(["apple_timeout", "apple_error", "apple_unreachable", "apple_unavailable", "store_failed"]);

/** `write`: a Drive write, where the codes above mean "it may have happened" rather than "nothing changed". */
export function toAppError(error: BridgeError, what: NotFoundKind = "note", write = false): AppError {
  if (error.transport) {
    if (error.code === "outdated") return app(502, "APPLE_BRIDGE_ERROR", "The iCloud bridge lacks this route (an older version)", { reason: "outdated" });
    return app(502, "APPLE_BRIDGE_UNREACHABLE", "The iCloud bridge could not be reached", { reason: error.code });
  }
  switch (error.code) {
    case "bad_token":
      return app(409, "APPLE_BRIDGE_TOKEN_REFUSED", "The bridge refused the token");
    case "not_owner":
    case "owner_unknown":
      return app(409, "APPLE_BRIDGE_OWNED", "The bridge's Apple session belongs to another program");
    case "bad_credentials":
      return app(400, "APPLE_BAD_CREDENTIALS", "Apple refused the Apple Account or the password");
    case "account_locked":
      return app(400, "APPLE_ACCOUNT_LOCKED", "Apple locked this account");
    case "bad_code":
    case "bad_code_format":
      return app(400, "APPLE_BAD_CODE", "Wrong code");
    case "code_again":
      return app(409, "APPLE_CODE_AGAIN", "Apple wants a new code");
    case "cooling_down":
    case "rate_limited":
      return app(429, "APPLE_COOLING_DOWN", "Apple is limiting attempts: wait some minutes");
    case "repair_needed":
      return app(409, "APPLE_REPAIR_NEEDED", "Apple asks to fix the account on an Apple device");
    case "already_signed_in":
      return app(409, "APPLE_ALREADY_SIGNED_IN", "Sign out first");
    case "no_login":
      return app(409, "APPLE_NO_SIGN_IN", "No sign-in waits for a code");
    case "not_connected":
      return app(409, "APPLE_SIGNED_OUT", "No Apple session is live");
    case "paused":
      return app(409, "APPLE_PAUSED", "Apple waits for an approval on a device");
    case "not_offered":
      return app(409, "APPLE_NOT_OFFERED", "This Apple Account does not offer the service");
    case "not_synced":
      return app(409, "APPLE_NOT_SYNCED", "The bridge's first copy is not ready yet");
    case "not_found":
      return appleNotFound(what);
    case "list_not_found":
      return appleNotFound("list");
    case "bad_folder":
      return appleNotFound("folder");
    case "conflict":
      return reminderChanged();
    case "gone":
      return app(409, "APPLE_REMINDER_GONE", "This reminder was created and deleted since");
    case "shared":
      return noteReadOnly("shared");
    case "in_trash":
      return noteReadOnly("in_trash");
    case "not_in_trash":
      return app(409, "APPLE_NOTE_NOT_IN_TRASH", "The note is not in Recently Deleted");
    case "note_refused":
      return app(502, "APPLE_REFUSED", "Apple refused the change: nothing changed");
    case "note_unconfirmed":
      return unconfirmed();
    case "bad_cursor":
      return validationError("cursor", "The page cursor is stale: reload from the top");
    case "changed":
      return driveChanged();
    case "name_taken":
      return driveNameTaken();
    case "bad_name":
      return validationError("name", "iCloud does not take this name");
    case "bad_destination":
      return validationError("destination", "The item cannot go there");
    case "refused":
      return app(502, "APPLE_REFUSED", "Apple refused the change: nothing changed");
    case "unconfirmed":
      return unconfirmed();
    case "too_large":
      return uploadTooLarge(APPLE_DRIVE_LIMITS.uploadMaxBytes);
    case "unavailable":
      return app(409, "APPLE_NOT_OFFERED", "This Apple Account does not offer the service");
    case "no_thumb":
    case "no_full":
    case "no_original":
      return appleNotFound("photo");
  }
  if (write && MAY_HAVE_HAPPENED.has(error.code)) return unconfirmed();
  if (UNAVAILABLE.has(error.code)) return app(503, "APPLE_UNAVAILABLE", "Apple or the bridge could not do it now: nothing was changed");
  // Philotes validated first: the bridge disagreeing is a mismatch between the two programs.
  return contractError();
}
