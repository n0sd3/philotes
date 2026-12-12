import { MESSAGE_ACK, type ConnectionCapabilities, type Message } from "@philotes/shared";

/** The server's edit window. */
export const EDIT_WINDOW_MS = 20 * 60 * 1000;

/** Not taken by the channel yet: it has only the provisional id. */
export const isLocal = (m: Pick<Message, "id">) => m.id.startsWith("local:");

/** An own send still pending this long is shown as uncertain (the server may have lost track of it). */
export const STALE_PENDING_MS = 2 * 60 * 1000;

/** Milliseconds until a pending own send counts as uncertain; null when it is not a pending own send. */
export function pendingFor(m: Pick<Message, "id" | "fromMe" | "ack" | "error" | "sentAt">, now = Date.now()): number | null {
  if (!m.fromMe || !isLocal(m) || m.ack !== MESSAGE_ACK.pending || m.error) return null;
  // shortcut: sentAt is the server's clock, compared with this device's; a skewed clock flips it early or late.
  return Math.max(0, new Date(m.sentAt).getTime() + STALE_PENDING_MS - now);
}

/** The channel may have taken it: stored as uncertain, or pending for too long. */
export const isUncertain = (m: Pick<Message, "id" | "fromMe" | "ack" | "error" | "sentAt">, now = Date.now()) =>
  m.fromMe && (!!m.error?.uncertain || pendingFor(m, now) === 0);

export type MessageActions = { reply: boolean; react: boolean; copy: boolean; edit: boolean; delete: boolean; star: boolean };

/**
 * What the per-message menu offers, mirroring the server's rules and the channel's capabilities. Without
 * capabilities (the channel's connector is not installed) only local actions remain.
 */
export function messageActions(m: Message, caps: ConnectionCapabilities | null, blocked: boolean, now = Date.now()): MessageActions {
  const live = !m.isDeleted;
  return {
    reply: live && !isLocal(m) && !blocked && caps !== null,
    react: live && !isLocal(m) && !blocked && !!caps?.reactions,
    copy: live && !!m.body,
    edit:
      live &&
      m.fromMe &&
      m.body !== null &&
      !isLocal(m) &&
      m.ack >= MESSAGE_ACK.sent &&
      now - new Date(m.sentAt).getTime() <= EDIT_WINDOW_MS &&
      !!caps?.edit,
    // A pending or uncertain send may reach the contact yet: only a certain failure is removed here alone.
    delete: live && m.fromMe && (isLocal(m) ? m.ack === MESSAGE_ACK.failed : !!caps?.delete),
    star: true,
  };
}
