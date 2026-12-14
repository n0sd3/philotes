import { eventSchema, type AppEvent } from "@philotes/shared";
import { useQueryClient, type QueryKey } from "@tanstack/react-query";
import { useEffect } from "react";

/** Query prefixes to refetch for one server event (events carry ids only). */
export function invalidationsFor(event: AppEvent): QueryKey[] {
  switch (event.type) {
    case "message":
      return [
        ["conversations", "messages", event.conversationId],
        ["conversations", "detail", event.conversationId],
        ["conversations", "list"],
        ["conversations", "unread"],
        ["conversations", "search"],
        ["conversations", "person"],
      ];
    case "conversation":
      return [["conversations", "detail", event.id], ["conversations", "list"], ["conversations", "unread"], ["conversations", "person"]];
    case "connection":
      return [["connections"]];
    case "mail":
      return [["mail", "accounts"], ["mail", "folders", event.accountId], ["mail", "list", event.accountId], ["mail", "unread"], ["mail", "person"]];
    case "component":
      return [["components"], ["ai"]];
  }
}

/** After a reconnect anything may have changed meanwhile. */
export const RECONNECT_INVALIDATIONS: QueryKey[] = [["conversations"], ["connections"], ["mail"], ["components"], ["ai"]];

const RETRY_MS = 10_000;

/** The app's single event stream. EventSource reconnects by itself after a network drop; a refused stream is retried later. */
export function useRealtimeEvents() {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (typeof EventSource === "undefined") return;
    let source: EventSource | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let opened = false;
    const invalidate = (keys: QueryKey[]) => keys.forEach((queryKey) => void queryClient.invalidateQueries({ queryKey }));

    const connect = () => {
      source = new EventSource("/api/v1/events");
      source.onopen = () => {
        if (opened) invalidate(RECONNECT_INVALIDATIONS);
        opened = true;
      };
      source.onmessage = (message: MessageEvent<string>) => {
        let data: unknown;
        try {
          data = JSON.parse(message.data);
        } catch {
          return;
        }
        const event = eventSchema.safeParse(data);
        if (event.success) invalidate(invalidationsFor(event.data));
      };
      source.onerror = () => {
        if (source?.readyState !== EventSource.CLOSED) return;
        source.close();
        retry = setTimeout(connect, RETRY_MS);
      };
    };
    connect();
    return () => {
      clearTimeout(retry);
      source?.close();
    };
  }, [queryClient]);
}
