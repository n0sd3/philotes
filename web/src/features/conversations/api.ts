import {
  type Conversation,
  type ConversationPage,
  type ConversationSearchResult,
  type ConversationStartInput,
  type ConversationUnread,
  type ConversationUpdateInput,
  type Message,
  type MessagePage,
} from "@philotes/shared";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, toQuery } from "../../api/client";

export const conversationKeys = {
  all: ["conversations"] as const,
  list: (params: { q?: string; archived: boolean }) => ["conversations", "list", params] as const,
  search: (q: string) => ["conversations", "search", q] as const,
  unread: ["conversations", "unread"] as const,
  detail: (id: string) => ["conversations", "detail", id] as const,
  messages: (id: string) => ["conversations", "messages", id] as const,
  around: (id: string, around: string) => ["conversations", "messages", id, "around", around] as const,
  find: (id: string, q: string) => ["conversations", "messages", id, "find", q] as const,
  person: (personId: string) => ["conversations", "person", personId] as const,
};

export const MESSAGE_PAGE = 50;
/** The server's own minimum for a text search inside messages. */
export const SEARCH_MIN = 3;

/** Message ids are channel ids (`local:<clientId>` before the channel answers): always encoded in a path. */
export const messagePath = (conversationId: string, messageId: string) =>
  `/conversations/${conversationId}/messages/${encodeURIComponent(messageId)}`;

export function useConversationList(params: { q?: string; archived: boolean }) {
  return useInfiniteQuery({
    queryKey: conversationKeys.list(params),
    queryFn: ({ pageParam }) =>
      api.get<ConversationPage>(`/conversations${toQuery({ q: params.q, archived: params.archived || undefined, cursor: pageParam })}`),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}

/** Messages across every conversation; the server asks for at least three characters. */
export function useMessageSearch(q: string) {
  return useQuery({
    queryKey: conversationKeys.search(q),
    queryFn: () => api.get<ConversationSearchResult>(`/conversations/search${toQuery({ q })}`),
    enabled: q.length >= SEARCH_MIN,
  });
}

export function useUnread() {
  return useQuery({ queryKey: conversationKeys.unread, queryFn: () => api.get<ConversationUnread>("/conversations/unread") });
}

export function useConversation(id: string) {
  return useQuery({ queryKey: conversationKeys.detail(id), queryFn: () => api.get<Conversation>(`/conversations/${id}`) });
}

/** The latest messages, then older pages (keyset on the oldest id loaded). Pages arrive newest first. */
export function useMessages(id: string, enabled: boolean) {
  return useInfiniteQuery({
    queryKey: conversationKeys.messages(id),
    queryFn: ({ pageParam }) =>
      api.get<MessagePage>(`/conversations/${id}/messages${toQuery({ before: pageParam, limit: MESSAGE_PAGE })}`),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.hasOlder ? last.items.at(-1)?.id : undefined),
    enabled,
  });
}

/** A window centred on one message (a quote or a search hit far from the latest page); older pages as above. */
export function useMessagesAround(id: string, around: string | null) {
  return useInfiniteQuery({
    queryKey: conversationKeys.around(id, around ?? ""),
    queryFn: ({ pageParam }) =>
      api.get<MessagePage>(
        `/conversations/${id}/messages${toQuery(pageParam ? { before: pageParam, limit: MESSAGE_PAGE } : { around: around!, limit: MESSAGE_PAGE })}`,
      ),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.hasOlder ? last.items.at(-1)?.id : undefined),
    enabled: around !== null,
  });
}

/** Search inside one conversation. */
export function useFindInConversation(id: string, q: string) {
  return useQuery({
    queryKey: conversationKeys.find(id, q),
    queryFn: () => api.get<MessagePage>(`/conversations/${id}/messages${toQuery({ q, limit: MESSAGE_PAGE })}`),
    enabled: q.length >= SEARCH_MIN,
  });
}

/** Conversations linked to one person, archived ones included. */
export function usePersonConversations(personId: string) {
  return useQuery({
    queryKey: conversationKeys.person(personId),
    queryFn: async () => (await api.get<ConversationPage>(`/conversations${toQuery({ personId, limit: 200 })}`)).items,
  });
}

function useInvalidateConversations() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: conversationKeys.all });
}

export function useUpdateConversation(id: string) {
  const invalidate = useInvalidateConversations();
  return useMutation({
    mutationFn: (input: ConversationUpdateInput) => api.patch<Conversation>(`/conversations/${id}`, input),
    onSuccess: invalidate,
  });
}

export function useMarkRead(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<Conversation>(`/conversations/${id}/read`),
    onSuccess: (conversation) => {
      queryClient.setQueryData(conversationKeys.detail(id), conversation);
      void queryClient.invalidateQueries({ queryKey: ["conversations", "list"] });
      void queryClient.invalidateQueries({ queryKey: conversationKeys.unread });
    },
  });
}

export function useLinkPerson(id: string) {
  const invalidate = useInvalidateConversations();
  return useMutation({
    mutationFn: (personId: string | null) =>
      personId ? api.put<Conversation>(`/conversations/${id}/person`, { personId }) : api.delete<Conversation>(`/conversations/${id}/person`),
    onSuccess: invalidate,
  });
}

export function useStartConversation() {
  const invalidate = useInvalidateConversations();
  return useMutation({
    mutationFn: (input: ConversationStartInput) => api.post<Conversation>("/conversations/start", input),
    onSuccess: invalidate,
  });
}

/** Edit, delete, react and star: each answers with the message (delete with nothing); the list refetches. */
export function useMessageAction(conversationId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (action: MessageAction) => {
      const path = messagePath(conversationId, action.messageId);
      switch (action.type) {
        case "edit":
          return api.patch<Message>(path, { body: action.body });
        case "delete":
          return api.delete(path);
        case "react":
          return api.put<Message>(`${path}/reaction`, { emoji: action.emoji });
        case "star":
          return api.put<Message>(`${path}/star`, { starred: action.starred });
      }
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: conversationKeys.messages(conversationId) }),
  });
}

export type MessageAction =
  | { type: "edit"; messageId: string; body: string }
  | { type: "delete"; messageId: string }
  | { type: "react"; messageId: string; emoji: string }
  | { type: "star"; messageId: string; starred: boolean };

export function sendText(conversationId: string, input: { clientId: string; body: string; quotedId?: string }) {
  return api.post<Message>(`/conversations/${conversationId}/messages`, input);
}

/** Multipart upload: the server reads the text fields first, so they go before the single file part. */
export function sendMedia(conversationId: string, input: { clientId: string; file: File; caption?: string; quotedId?: string }) {
  const form = new FormData();
  form.append("clientId", input.clientId);
  if (input.caption) form.append("caption", input.caption);
  if (input.quotedId) form.append("quotedId", input.quotedId);
  form.append("file", input.file, input.file.name);
  return api.post<Message>(`/conversations/${conversationId}/messages/media`, form);
}

export const mediaUrl = (mediaId: string) => `/api/v1/media/${mediaId}`;
