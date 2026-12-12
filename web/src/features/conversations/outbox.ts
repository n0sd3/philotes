// Sends that the server has not answered yet. Each has a clientId chosen here; the server stores a clientId once
// and answers a repeat with the stored message, so re-posting the same clientId can never send twice. Once the
// server answered, the message lives in the server's list (failed and uncertain sends included) and leaves the outbox.
import type { Message } from "@philotes/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { ApiError } from "../../api/client";
import { conversationKeys, sendMedia, sendText } from "./api";

export type OutboxItem = {
  clientId: string;
  conversationId: string;
  createdAt: string;
  body: string;
  quotedId?: string;
  /** Media sends live in memory only; a reload keeps text sends. */
  file?: File;
  state: "sending" | "failed";
  /** Error code of the last attempt. */
  error?: string;
};

const STORAGE_KEY = "ph.outbox";
/** Error code of a send found in storage too old to post again by itself. */
export const STALE = "STALE";
/** A stored send older than this is never re-posted automatically: the owner may have written it again meanwhile. */
const RESUME_MAX_MS = 10 * 60 * 1000;

function load(): OutboxItem[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
    return Array.isArray(value) ? (value as OutboxItem[]) : [];
  } catch {
    return [];
  }
}

/**
 * Sends found in storage: recent ones still waiting for an answer are re-posted once their conversation opens
 * (`resumable`); older ones wait as failed for the owner's "send again" or "discard".
 */
export function restore(stored: OutboxItem[], now = Date.now()): { items: OutboxItem[]; resumable: string[] } {
  const fresh = (i: OutboxItem) => now - new Date(i.createdAt).getTime() <= RESUME_MAX_MS;
  return {
    items: stored.map((i): OutboxItem => (i.state === "sending" && !fresh(i) ? { ...i, state: "failed", error: STALE } : i)),
    resumable: stored.filter((i) => i.state === "sending" && fresh(i)).map((i) => i.clientId),
  };
}

const restored = restore(load());
let items: OutboxItem[] = restored.items;
const resumable = new Set(restored.resumable);
const inFlight = new Set<string>();
const listeners = new Set<() => void>();

function commit(next: OutboxItem[]) {
  items = next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(items.filter((i) => !i.file)));
  } catch {
    // Storage full or disabled: the outbox still works for this page.
  }
  listeners.forEach((listener) => listener());
}

const patch = (clientId: string, change: Partial<OutboxItem>) => commit(items.map((i) => (i.clientId === clientId ? { ...i, ...change } : i)));
const remove = (clientId: string) => commit(items.filter((i) => i.clientId !== clientId));

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** Posts an item (again) with its own clientId; `accepted` runs once the server stored it, before it leaves the outbox. */
async function deliver(item: OutboxItem, accepted: (message: Message) => Promise<unknown>) {
  if (inFlight.has(item.clientId)) return;
  inFlight.add(item.clientId);
  patch(item.clientId, { state: "sending", error: undefined });
  try {
    const input = { clientId: item.clientId, quotedId: item.quotedId };
    const message = item.file
      ? await sendMedia(item.conversationId, { ...input, file: item.file, caption: item.body || undefined })
      : await sendText(item.conversationId, { ...input, body: item.body });
    await accepted(message);
    remove(item.clientId);
  } catch (error) {
    patch(item.clientId, { state: "failed", error: error instanceof ApiError ? error.code : "UNKNOWN" });
  } finally {
    inFlight.delete(item.clientId);
  }
}

// randomUUID exists only in secure contexts (HTTPS, localhost); a plain-HTTP LAN install still has getRandomValues.
export const newClientId = () =>
  crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");

/** The outbox of one conversation and its actions. */
export function useOutbox(conversationId: string) {
  const queryClient = useQueryClient();
  const all = useSyncExternalStore(subscribe, () => items);
  const mine = all.filter((i) => i.conversationId === conversationId);

  const accepted = useCallback(
    () => queryClient.invalidateQueries({ queryKey: conversationKeys.messages(conversationId) }),
    [queryClient, conversationId],
  );

  useEffect(() => {
    for (const item of items) {
      if (item.conversationId === conversationId && resumable.delete(item.clientId)) void deliver(item, accepted);
    }
  }, [conversationId, accepted]);

  const send = useCallback(
    (draft: { body: string; quotedId?: string; file?: File }) => {
      const item: OutboxItem = { ...draft, clientId: newClientId(), conversationId, createdAt: new Date().toISOString(), state: "sending" };
      commit([...items, item]);
      void deliver(item, accepted);
    },
    [conversationId, accepted],
  );

  /** Same clientId: the server either stores it now or answers with what it already stored. */
  const retry = useCallback(
    (clientId: string) => {
      const item = items.find((i) => i.clientId === clientId);
      if (item) void deliver(item, accepted);
    },
    [accepted],
  );

  return { items: mine, send, retry, discard: remove };
}

/** Forgets every item and its stored text: on sign-out (a shared computer keeps nothing) and in tests. */
export function resetOutbox() {
  resumable.clear();
  inFlight.clear();
  commit([]);
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Storage disabled: nothing was kept.
  }
}
