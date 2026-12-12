import type { Conversation, ConnectionList, Message } from "@philotes/shared";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mockApi, renderPage } from "../../test/utils";
import ConversationsPage from "./ConversationsPage";
import { message } from "./fixtures";
import { clearDrafts } from "./drafts";
import { resetOutbox } from "./outbox";

const ID = "01900000-0000-7000-8000-0000000000c1";
const CONNECTION = "01900000-0000-7000-8000-0000000000a1";

function conversation(over: Partial<Conversation> = {}): Conversation {
  return {
    id: ID,
    connectionId: CONNECTION,
    channel: "demo",
    identity: { id: "01900000-0000-7000-8000-0000000000d1", externalId: "5511900000001", displayName: "Ana Exemplo", phone: "5511900000001", isGroup: false, avatarMediaId: null },
    person: null,
    archivedAt: null,
    blockedAt: null,
    mutedUntil: null,
    viewedAt: null,
    clearedAt: null,
    lastMessageAt: "2027-03-14T11:55:00.000Z",
    createdAt: "2027-03-01T10:00:00.000Z",
    lastMessage: { id: "m1", fromMe: false, kind: "text", body: "Oi, tudo bem?", ack: 3, isDeleted: false, sentAt: "2027-03-14T11:55:00.000Z" },
    unreadCount: 0,
    ...over,
  };
}

const CONNECTIONS: ConnectionList = {
  items: [
    {
      id: CONNECTION,
      channel: "demo",
      name: "Demo phone",
      status: "connected",
      statusDetail: null,
      enabled: true,
      config: {},
      selfExternalId: "demo-self",
      hasSecret: false,
      available: true,
      createdAt: "2027-03-01T10:00:00.000Z",
      updatedAt: "2027-03-01T10:00:00.000Z",
    },
  ],
  channels: [{ channel: "demo", capabilities: { media: true, reactions: true, edit: true, delete: true, typing: false, readReceipts: false, pairing: [] } }],
};

afterEach(() => {
  resetOutbox();
  clearDrafts();
  localStorage.clear();
});

describe("ConversationsPage list", () => {
  it("shows each conversation with its name, preview, unread count and marks", async () => {
    mockApi([
      {
        path: "/conversations",
        body: {
          items: [
            conversation({ unreadCount: 3 }),
            conversation({
              id: "01900000-0000-7000-8000-0000000000c2",
              identity: { ...conversation().identity, id: "01900000-0000-7000-8000-0000000000d2", displayName: null, phone: null, externalId: "bruno-x" },
              person: { id: "01900000-0000-7000-8000-0000000000e2", displayName: "Bruno Exemplo" },
              mutedUntil: "9999-12-31T00:00:00.000Z",
              unreadCount: 2,
              lastMessage: { id: "m2", fromMe: true, kind: "image", body: null, ack: 4, isDeleted: false, sentAt: "2027-03-13T09:00:00.000Z" },
            }),
          ],
          nextCursor: null,
        },
      },
      { path: "/connections", body: CONNECTIONS },
    ]);
    renderPage(<ConversationsPage />, "/conversations");

    const list = await screen.findByRole("list", { name: "Conversations" });
    const rows = within(list).getAllByRole("link");
    expect(rows).toHaveLength(2);
    expect(within(rows[0]!).getByText("Ana Exemplo")).toBeInTheDocument();
    expect(within(rows[0]!).getByText("Oi, tudo bem?")).toBeInTheDocument();
    expect(within(rows[0]!).getByRole("img", { name: "3 unread" })).toHaveTextContent("3");
    // The linked person's name wins; muted shows a dot instead of the count; our last message shows its ack.
    expect(within(rows[1]!).getByText("Bruno Exemplo")).toBeInTheDocument();
    expect(within(rows[1]!).getByText(/You: Photo/)).toBeInTheDocument();
    expect(within(rows[1]!).getByLabelText("2 unread")).toHaveTextContent("");
    // Announced, not just labelled: an icon with aria-label alone stays aria-hidden.
    expect(within(rows[1]!).getByRole("img", { name: "Muted" })).toBeInTheDocument();
    expect(within(rows[1]!).getByRole("img", { name: "Read" })).toBeInTheDocument();
    expect(rows[0]).toHaveAttribute("href", `/conversations/${ID}`);
  });

  it("explains the empty list", async () => {
    mockApi([
      { path: "/conversations", body: { items: [], nextCursor: null } },
      { path: "/connections", body: CONNECTIONS },
    ]);
    renderPage(<ConversationsPage />, "/conversations");
    expect(await screen.findByText("No conversations yet")).toBeInTheDocument();
  });
});

