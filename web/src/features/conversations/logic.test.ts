import type { ConnectionCapabilities } from "@philotes/shared";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { invalidationsFor, RECONNECT_INVALIDATIONS } from "./events";
import { message } from "./fixtures";
import { parseLocation, parseVCard } from "./format";
import { renderMarkup } from "./markup";
import { isUncertain, messageActions } from "./messageActions";
import { resetOutbox, restore, STALE, type OutboxItem } from "./outbox";

const CAPS: ConnectionCapabilities = { media: true, reactions: true, edit: true, delete: true, typing: false, readReceipts: false, pairing: [] };
const NOW = Date.parse("2027-03-14T12:00:00Z");

/** Flattens rendered nodes to "<tag>text</tag>" for assertions. */
function flat(nodes: ReactNode): string {
  if (Array.isArray(nodes)) return nodes.map(flat).join("");
  if (typeof nodes === "string" || typeof nodes === "number") return String(nodes);
  if (isValidElement(nodes)) {
    const el = nodes as ReactElement<{ children?: ReactNode; component?: string; href?: string }>;
    const tag = typeof el.type === "string" ? el.type : (el.props.component ?? (el.props.href ? "a" : "x"));
    return `<${tag}>${flat(el.props.children)}</${tag}>`;
  }
  return "";
}

describe("renderMarkup", () => {
  it("formats WhatsApp markers and leaves arithmetic alone", () => {
    expect(flat(renderMarkup("*bold* _it_ ~gone~ `x`"))).toBe("<strong>bold</strong> <em>it</em> <s>gone</s> <code>x</code>");
    expect(flat(renderMarkup("2*3*4"))).toBe("2*3*4");
    expect(flat(renderMarkup("*bold _both_*"))).toBe("<strong>bold <em>both</em></strong>");
  });

  it("links web addresses without the trailing punctuation and keeps line breaks", () => {
    const nodes = renderMarkup("see https://example.com/a?b=1.\nbye");
    expect(flat(nodes)).toBe("see <a>https://example.com/a?b=1</a>.\nbye");
    const link = (nodes as ReactElement<{ href: string; rel: string }>[]).find((n) => isValidElement(n))!;
    expect(link.props.href).toBe("https://example.com/a?b=1");
    expect(link.props.rel).toBe("noopener noreferrer");
  });

  it("keeps a monospace block verbatim", () => {
    expect(flat(renderMarkup("```*not bold*```"))).toBe("<code>*not bold*</code>");
  });

  it("stays fast and shallow on a hostile 60 000 character line", () => {
    const hostile = [
      ...["*", "_", "~", "`"].map((m) => ` ${m}a`.repeat(20_000)),
      "*a* ".repeat(15_000),
      "*".repeat(30_000) + "a" + "*".repeat(30_000),
      "_*~".repeat(10_000) + "a" + "~*_".repeat(10_000),
    ];
    for (const line of hostile) {
      const started = performance.now();
      renderMarkup(line);
      expect(performance.now() - started).toBeLessThan(1000);
    }
    expect(flat(renderMarkup("*a* ".repeat(3)))).toBe("<strong>a</strong> <strong>a</strong> <strong>a</strong> ");
  });
});

describe("messageActions", () => {
  it("offers everything for a recent own message on a capable channel", () => {
    expect(messageActions(message(), CAPS, false, NOW)).toEqual({ reply: true, react: true, copy: true, edit: true, delete: true, star: true });
  });

  it("follows the channel's capabilities", () => {
    const actions = messageActions(message(), { ...CAPS, reactions: false, edit: false, delete: false }, false, NOW);
    expect(actions).toMatchObject({ react: false, edit: false, delete: false, reply: true, star: true });
  });

  it("without the channel's connector only local actions remain", () => {
    expect(messageActions(message(), null, false, NOW)).toEqual({ reply: false, react: false, copy: true, edit: false, delete: false, star: true });
  });

  it("edits only within 20 minutes, own and taken by the channel", () => {
    expect(messageActions(message({ sentAt: "2027-03-14T11:39:00.000Z" }), CAPS, false, NOW).edit).toBe(false);
    expect(messageActions(message({ fromMe: false }), CAPS, false, NOW)).toMatchObject({ edit: false, delete: false, reply: true });
    expect(messageActions(message({ ack: 0 }), CAPS, false, NOW).edit).toBe(false);
  });

  it("a message the channel never took can only be deleted here", () => {
    const local = messageActions(message({ id: "local:abc", ack: -1 }), { ...CAPS, delete: false }, false, NOW);
    expect(local).toMatchObject({ reply: false, react: false, edit: false, delete: true });
  });

  it("a send that is pending or uncertain cannot be deleted: it may still reach the contact", () => {
    expect(messageActions(message({ id: "local:abc", ack: 0 }), CAPS, false, NOW).delete).toBe(false);
    expect(messageActions(message({ id: "local:abc", ack: 0, error: { message: "timeout", uncertain: true } }), CAPS, false, NOW).delete).toBe(false);
  });

  it("an own send still pending after two minutes counts as uncertain", () => {
    const pending = message({ id: "local:abc", ack: 0, sentAt: "2027-03-14T11:58:30.000Z" });
    expect(isUncertain(pending, NOW)).toBe(false);
    expect(isUncertain({ ...pending, sentAt: "2027-03-14T11:57:59.000Z" }, NOW)).toBe(true);
    expect(isUncertain(message({ ack: 0, sentAt: "2027-03-14T11:00:00.000Z" }), NOW)).toBe(false);
    expect(isUncertain(message({ ack: 0, error: { message: "timeout", uncertain: true } }), NOW)).toBe(true);
  });

  it("a blocked conversation takes no replies or reactions; a deleted message keeps only the star", () => {
    expect(messageActions(message(), CAPS, true, NOW)).toMatchObject({ reply: false, react: false });
    expect(messageActions(message({ isDeleted: true }), CAPS, false, NOW)).toEqual({ reply: false, react: false, copy: false, edit: false, delete: false, star: true });
  });
});

