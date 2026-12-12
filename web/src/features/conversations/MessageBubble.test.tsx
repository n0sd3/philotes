import type { Message, MessageMedia } from "@philotes/shared";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { mockApi, renderPage } from "../../test/utils";
import { message } from "./fixtures";
import { MessageBubble } from "./MessageBubble";
import { messageActions } from "./messageActions";

const ALL = { reply: true, react: true, copy: true, edit: true, delete: true, star: true };

function media(over: Partial<MessageMedia> = {}): MessageMedia {
  return { id: "01900000-0000-7000-8000-0000000000f1", mime: "image/jpeg", size: 2048, name: "foto.jpg", width: 800, height: 600, durationMs: null, state: "ready", ...over };
}

function show(m: Message, onAction = vi.fn(), actions = ALL) {
  mockApi([{ path: "/auth/me", body: null }]);
  renderPage(
    <ul>
      <li>
        <MessageBubble message={m} actions={actions} isGroup={false} onAction={onAction} />
      </li>
    </ul>,
  );
  return onAction;
}

describe("MessageBubble kinds", () => {
  it("text with markup, the edited mark and the delivery mark", () => {
    show(message({ body: "*Oi* Ana", isEdited: true, ack: 3 }));
    expect(screen.getByText("Oi").tagName).toBe("STRONG");
    expect(screen.getByText("edited")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Delivered" })).toBeInTheDocument();
  });

  it("image with caption, served from the media route", () => {
    show(message({ kind: "image", body: "Praia", media: media() }));
    expect(screen.getByRole("img", { name: "foto.jpg" })).toHaveAttribute("src", "/api/v1/media/01900000-0000-7000-8000-0000000000f1");
    expect(screen.getByText("Praia")).toBeInTheDocument();
  });

  it("audio and video get players; a document is a download with its size", () => {
    show(message({ kind: "audio", body: null, media: media({ mime: "audio/ogg", name: null }) }));
    expect(document.querySelector("audio")).toHaveAttribute("controls");
  });

  it("document", () => {
    show(message({ kind: "document", body: null, media: media({ mime: "application/pdf", name: "contrato.pdf", size: 1_500_000 }) }));
    expect(screen.getByRole("link", { name: /contrato\.pdf/ })).toHaveAttribute("download", "contrato.pdf");
    expect(screen.getByText("1.5 MB")).toBeInTheDocument();
  });

  it("video", () => {
    show(message({ kind: "video", body: null, media: media({ mime: "video/mp4" }) }));
    expect(document.querySelector("video")).toHaveAttribute("controls");
  });

  it("media that is not available shows a placeholder", () => {
    show(message({ kind: "image", body: null, media: media({ state: "unavailable" }) }));
    expect(screen.getByText("The file is not available")).toBeInTheDocument();
  });

  it("sticker, location and contact card", () => {
    show(message({ kind: "sticker", body: null, media: media({ mime: "image/webp", name: null }) }));
    expect(screen.getByRole("img", { name: "Sticker" })).toBeInTheDocument();
  });

  it("location links to the map", () => {
    show(message({ kind: "location", body: "-23.55,-46.63" }));
    expect(screen.getByRole("link", { name: "-23.55,-46.63" })).toHaveAttribute("href", expect.stringContaining("openstreetmap.org"));
  });

  it("contact card", () => {
    show(message({ kind: "contact", body: "BEGIN:VCARD\nFN:Ana Exemplo\nTEL:+55 11 90000-0001\nEND:VCARD" }));
    expect(screen.getByText("Ana Exemplo")).toBeInTheDocument();
    expect(screen.getByText("+55 11 90000-0001")).toBeInTheDocument();
  });

  it("unsupported and deleted placeholders", () => {
    show(message({ kind: "unsupported", body: null }));
    expect(screen.getByText("This kind of message cannot be shown here")).toBeInTheDocument();
  });

  it("deleted", () => {
    show(message({ isDeleted: true, body: null }));
    expect(screen.getByText("This message was deleted")).toBeInTheDocument();
  });

  it("a quote jumps to the original; reactions are listed", async () => {
    const onAction = show(message({ quotedId: "wa-0", reactions: [{ emoji: "👍", fromMe: false, authorId: null }] }));
    expect(screen.getByRole("img", { name: "Reactions: 👍" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Go to the quoted message" }));
    expect(onAction).toHaveBeenCalledWith({ type: "jump", id: "wa-0" });
  });

  it("a failed send offers retry; an uncertain one only a manual send again", async () => {
    const onAction = show(message({ ack: -1, error: { message: "refused" } }));
    expect(screen.getByText("The channel refused this message")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onAction).toHaveBeenCalledWith(expect.objectContaining({ type: "resend" }));
  });

  it("uncertain", () => {
    show(message({ ack: 0, error: { message: "timeout", uncertain: true } }));
    expect(screen.getByText("This message may not have been sent")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send again" })).toBeInTheDocument();
  });

  it("an own send still pending after two minutes is offered again", () => {
    show(message({ id: "local:c1", ack: 0, sentAt: new Date(Date.now() - 3 * 60 * 1000).toISOString() }));
    expect(screen.getByText("This message may not have been sent")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send again" })).toBeInTheDocument();
  });

  it("a fresh pending send shows no warning yet", () => {
    show(message({ id: "local:c1", ack: 0, sentAt: new Date().toISOString() }));
    expect(screen.queryByText("This message may not have been sent")).not.toBeInTheDocument();
  });

  it("writes the text in its own direction and announces the star", () => {
    show(message({ body: "שלום https://example.com.", isStarred: true }));
    expect(screen.getByText(/שלום/).closest("[dir]")).toHaveAttribute("dir", "auto");
    expect(screen.getByRole("img", { name: "Starred" })).toBeInTheDocument();
  });
});

describe("MessageBubble menu", () => {
  it("offers only what the channel can do", async () => {
    const m = message();
    const caps = { media: true, reactions: false, edit: false, delete: true, typing: false, readReceipts: false, pairing: [] };
    show(m, vi.fn(), messageActions(m, caps, false, Date.parse(m.sentAt) + 1000));
    await userEvent.click(screen.getByRole("button", { name: "Message options" }));
    const menu = screen.getByRole("menu");
    const items = within(menu).getAllByRole("menuitem").map((item) => item.textContent);
    expect(items).toEqual(["Reply", "Copy", "Star", "Delete for everyone"]);
  });

  it("reacting sends the emoji, and the same emoji again removes it", async () => {
    const m = message({ reactions: [{ emoji: "👍", fromMe: true, authorId: null }] });
    const onAction = show(m);
    await userEvent.click(screen.getByRole("button", { name: "Message options" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "React" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "👍" }));
    expect(onAction).toHaveBeenCalledWith({ type: "react", message: m, emoji: "" });
  });
});