/** A fake server: the send answers with what it got, as the real one stores it. */
function fakeServer(opts: { failFirstSend?: boolean } = {}) {
  const stored: Message[] = [];
  const sends: { clientId: string; body: string }[] = [];
  let failed = false;
  let release: (() => void) | null = null;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (url === `/api/v1/conversations/${ID}`) return json(conversation());
    if (url === `/api/v1/conversations/${ID}/read`) return json(conversation());
    if (url === "/api/v1/conversations") return json({ items: [conversation()], nextCursor: null });
    if (url === "/api/v1/connections") return json(CONNECTIONS);
    if (url.startsWith(`/api/v1/conversations/${ID}/messages?`)) return json({ items: [...stored].reverse(), hasOlder: false, hasNewer: false });
    if (url === `/api/v1/conversations/${ID}/messages` && method === "POST") {
      const body = JSON.parse(String(init!.body)) as { clientId: string; body: string };
      sends.push(body);
      await gate;
      if (opts.failFirstSend && !failed) {
        failed = true;
        return json({ error: { code: "INTERNAL_ERROR", message: "boom" } }, 500);
      }
      const existing = stored.find((m) => m.clientId === body.clientId);
      if (existing) return json(existing);
      const sent = message({ id: `demo-${stored.length + 1}`, conversationId: ID, clientId: body.clientId, body: body.body, sentAt: new Date().toISOString() });
      stored.push(sent);
      return json(sent, 201);
    }
    return json({ error: { code: "NOT_FOUND", message: "not mocked" } }, 404);
  });
  vi.stubGlobal("fetch", fetchMock);
  return { sends, stored, release: () => release!() };
}

describe("ConversationsPage open conversation", () => {
  it("sends with a clientId: pending at once, then the stored message", async () => {
    const server = fakeServer();
    const user = userEvent.setup();
    renderPage(<ConversationsPage />, "/conversations/:id", `/conversations/${ID}`);

    expect(await screen.findByRole("heading", { name: "Ana Exemplo" })).toBeInTheDocument();
    const box = await screen.findByRole("textbox", { name: "Message" });
    await user.type(box, "Bom dia{Enter}");

    // Shown before the server answers, marked pending.
    const messages = screen.getByRole("list", { name: "Messages" });
    expect(within(messages).getByText("Bom dia")).toBeInTheDocument();
    expect(within(messages).getByRole("img", { name: "Pending" })).toBeInTheDocument();
    expect(box).toHaveValue("");

    server.release();
    await waitFor(() => expect(within(messages).getByRole("img", { name: "Sent" })).toBeInTheDocument());
    expect(within(messages).getAllByText("Bom dia")).toHaveLength(1);
    expect(server.sends).toHaveLength(1);
    expect(server.sends[0]!.clientId).toMatch(/^[A-Za-z0-9_.:-]{1,64}$/);
  });

  it("chooses a clientId without randomUUID too (plain-HTTP address, not a secure context)", async () => {
    Object.defineProperty(crypto, "randomUUID", { value: undefined, configurable: true });
    try {
      const server = fakeServer();
      server.release();
      const user = userEvent.setup();
      renderPage(<ConversationsPage />, "/conversations/:id", `/conversations/${ID}`);
      await user.type(await screen.findByRole("textbox", { name: "Message" }), "Oi{Enter}");
      await waitFor(() => expect(server.sends).toHaveLength(1));
      expect(server.sends[0]!.clientId).toMatch(/^[0-9a-f]{32}$/);
    } finally {
      delete (crypto as { randomUUID?: unknown }).randomUUID;
    }
  });

  it("a send without an answer fails with retry, and the retry reuses the clientId", async () => {
    const server = fakeServer({ failFirstSend: true });
    server.release();
    const user = userEvent.setup();
    renderPage(<ConversationsPage />, "/conversations/:id", `/conversations/${ID}`);

    await user.type(await screen.findByRole("textbox", { name: "Message" }), "Tudo certo?{Enter}");
    const messages = screen.getByRole("list", { name: "Messages" });
    expect(await within(messages).findByText("Not sent")).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem("ph.outbox")!)).toEqual([expect.objectContaining({ body: "Tudo certo?", state: "failed" })]);

    await user.click(within(messages).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(within(messages).getByRole("img", { name: "Sent" })).toBeInTheDocument());
    expect(server.sends.map((s) => s.clientId)).toEqual([server.sends[0]!.clientId, server.sends[0]!.clientId]);
    expect(server.stored).toHaveLength(1);
    expect(within(messages).getAllByText("Tudo certo?")).toHaveLength(1);
    expect(JSON.parse(localStorage.getItem("ph.outbox")!)).toEqual([]);
  });
});

