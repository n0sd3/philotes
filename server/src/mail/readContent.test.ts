import type { FetchMessageObject } from "imapflow";
import { Readable } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import { MAIL_LIMITS } from "./providers.js";
import { readMessageContent } from "./readContent.js";
import type { MailClient } from "./sessions.js";

const saved = { ...MAIL_LIMITS };
afterEach(() => Object.assign(MAIL_LIMITS, saved));

// A message over the partial-read size with one text part; `chunks` are what the part's download yields.
function read(chunks: Buffer[], charset?: string) {
  MAIL_LIMITS.partialReadBytes = 10;
  const client = {
    fetchOne: async () => ({ headers: Buffer.from("Subject: x\r\n") }),
    download: async () => ({ content: Readable.from(chunks) }),
  } as unknown as MailClient;
  const meta = {
    uid: 1,
    size: 1000,
    bodyStructure: { type: "text/plain", part: "1", size: 100, parameters: charset ? { charset } : {} },
  } as unknown as FetchMessageObject;
  return readMessageContent(client, meta);
}

describe("partial read", () => {
  it("decodes the part in its declared charset", async () => {
    const latin1 = await read([Buffer.from("ação é ótima", "latin1")], "iso-8859-1");
    expect(latin1.text).toBe("ação é ótima");
    const utf8 = await read([Buffer.from("ação")], "utf-8");
    expect(utf8.text).toBe("ação");
  });

  it("an unusable charset value falls back to UTF-8 instead of reaching a header", async () => {
    const result = await read([Buffer.from("ok")], 'x"\r\nBcc: a@b');
    expect(result.text).toBe("ok");
  });

  it("marks a body cut at the cap, even when the cap falls on a chunk boundary, and only then", async () => {
    MAIL_LIMITS.bodyPartMaxBytes = 10;
    expect((await read([Buffer.from("0123456789"), Buffer.from("more")])).truncated).toBe(true);
    expect((await read([Buffer.from("01234"), Buffer.from("56789")])).truncated).toBe(false);
  });
});