describe("invalidationsFor", () => {
  const id = "01900000-0000-7000-8000-000000000001";

  it("a message refreshes its conversation's messages, the lists and the unread total", () => {
    expect(invalidationsFor({ type: "message", conversationId: id, id: "wa-1" })).toEqual([
      ["conversations", "messages", id],
      ["conversations", "detail", id],
      ["conversations", "list"],
      ["conversations", "unread"],
      ["conversations", "search"],
      ["conversations", "person"],
    ]);
  });

  it("a conversation change leaves the messages alone", () => {
    const keys = invalidationsFor({ type: "conversation", id });
    expect(keys).toContainEqual(["conversations", "detail", id]);
    expect(keys).toContainEqual(["conversations", "unread"]);
    expect(keys.some((k) => k[1] === "messages")).toBe(false);
  });

  it("a connection refreshes the connections; a reconnect refreshes both features", () => {
    expect(invalidationsFor({ type: "connection", id })).toEqual([["connections"]]);
    expect(RECONNECT_INVALIDATIONS).toEqual([["conversations"], ["connections"], ["mail"], ["components"], ["ai"]]);
  });

  it("a component event refreshes the components and the AI settings", () => {
    expect(invalidationsFor({ type: "component", id: "llama" })).toEqual([["components"], ["ai"]]);
  });

  it("a mail event refreshes that account's folders and lists, never the open message", () => {
    const keys = invalidationsFor({ type: "mail", accountId: id });
    expect(keys).toContainEqual(["mail", "folders", id]);
    expect(keys).toContainEqual(["mail", "list", id]);
    expect(keys).toContainEqual(["mail", "unread"]);
    expect(keys.some((k) => k[1] === "message")).toBe(false);
  });
});

describe("message bodies without structure", () => {
  it("reads a vCard and a lat,lng location", () => {
    expect(parseVCard("BEGIN:VCARD\nVERSION:3.0\nFN:Ana Exemplo\nTEL;type=CELL:+55 11 90000-0001\nEND:VCARD")).toEqual({
      name: "Ana Exemplo",
      phones: ["+55 11 90000-0001"],
    });
    expect(parseVCard("just text")).toBeNull();
    expect(parseLocation("-23.5,-46.6 Somewhere")).toEqual({ lat: -23.5, lng: -46.6 });
    expect(parseLocation("Somewhere")).toBeNull();
    // The WhatsApp connector writes the place's name and address first, the coordinates last.
    expect(parseLocation("Café Exemplo\nRua Exemplo, 10\n-23.5, -46.6")).toEqual({ lat: -23.5, lng: -46.6 });
  });
});

describe("outbox restored from storage", () => {
  const item = (createdAt: string, state: OutboxItem["state"] = "sending"): OutboxItem => ({
    clientId: `c-${createdAt}`,
    conversationId: "01900000-0000-7000-8000-000000000001",
    createdAt,
    body: "Oi",
    state,
  });

  it("re-posts only recent sends; older ones wait for the owner", () => {
    const recent = item("2027-03-14T11:55:00.000Z");
    const old = item("2027-03-14T11:49:00.000Z");
    const failed = item("2027-03-13T10:00:00.000Z", "failed");
    const { items, resumable } = restore([recent, old, failed], NOW);
    expect(resumable).toEqual([recent.clientId]);
    expect(items).toEqual([recent, { ...old, state: "failed", error: STALE }, failed]);
  });

  it("forgets everything, stored text included, on sign-out", () => {
    localStorage.setItem("ph.outbox", JSON.stringify([item("2027-03-14T11:55:00.000Z")]));
    resetOutbox();
    expect(localStorage.getItem("ph.outbox")).toBeNull();
  });
});