const ID2 = "01900000-0000-7000-8000-0000000000c2";
const json = (body: unknown, status = 200) =>
  new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** A server with fixed messages; `over` answers first when it returns a response. */
function stubServer(messages: Message[], over: (method: string, url: string) => Response | undefined = () => undefined) {
  const calls: string[] = [];
  const second = conversation({ id: ID2, identity: { ...conversation().identity, id: "01900000-0000-7000-8000-0000000000d2", displayName: "Bruno Exemplo" } });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      calls.push(`${method} ${url}`);
      const answer = over(method, url);
      if (answer) return answer;
      if (url === `/api/v1/conversations/${ID}`) return json(conversation());
      if (url === `/api/v1/conversations/${ID2}`) return json(second);
      if (url.endsWith("/read")) return json(conversation());
      if (url === "/api/v1/conversations") return json({ items: [conversation(), second], nextCursor: null });
      if (url === "/api/v1/connections") return json(CONNECTIONS);
      if (url.includes("/messages?")) return json({ items: [...messages].reverse(), hasOlder: false, hasNewer: false });
      return json({ error: { code: "NOT_FOUND", message: "not mocked" } }, 404);
    }),
  );
  return calls;
}

const open = (url = `/conversations/${ID}`) => renderPage(<ConversationsPage />, "/conversations/:id", url);

