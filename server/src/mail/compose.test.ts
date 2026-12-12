import { simpleParser } from "mailparser";
import { describe, expect, it } from "vitest";
import { buildRawMessage, forwardSubject, outgoingType, referencesFor, replySubject, sanitizeSubject } from "./compose.js";

describe("subjects", () => {
  it.each([
    ["Lunch", "Re: Lunch"],
    ["Re: Lunch", "Re: Lunch"],
    ["RE: re: Re:Lunch", "Re: Lunch"],
    ["Res: Almoço", "Res: Almoço"],
    ["AW: Treffen", "AW: Treffen"],
    ["", "Re:"],
  ])("reply to %j is %j", (subject, expected) => {
    expect(replySubject(subject)).toBe(expected);
  });

  it.each([
    ["Lunch", "Fwd: Lunch"],
    ["Fwd: Lunch", "Fwd: Lunch"],
    ["FW: Lunch", "FW: Lunch"],
    ["Enc: Almoço", "Enc: Almoço"],
  ])("forward of %j is %j", (subject, expected) => {
    expect(forwardSubject(subject)).toBe(expected);
  });

  it("a line break never becomes a header", () => {
    expect(sanitizeSubject("Hi\r\nBcc: eve@example.com")).toBe("Hi Bcc: eve@example.com");
  });
});

describe("referencesFor", () => {
  it("chains the parent's References, then the parent", () => {
    expect(referencesFor({ messageId: "<c@x>", references: ["a@x", "b@x"], inReplyTo: "b@x" })).toEqual({
      inReplyTo: "<c@x>",
      references: ["<a@x>", "<b@x>", "<c@x>"],
    });
  });

  it("uses In-Reply-To when the parent has no References, so the grandparent is not lost", () => {
    expect(referencesFor({ messageId: "<c@x>", references: [], inReplyTo: "b@x" }).references).toEqual(["<b@x>", "<c@x>"]);
  });

  it("dedupes and keeps the last 10", () => {
    const refs = Array.from({ length: 14 }, (_, i) => `r${i}@x`);
    const result = referencesFor({ messageId: "r13@x", references: refs, inReplyTo: null });
    expect(result.references).toHaveLength(10);
    expect(result.references.at(-1)).toBe("<r13@x>");
    expect(new Set(result.references).size).toBe(10);
  });

  it("a parent without Message-ID gives no In-Reply-To", () => {
    expect(referencesFor({ messageId: null, references: [], inReplyTo: null })).toEqual({ references: [] });
  });
});

describe("outgoing attachments", () => {
  it.each([
    ["image/png", "image/png"],
    ["application/pdf", "application/pdf"],
    ["text/html", "application/octet-stream"],
    ["application/xhtml+xml", "application/octet-stream"],
    ["image/svg+xml", "application/octet-stream"],
    ["text/xml", "application/octet-stream"],
    ["application/javascript", "application/octet-stream"],
    ["application/ecmascript", "application/octet-stream"],
    ["text/ecmascript", "application/octet-stream"],
    ["application/x-javascript", "application/octet-stream"],
    ["application/atom+xml; charset=utf-8", "application/octet-stream"],
    ["application/zip", "application/zip"],
    ["text/plain", "text/plain"],
    ["text/css", "application/octet-stream"],
    ["nonsense", "application/octet-stream"],
    [undefined, "application/octet-stream"],
  ])("%s goes out as %s", (input, expected) => {
    expect(outgoingType(input)).toBe(expected);
  });
});

describe("buildRawMessage", () => {
  const input = {
    from: { name: "Owner Name", address: "me@example.com" },
    to: [{ name: "Ana", address: "ana@example.com" }],
    cc: [{ name: "", address: "carol@example.com" }],
    bcc: [{ name: "Bob", address: "bob@example.com" }],
    subject: "Olá\nthere",
    text: "Hello, ação.",
    inReplyTo: "<p@example.com>",
    references: ["<a@example.com>", "<p@example.com>"],
    attachments: [
      { filename: "../../etc/page.html", contentType: "text/html", content: Buffer.from("<script>x</script>") },
      { filename: "photo.png", contentType: "image/png", content: Buffer.from([1, 2, 3]) },
    ],
  };

  it("puts Bcc only in the envelope", async () => {
    const built = await buildRawMessage(input);
    expect(built.raw.toString("utf8")).not.toMatch(/bob@example\.com/i);
    expect(built.raw.toString("utf8")).not.toMatch(/^bcc:/im);
    expect(built.envelope).toEqual({ from: "me@example.com", to: ["ana@example.com", "carol@example.com", "bob@example.com"] });
  });

  it("writes plain text, threading headers, its own Message-ID and safe attachments", async () => {
    const built = await buildRawMessage(input);
    expect(built.messageId).toMatch(/^<[0-9a-f-]{36}@example\.com>$/);
    const parsed = await simpleParser(built.raw);
    expect(parsed.messageId).toBe(built.messageId);
    expect(parsed.subject).toBe("Olá there");
    expect(parsed.text?.trim()).toBe("Hello, ação.");
    expect(parsed.html).toBe(false);
    expect(parsed.inReplyTo).toBe("<p@example.com>");
    expect(parsed.references).toEqual(["<a@example.com>", "<p@example.com>"]);
    expect(parsed.from?.value[0]).toMatchObject({ name: "Owner Name", address: "me@example.com" });
    expect(parsed.attachments.map((a) => a.filename)).toEqual(["page.html", "photo.png"]);
    // Read from the source: mailparser guesses a type from the name when it is octet-stream.
    expect(built.raw.toString("utf8")).toMatch(/^Content-Type: application\/octet-stream; name=page\.html$/m);
    expect(built.raw.toString("utf8")).toMatch(/^Content-Type: image\/png; name=photo\.png$/m);
  });

  it("a new message carries no threading headers", async () => {
    const built = await buildRawMessage({ ...input, inReplyTo: undefined, references: undefined, attachments: [] });
    expect(built.raw.toString("utf8")).not.toMatch(/^(in-reply-to|references):/im);
  });
});
