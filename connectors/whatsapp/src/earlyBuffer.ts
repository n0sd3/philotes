// Events the library emits before the session's handlers are ready (offline messages are re-delivered right
// after login). The library's own event buffer is disabled in this fork and its emitter does not replay to late
// listeners, so without this they are lost. Attach right after creating the socket, before any await.

export const BUFFERED_EVENTS = [
  "messages.upsert",
  "messaging-history.set",
  "messages.update",
  "message-receipt.update",
  "contacts.upsert",
  "contacts.update",
  "chats.phoneNumberShare",
  "groups.update",
  "call",
] as const;

/** Above this something is stuck; growing without end would only trade lost messages for lost memory. */
export const BUFFER_LIMIT = 5000;

type Handler = (data: never) => unknown;
export interface EventSource {
  on(event: string, listener: (data: never) => unknown): unknown;
  off(event: string, listener: (data: never) => unknown): unknown;
}

export interface EarlyBuffer {
  /** Registers the real handlers and replays what arrived before them, in order, once. Returns how many were dropped. */
  takeOver(handlers: Partial<Record<(typeof BUFFERED_EVENTS)[number], Handler>>): number;
}

export function attachEarlyBuffer(ev: EventSource): EarlyBuffer {
  const events: Array<{ event: string; data: never }> = [];
  let dropped = 0;
  const listeners = new Map<string, Handler>();
  for (const event of BUFFERED_EVENTS) {
    const listener: Handler = (data) => {
      if (events.length >= BUFFER_LIMIT) dropped++;
      else events.push({ event, data });
    };
    listeners.set(event, listener);
    ev.on(event, listener);
  }
  let taken = false;
  return {
    takeOver(handlers) {
      if (taken) throw new Error("early buffer already taken over");
      taken = true;
      // All synchronous: no event can arrive between registering a handler and removing the buffer listener.
      for (const [event, listener] of listeners) ev.off(event, listener);
      const table = handlers as Record<string, Handler | undefined>;
      for (const [event, handler] of Object.entries(table)) if (handler) ev.on(event, handler);
      for (const { event, data } of events) table[event]?.(data);
      events.length = 0;
      return dropped;
    },
  };
}