describe("ConversationsPage reading", () => {
  it("a quote whose message was never stored keeps the latest messages and says so", async () => {
    stubServer([message({ id: "wa-1", conversationId: ID, fromMe: false, body: "Respondendo", quotedId: "wa-gone" })], (_, url) =>
      url.includes("around=wa-gone") ? json({ error: { code: "NOT_FOUND", message: "gone" } }, 404) : undefined,
    );
    open();
    await userEvent.click(await screen.findByRole("button", { name: "Go to the quoted message" }));
    expect(await screen.findByText("That message is not stored here, so it cannot be shown.")).toBeInTheDocument();
    expect(screen.getByText("Respondendo")).toBeInTheDocument();
  });

  it("the highlight of a jump goes away by itself", async () => {
    stubServer([message({ id: "wa-1", conversationId: ID, fromMe: false, body: "Achei" })]);
    open(`/conversations/${ID}?message=wa-1`);
    await waitFor(() => expect(document.querySelector('[data-message-id="wa-1"]')).toHaveAttribute("data-highlighted", "true"));
    await waitFor(() => expect(document.querySelector('[data-message-id="wa-1"]')).not.toHaveAttribute("data-highlighted"), { timeout: 3500 });
  });

  it("a failed refetch keeps the messages on screen, with a retry", async () => {
    let fail = false;
    stubServer([message({ id: "wa-1", conversationId: ID, fromMe: false, body: "Ainda aqui" })], (_, url) =>
      fail && url.includes("/messages?") ? json({ error: { code: "INTERNAL_ERROR", message: "boom" } }, 500) : undefined,
    );
    const { queryClient } = open();
    expect(await screen.findByText("Ainda aqui")).toBeInTheDocument();
    fail = true;
    await act(() => queryClient.invalidateQueries({ queryKey: ["conversations", "messages", ID] }));
    expect(await screen.findByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(screen.getByText("Ainda aqui")).toBeInTheDocument();
  });

  it("marks read only while the window has focus", async () => {
    const hasFocus = vi.spyOn(document, "hasFocus").mockReturnValue(false);
    try {
      const calls = stubServer([message({ id: "wa-1", conversationId: ID, fromMe: false, body: "Novidade" })]);
      open();
      expect(await screen.findByText("Novidade")).toBeInTheDocument();
      expect(calls).not.toContain(`POST /api/v1/conversations/${ID}/read`);
      hasFocus.mockReturnValue(true);
      fireEvent(window, new Event("focus"));
      await waitFor(() => expect(calls).toContain(`POST /api/v1/conversations/${ID}/read`));
    } finally {
      hasFocus.mockRestore();
    }
  });
});

describe("ConversationsPage composing", () => {
  it("a refused edit keeps the rewritten text", async () => {
    stubServer([message({ id: "wa-5", conversationId: ID, body: "Hello", sentAt: new Date().toISOString() })], (method) =>
      method === "PATCH" ? json({ error: { code: "EDIT_WINDOW_EXPIRED", message: "late" } }, 409) : undefined,
    );
    const user = userEvent.setup();
    open();
    await user.click(await screen.findByRole("button", { name: "Message options" }));
    await user.click(screen.getByRole("menuitem", { name: "Edit" }));
    const box = screen.getByRole("textbox", { name: "Message" });
    await waitFor(() => expect(box).toHaveValue("Hello"));
    await user.clear(box);
    await user.type(box, "Hello again{Enter}");
    expect(await screen.findByText("Messages can be edited for 20 minutes only.")).toBeInTheDocument();
    expect(box).toHaveValue("Hello again");
  });

  it("keeps the unsent draft of each conversation when switching", async () => {
    stubServer([]);
    const user = userEvent.setup();
    const { router } = open();
    await user.type(await screen.findByRole("textbox", { name: "Message" }), "rascunho");
    await act(() => router.navigate(`/conversations/${ID2}`));
    expect(await screen.findByRole("heading", { name: "Bruno Exemplo" })).toBeInTheDocument();
    expect(await screen.findByRole("textbox", { name: "Message" })).toHaveValue("");
    await act(() => router.navigate(`/conversations/${ID}`));
    expect(await screen.findByRole("heading", { name: "Ana Exemplo" })).toBeInTheDocument();
    expect(await screen.findByRole("textbox", { name: "Message" })).toHaveValue("rascunho");
  });

  it("the drop overlay goes away when the drag leaves from over a child", async () => {
    stubServer([]);
    open();
    const box = await screen.findByRole("textbox", { name: "Message" });
    fireEvent.dragOver(box, { dataTransfer: { types: ["Files"], files: [] } });
    expect(screen.getByText("Drop the files to send them")).toBeInTheDocument();
    fireEvent.dragLeave(box, { relatedTarget: null });
    expect(screen.queryByText("Drop the files to send them")).not.toBeInTheDocument();
  });

  it("refuses a text longer than the server accepts", async () => {
    stubServer([]);
    open();
    const box = await screen.findByRole("textbox", { name: "Message" });
    fireEvent.change(box, { target: { value: "a".repeat(65_537) } });
    expect(screen.getByText("This text is too long to send (65,536 characters at most).")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  });
});
