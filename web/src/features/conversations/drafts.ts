// Unsent text per conversation, kept in memory while the app is open, so switching conversations keeps it.
const drafts = new Map<string, string>();

export const draftOf = (conversationId: string) => drafts.get(conversationId) ?? "";

export function saveDraft(conversationId: string, text: string) {
  if (text) drafts.set(conversationId, text);
  else drafts.delete(conversationId);
}

/** On sign-out: a shared computer keeps nothing. */
export const clearDrafts = () => drafts.clear();
