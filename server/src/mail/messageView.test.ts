import type { FetchMessageObject, MessageStructureObject } from "imapflow";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { describe, expect, it } from "vitest";
import { ByteCap, attachmentHeaders, collectAttachmentParts, findAttachmentPart, hasAttachments, pageRange, pickBodyParts, toListItem } from "./messageView.js";

const structure = {
  type: "multipart/mixed",
  childNodes: [
    {
      type: "multipart/related",
      childNodes: [
        { part: "1.1", type: "multipart/alternative", childNodes: [{ part: "1.1.1", type: "text/plain", size: 10 }, { part: "1.1.2", type: "text/html", size: 20 }] },
        { part: "1.2", type: "image/png", id: "<Logo@X>", size: 100 },
      ],
    },
    { part: "2", type: "application/pdf", disposition: "attachment", dispositionParameters: { filename: "invoice.pdf" }, size: 3000 },
    {
      part: "3",
      type: "message/rfc822",
      size: 500,
      childNodes: [{ part: "3.1", type: "application/zip", disposition: "attachment", dispositionParameters: { filename: "inner.zip" } }],
    },
  ],
} as unknown as MessageStructureObject;

describe("attachment parts", () => {
  it("lists real attachments and inline images, never descending into a forwarded message", () => {
    expect(collectAttachmentParts(structure)).toEqual([
      { part: "1.2", filename: "attachment-1.2.png", contentType: "image/png", size: 100, inline: true, contentId: "logo@x" },
      { part: "2", filename: "invoice.pdf", contentType: "application/pdf", size: 3000, inline: false, contentId: null },
      { part: "3", filename: "attachment-3.rfc822", contentType: "message/rfc822", size: 500, inline: false, contentId: null },
    ]);
    expect(hasAttachments(structure)).toBe(true);
  });

  it("finds only a part that is in the structure", () => {
    expect(findAttachmentPart(structure, "2")?.filename).toBe("invoice.pdf");
    expect(findAttachmentPart(structure, "1.1.2")).toBeNull();
    expect(findAttachmentPart(structure, "3.1")).toBeNull();
    expect(findAttachmentPart(structure, "9")).toBeNull();
  });

  it("picks the body parts for a partial read", () => {
    expect(pickBodyParts(structure)).toEqual({
      text: { part: "1.1.1", size: 10, charset: null },
      html: { part: "1.1.2", size: 20, charset: null },
      inline: [{ part: "1.2", contentId: "logo@x", contentType: "image/png", size: 100 }],
    });
  });

  it("carries the declared charset of the text part", () => {
    const latin = { type: "text/plain", part: "1", size: 5, parameters: { charset: "iso-8859-1" } } as unknown as MessageStructureObject;
    expect(pickBodyParts(latin).text).toEqual({ part: "1", size: 5, charset: "iso-8859-1" });
  });
});

describe("attachment safety", () => {
  it.each([
    ["image/png", "image/png"],
    ["application/pdf", "application/pdf"],
    ["audio/ogg; codecs=opus", "audio/ogg"],
    ["text/html", "application/octet-stream"],
    ["image/svg+xml", "application/octet-stream"],
    ["application/xml", "application/octet-stream"],
    ["application/ecmascript", "application/octet-stream"],
    ["application/atom+xml", "application/octet-stream"],
    ["text/javascript", "application/octet-stream"],
  ])("%s is served as %s, always as a download", (type, served) => {
    const headers = attachmentHeaders("file", type);
    expect(headers["content-type"]).toBe(served);
    expect(headers["content-disposition"]).toMatch(/^attachment;/);
  });

  it("names the file safely, with an ASCII fallback and the UTF-8 name", () => {
    const headers = attachmentHeaders(`../../"relatório"\r\n.pdf`, "application/pdf");
    expect(headers["content-disposition"]).not.toMatch(/[\r\n]/);
    expect(headers["content-disposition"]).not.toContain("/");
    expect(headers["content-disposition"]).toMatch(/filename="[\x20-\x7e]+"; filename\*=UTF-8''\S+$/);
    expect(decodeURIComponent(headers["content-disposition"].split("UTF-8''")[1]!)).toContain("relatório");
  });

  it("the byte cap fails one byte past the limit and passes the limit itself", async () => {
    const chunks = (n: number) => Readable.from([Buffer.alloc(n)]);
    const sink = async (source: Readable, max: number) => {
      let size = 0;
      await pipeline(source, new ByteCap(max), async (stream: AsyncIterable<Buffer>) => {
        for await (const chunk of stream) size += chunk.length;
      });
      return size;
    };
    await expect(sink(chunks(10), 10)).resolves.toBe(10);
    await expect(sink(chunks(11), 10)).rejects.toMatchObject({ code: "MAIL_TOO_LARGE" });
  });
});

describe("list rows and paging", () => {
  it("maps flags, addresses (lower case) and attachments", () => {
    const fetched = {
      seq: 3,
      uid: 42,
      flags: new Set(["\\Seen", "$Forwarded"]),
      envelope: { subject: "Hi", from: [{ name: "Ana", address: "Ana@Example.com" }], to: [{ address: "me@example.com" }], date: new Date("2026-01-02T03:04:05Z") },
      size: 1234,
      bodyStructure: structure,
    } as unknown as FetchMessageObject;
    expect(toListItem(fetched)).toEqual({
      uid: 42,
      seen: true,
      flagged: false,
      answered: false,
      forwarded: true,
      draft: false,
      subject: "Hi",
      from: { name: "Ana", address: "ana@example.com" },
      to: [{ name: "", address: "me@example.com" }],
      cc: [],
      date: "2026-01-02T03:04:05.000Z",
      size: 1234,
      hasAttachments: true,
    });
  });

  it("pages from the newest by sequence", () => {
    expect(pageRange(60, undefined, 25)).toEqual({ from: 36, to: 60, nextBefore: 36 });
    expect(pageRange(60, 36, 25)).toEqual({ from: 11, to: 35, nextBefore: 11 });
    expect(pageRange(60, 11, 25)).toEqual({ from: 1, to: 10, nextBefore: null });
    expect(pageRange(0, undefined, 25)).toBeNull();
    expect(pageRange(60, 1, 25)).toBeNull();
  });
});
