// Pure pieces: close-code decisions, backoff, partial credentials, phone variants, markup, early buffer, cache,
// the library's logger and the media download options.
import type { ChannelHost } from "@philotes/server/channels";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import pino from "pino";
import { describe, expect, it, vi } from "vitest";
import { TtlCache } from "./cache.js";
import { downloadFromWhatsApp } from "./driver.js";
import { libraryLogger } from "./session.js";
import { attachEarlyBuffer, BUFFER_LIMIT, type EventSource } from "./earlyBuffer.js";
import { closeAction, reconnectDelayMs, shouldClearPartialCreds } from "./reconnect.js";
import { digitsOf, phoneVariants, toWhatsAppMarkup } from "./text.js";
import { createVersionSource } from "./version.js";

describe("closeAction", () => {
  it.each([
    [401, "logout"],
    [403, "logout"],
    [440, "stop"],
    [515, "reconnect"],
    [500, "reconnect"],
    [408, "reconnect"],
    [428, "reconnect"],
    [undefined, "reconnect"],
  ] as const)("%s → %s", (code, action) => expect(closeAction(code)).toBe(action));
});

describe("reconnectDelayMs", () => {
  it("doubles from 2 s, caps at 60 s and adds up to 25 % jitter", () => {
    expect([0, 1, 2, 5, 10].map((n) => reconnectDelayMs(n, () => 0))).toEqual([2000, 4000, 8000, 60000, 60000]);
    expect(reconnectDelayMs(0, () => 0.999)).toBe(2500);
    expect(reconnectDelayMs(10, () => 1)).toBe(75000);
  });
});

describe("shouldClearPartialCreds", () => {
  it("clears a code pairing that died before completing, but not the restart after pairing or a completed one", () => {
    expect(shouldClearPartialCreds(408, { me: { id: "x" } })).toBe(true);
    expect(shouldClearPartialCreds(515, { me: { id: "x" } })).toBe(false);
    expect(shouldClearPartialCreds(408, { me: { id: "x" }, account: {} })).toBe(false);
    expect(shouldClearPartialCreds(408, { me: { id: "x" }, registered: true })).toBe(false);
    expect(shouldClearPartialCreds(408, {})).toBe(false);
  });
});

describe("phoneVariants", () => {
  it("tries a Brazilian mobile with and without the ninth digit, both ways", () => {
    expect(phoneVariants("+55 11 99000-0001")).toEqual(["5511990000001", "551190000001"]);
    expect(phoneVariants("551190000001")).toEqual(["551190000001", "5511990000001"]);
    expect(phoneVariants("(11) 99000-0001")).toEqual(["5511990000001", "551190000001"]);
  });

  it("keeps landlines and other countries as typed", () => {
    expect(phoneVariants("+55 11 3000-0001")).toEqual(["551130000001"]);
    expect(phoneVariants("+1 202 555 0100")).toEqual(["12025550100"]);
    expect(phoneVariants("abc")).toEqual([]);
  });

  it("reads digits of a jid without its device", () => {
    expect(digitsOf("5511990000001:12@s.whatsapp.net")).toBe("5511990000001");
  });
});

describe("toWhatsAppMarkup", () => {
  it("turns Markdown bold and strike into WhatsApp markup and leaves the rest", () => {
    expect(toWhatsAppMarkup("**hi** and ~~old~~, *already* _fine_")).toBe("*hi* and ~old~, *already* _fine_");
  });

  it("never touches code, links or arithmetic", () => {
    expect(toWhatsAppMarkup("`**x**` https://example.com/**a**/~~b~~ 5**2**3")).toBe("`**x**` https://example.com/**a**/~~b~~ 5**2**3");
  });
});

class Emitter implements EventSource {
  private readonly listeners = new Map<string, Set<(data: never) => unknown>>();
  on(event: string, listener: (data: never) => unknown) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event)!.add(listener);
  }
  off(event: string, listener: (data: never) => unknown) {
    this.listeners.get(event)?.delete(listener);
  }
  emit(event: string, data: unknown) {
    for (const listener of [...(this.listeners.get(event) ?? [])]) listener(data as never);
  }
  count(event: string) {
    return this.listeners.get(event)?.size ?? 0;
  }
}

