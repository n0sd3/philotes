// In-process event bus behind GET /api/v1/events. Events carry ids only (never names or message bodies).
import type { AppEvent } from "@philotes/shared";

type Listener = (event: AppEvent) => void;
const listeners = new Set<Listener>();

export function publish(event: AppEvent): void {
  for (const listener of listeners) listener(event);
}

/** Returns the function that unsubscribes. */
export function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
