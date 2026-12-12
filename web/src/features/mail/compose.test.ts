import { describe, expect, it } from "vitest";
import { forwardBlock, forwardSubject, hasOtherRecipients, quoteText, replyBody, replySubject, replyTargets } from "./compose";

const ana = { name: "Ana", address: "ana@example.com" };
const bob = { name: "Bob", address: "bob@example.com" };
const me = { name: "", address: "me@example.com" };

describe("subjects", () => {
  it("never stacks Re: or Fwd:, and keeps another language's prefix", () => {
    expect(replySubject("Lunch")).toBe("Re: Lunch");
    expect(replySubject("Re: Re: RE: Lunch")).toBe("Re: Lunch");
    expect(replySubject("RES: Almoço")).toBe("RES: Almoço");
    expect(replySubject("AW: Mittag")).toBe("AW: Mittag");
    expect(forwardSubject("Lunch")).toBe("Fwd: Lunch");
    expect(forwardSubject("Fwd: FW: Lunch")).toBe("Fwd: Lunch");
    expect(forwardSubject("ENC: Almoço")).toBe("ENC: Almoço");
  });
});

describe("replyTargets", () => {
  const origin = { from: ana, to: [me, bob], cc: [{ name: "", address: "carol@example.com" }], replyTo: [] };

  it("answers the sender; reply all adds the others in Cc without our address", () => {
    expect(replyTargets(origin, "me@example.com", false)).toEqual({ to: [ana], cc: [] });
    expect(replyTargets(origin, "ME@example.com", true)).toEqual({ to: [ana], cc: [bob, { name: "", address: "carol@example.com" }] });
    expect(hasOtherRecipients(origin, "me@example.com")).toBe(true);
    expect(hasOtherRecipients({ ...origin, to: [me], cc: [] }, "me@example.com")).toBe(false);
  });

  it("prefers Reply-To", () => {
    expect(replyTargets({ ...origin, replyTo: [bob] }, "me@example.com", false).to).toEqual([bob]);
  });

  it("keeps every Reply-To address, not only the first", () => {
    expect(replyTargets({ ...origin, replyTo: [bob, { name: "", address: "audit@example.com" }] }, "me@example.com", false).to).toEqual([bob, { name: "", address: "audit@example.com" }]);
  });

  it("goes back to the recipients of a message this account sent", () => {
    expect(replyTargets({ from: me, to: [ana, bob], cc: [], replyTo: [] }, "me@example.com", false).to).toEqual([ana, bob]);
  });
});

describe("quote and forward", () => {
  it("quotes line by line and cuts a long original", () => {
    expect(quoteText("a\n\nb")).toBe("> a\n>\n> b");
    expect(quoteText("> already\nx")).toBe(">> already\n> x");
    expect(quoteText("x".repeat(30), 10)).toBe(`> ${"x".repeat(10)}\n> […]`);
  });

  it("starts a reply with room for the owner above the quote", () => {
    expect(replyBody("On Monday, Ana wrote:", "Hi")).toBe("\n\nOn Monday, Ana wrote:\n> Hi\n");
  });

  it("lists the attachments a forward leaves out", () => {
    const labels = { title: "Forwarded message", from: "From", date: "Date", subject: "Subject", to: "To", attachments: "Attachments not included" };
    const block = forwardBlock(labels, { from: "Ana", date: "Mon", subject: "Hi", to: "Bob", attachmentNames: ["a.pdf", "b.png"], text: "Body\n" });
    expect(block).toContain("From: Ana");
    expect(block).toContain("Attachments not included: a.pdf, b.png");
    expect(block.endsWith("Body\n")).toBe(true);
  });
});
