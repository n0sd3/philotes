import { randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";
import { beforeEach, describe, expect, it } from "vitest";
import { mediaFiles } from "../../db/schema.js";
import { isInlineType, mediaKindOf, sanitizeFileName, storeMedia } from "../../lib/media.js";
import { inboundText, insertConnection, multipartBody } from "../../test/conversations.js";
import { type Inject, TEST_APP_OPTIONS, useTestApp } from "../../test/helpers.js";
import { receiveMessage } from "../conversations/inbound.js";

const ctx = useTestApp();
let owner: { inject: Inject };
let conversationId: string;

beforeEach(async () => {
  owner = await ctx.signUpOwner();
  const connectionId = await insertConnection(ctx.db, "demo");
  await ctx.app.channels.start(connectionId);
  ({ conversationId } = await receiveMessage(ctx.db, connectionId, inboundText()));
});

async function upload(name: string, type: string, content: Buffer, clientId = `c-${Math.random().toString(36).slice(2)}`) {
  const { payload, headers } = multipartBody({ clientId, caption: "legenda" }, { name, type, content });
  return owner.inject({ method: "POST", url: `/api/v1/conversations/${conversationId}/messages/media`, payload, headers });
}

describe("sanitizeFileName", () => {
  it("drops separators, dot runs and control characters", () => {
    expect(sanitizeFileName("../../etc/passwd")).toBe("passwd");
    expect(sanitizeFileName("..\\..\\boot.ini")).toBe("boot.ini");
    expect(sanitizeFileName("a\u0000b‮.txt")).toBe("ab.txt");
    expect(sanitizeFileName("x..y")).toBe("x.y");
    expect(sanitizeFileName("..")).toBe("file");
    expect(sanitizeFileName(`${"a".repeat(300)}.pdf`)).toMatch(/^a+\.pdf$/);
  });

  it.each([
    ["characters Windows refuses", 'a<b>c:d"e|f?g*h.txt', "a_b_c_d_e_f_g_h.txt"],
    ["a drive-relative name", "C:report.pdf", "C_report.pdf"],
    ["trailing dots and spaces", "notes.txt. . ", "notes.txt"],
    ["a device name", "CON", "_CON"],
    ["a device name with an extension, any case", "nul.txt", "_nul.txt"],
    ["a device name with spaces before the extension", "Com1 .log", "_Com1 .log"],
    ["every numbered device", "lpt9.tar.gz", "_lpt9.tar.gz"],
    ["a superscript device", "COM¹.txt", "_COM¹.txt"],
    ["the console devices", "CONOUT$", "_CONOUT$"],
    ["a device name made by the trim", "  aux. ", "_aux"],
    ["a name that only starts like a device", "console.txt", "console.txt"],
    ["COM0 (not a device)", "COM0.txt", "COM0.txt"],
    ["a device name in a folder of the path", "con/file.txt", "file.txt"],
    ["controls and separators together", "a\u0007b\\c:d", "c_d"],
  ])("neutralises %s", (_case, input, expected) => {
    expect(sanitizeFileName(input)).toBe(expected);
  });

  it("trims a dot the byte cap exposes at the start", () => {
    const name = sanitizeFileName(`${"a".repeat(10)}${".b".repeat(150)}`);
    expect(Buffer.byteLength(name)).toBeLessThanOrEqual(200);
    expect(name.startsWith(".")).toBe(false);
  });

  it("caps a name by bytes, keeping the extension and whole characters", () => {
    for (const long of [`${"文".repeat(90)}.pdf`, `${"😀".repeat(70)}.pdf`]) {
      const name = sanitizeFileName(long);
      expect(Buffer.byteLength(name)).toBeLessThanOrEqual(200);
      expect(name.endsWith(".pdf")).toBe(true);
      expect(name).not.toContain("\uFFFD");
      expect(long.endsWith(name)).toBe(true);
    }
  });
});

describe("media types with parameters", () => {
  it("judges the type by its essence", () => {
    expect(isInlineType("audio/ogg; codecs=opus")).toBe(true);
    expect(isInlineType("video/mp4; codecs=avc1")).toBe(true);
    expect(isInlineType("text/html; charset=utf-8")).toBe(false);
    expect(mediaKindOf("audio/ogg; codecs=opus")).toBe("audio");
  });
});

describe("media", () => {
  it("uploads, sends and serves a file with ranges", async () => {
    const res = await upload("foto.png", "image/png", Buffer.from("0123456789"));
    expect(res.statusCode).toBe(201);
    const message = res.json();
    expect(message).toMatchObject({ kind: "image", body: "legenda", fromMe: true, media: { mime: "image/png", size: 10, name: "foto.png" } });
    const url = `/api/v1/media/${message.media.id}`;

    const whole = await owner.inject({ url });
    expect(whole.statusCode).toBe(200);
    expect(whole.body).toBe("0123456789");
    expect(whole.headers["content-type"]).toBe("image/png");
    expect(whole.headers["content-disposition"]).toMatch(/^inline/);
    expect(whole.headers["cache-control"]).toBe("no-store");

    const part = await owner.inject({ url, headers: { range: "bytes=2-5" } });
    expect(part.statusCode).toBe(206);
    expect(part.body).toBe("2345");
    expect(part.headers["content-range"]).toBe("bytes 2-5/10");
    expect((await owner.inject({ url, headers: { range: "bytes=-3" } })).body).toBe("789");
    expect((await owner.inject({ url, headers: { range: "bytes=50-" } })).statusCode).toBe(416);

    expect((await ctx.app.inject({ url })).statusCode).toBe(401);
  });

  it("serves anything a browser could run as a neutral download", async () => {
    for (const [name, type] of [
      ["page.html", "text/html"],
      ["logo.svg", "image/svg+xml"],
      ["run.js", "application/javascript"],
    ] as const) {
      const { media } = (await upload(name, type, Buffer.from("<script>alert(1)</script>"))).json();
      const res = await owner.inject({ url: `/api/v1/media/${media.id}` });
      expect(res.headers["content-type"], name).toBe("application/octet-stream");
      expect(res.headers["content-disposition"], name).toMatch(/^attachment/);
      expect(res.headers["x-content-type-options"]).toBe("nosniff");
    }
  });

  it("keeps traversal names inside the conversation's folder", async () => {
    const { media } = (await upload("../../../etc/passwd", "text/plain", Buffer.from("x"))).json();
    expect(media.name).toBe("passwd");
    const [row] = await ctx.db.select().from(mediaFiles);
    expect(row!.path).toMatch(new RegExp(`^${conversationId}/[0-9a-f]{16}/passwd$`));
  });

  it("refuses a file over the cap while reading and leaves nothing behind", async () => {
    const res = await upload("big.bin", "application/octet-stream", Buffer.alloc(TEST_APP_OPTIONS.mediaMaxBytes + 10));
    expect(res.statusCode).toBe(413);
    expect(res.json().error.code).toBe("PAYLOAD_TOO_LARGE");
    expect(await ctx.db.$count(mediaFiles)).toBe(0);
    expect(readdirSync(join(ctx.dataDir, "media", conversationId))).toEqual([]);
    // A file exactly at the cap is accepted.
    expect((await upload("ok.bin", "application/octet-stream", Buffer.alloc(TEST_APP_OPTIONS.mediaMaxBytes))).statusCode).toBe(201);
  });

  it("serves a voice note stored with codec parameters inline as audio", async () => {
    const { mediaId } = await storeMedia(ctx.db, ctx.app.media, conversationId, Readable.from([Buffer.from("OggS")]), { mime: "audio/ogg; codecs=opus" });
    const res = await owner.inject({ url: `/api/v1/media/${mediaId}` });
    expect(res.headers["content-type"]).toBe("audio/ogg");
    expect(res.headers["content-disposition"]).toMatch(/^inline/);
  });

  it("leaves no file behind when its row cannot be written", async () => {
    const gone = randomUUID();
    await expect(storeMedia(ctx.db, ctx.app.media, gone, Readable.from([Buffer.from("x")]), { mime: "image/png", name: "a.png" })).rejects.toThrow();
    expect(readdirSync(join(ctx.dataDir, "media", gone))).toEqual([]);
  });

  it("returns the stored message when a clientId repeats", async () => {
    const first = await upload("a.png", "image/png", Buffer.from("a"), "same-client");
    const again = await upload("a.png", "image/png", Buffer.from("a"), "same-client");
    expect(again.statusCode).toBe(200);
    expect(again.json().id).toBe(first.json().id);
    expect(await ctx.db.$count(mediaFiles)).toBe(1);
  });
});
