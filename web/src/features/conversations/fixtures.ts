// Test data shared by the conversation tests.
import type { Message } from "@philotes/shared";

export function message(over: Partial<Message> = {}): Message {
  return {
    id: "wa-1",
    conversationId: "01900000-0000-7000-8000-000000000001",
    clientId: null,
    fromMe: true,
    author: null,
    kind: "text",
    body: "Hello",
    ack: 2,
    quotedId: null,
    media: null,
    isEdited: false,
    isDeleted: false,
    isForwarded: false,
    isStarred: false,
    sentAt: "2027-03-14T11:55:00.000Z",
    error: null,
    reactions: [],
    edits: [],
    ...over,
  };
}