describe("early event buffer", () => {
  it("replays what arrived before the handlers, in order, once, then delivers live", () => {
    const ev = new Emitter();
    const buffer = attachEarlyBuffer(ev);
    ev.emit("messages.upsert", "m1");
    ev.emit("message-receipt.update", "r1");
    ev.emit("messages.upsert", "m2");
    const seen: string[] = [];
    buffer.takeOver({
      "messages.upsert": (d: never) => seen.push(`upsert:${d}`),
      "message-receipt.update": (d: never) => seen.push(`receipt:${d}`),
    });
    expect(seen).toEqual(["upsert:m1", "receipt:r1", "upsert:m2"]);
    ev.emit("messages.upsert", "m3");
    expect(seen).toEqual(["upsert:m1", "receipt:r1", "upsert:m2", "upsert:m3"]);
    expect(ev.count("messages.upsert")).toBe(1);
    expect(() => buffer.takeOver({})).toThrow();
  });

  it("counts what it drops above the limit", () => {
    const ev = new Emitter();
    const buffer = attachEarlyBuffer(ev);
    for (let i = 0; i < BUFFER_LIMIT + 3; i++) ev.emit("messages.update", i);
    const handler = vi.fn();
    expect(buffer.takeOver({ "messages.update": handler })).toBe(3);
    expect(handler).toHaveBeenCalledTimes(BUFFER_LIMIT);
  });
});

describe("TtlCache", () => {
  it("forgets entries after their time to live", () => {
    let now = 0;
    const cache = new TtlCache<number>(100, () => now);
    cache.set("a", 1);
    now = 99;
    expect(cache.get("a")).toBe(1);
    now = 100;
    expect(cache.get("a")).toBeUndefined();
  });
});

describe("web version", () => {
  it("caches the official answer for a day and the fallback for five minutes", async () => {
    let now = 0;
    const lookup = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue({ version: [2, 3000, 7] });
    const version = createVersionSource(lookup, () => now);
    const fallback = await version();
    expect(fallback).toHaveLength(3);
    now = 4 * 60_000;
    expect(await version()).toEqual(fallback);
    now = 6 * 60_000;
    expect(await version()).toEqual([2, 3000, 7]);
    now += 23 * 60 * 60_000;
    await version();
    expect(lookup).toHaveBeenCalledTimes(2);
  });
});

describe("library logger", () => {
  it("keeps the library's warnings and errors, without the phone ids and stanzas they carry", () => {
    const lines: string[] = [];
    const log = libraryLogger(pino({ level: "debug" }, { write: (line: string) => void lines.push(line) }) as unknown as ChannelHost["logger"]);
    const jid = "5511990000001@s.whatsapp.net";
    log.debug({ jid }, "debug output stays out");
    log.error({ error: { data: { jid } }, node: { tag: "message", attrs: { from: jid } } }, "error in handling message");
    log.error({ key: { remoteJid: jid, participant: jid }, err: { message: "Bad MAC" } }, "failed to decrypt message");
    log.warn({ attrs: { from: jid } }, "received error in ack");
    expect(lines).toHaveLength(3);
    expect(lines.join("")).not.toContain("5511990000001");
    expect(lines.join("")).toContain("failed to decrypt message");
  });
});

describe("media download", () => {
  it("limits the wait for the media server's answer", async () => {
    // The library's own module, reached by path: its re-exports are read-only getters over these writable exports.
    const load = createRequire(import.meta.url);
    const media = load(join(dirname(load.resolve("libzapitu-rf")), "Utils/messages-media.js")) as { getHttpStream: (url: string, options: object) => Promise<unknown> };
    const getHttpStream = vi.spyOn(media, "getHttpStream").mockRejectedValue(new Error("no network in tests"));
    try {
      await expect(downloadFromWhatsApp({ mediaKey: new Uint8Array(32), directPath: "/v/t62.7118-24/example" }, "image")).rejects.toThrow("no network in tests");
      expect(getHttpStream.mock.calls[0]![1]).toMatchObject({ timeout: 60_000 });
    } finally {
      getHttpStream.mockRestore();
    }
  });
});
