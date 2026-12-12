// Key store on PostgreSQL (server test helpers) and the serialized credential queue.
import type { ChannelHost } from "@philotes/server/channels";
import wa from "./wa.js";
import { describe, expect, it, vi } from "vitest";
import { insertConnection } from "../../../server/src/test/conversations.js";
import { useTestApp } from "../../../server/src/test/helpers.js";
import { createKeyStore, CredsWriter, fromJson, loadCreds } from "./authState.js";

const ctx = useTestApp();

describe("key store", () => {
  it("round-trips binary keys, deletes on null and converts app-state keys back to protobuf", async () => {
    const connectionId = await insertConnection(ctx.db, "whatsapp");
    const store = createKeyStore(ctx.db, connectionId);
    const pair = { public: new Uint8Array([1, 2, 3]), private: new Uint8Array([4, 5, 6]) };
    await store.set({ "pre-key": { "1": pair, "2": pair }, session: { "a.0": new Uint8Array([9]) }, "app-state-sync-key": { k1: { keyData: new Uint8Array([7]) } } });
    const keys = await store.get("pre-key", ["1", "2", "3"]);
    expect(Object.keys(keys).sort()).toEqual(["1", "2"]);
    expect(Buffer.from(keys["1"]!.public)).toEqual(Buffer.from([1, 2, 3]));
    const appState = await store.get("app-state-sync-key", ["k1"]);
    expect(appState.k1).toBeInstanceOf(wa.proto.Message.AppStateSyncKeyData);
    await store.set({ "pre-key": { "1": null } });
    expect(Object.keys(await store.get("pre-key", ["1", "2"]))).toEqual(["2"]);
    expect(await store.get("pre-key", [])).toEqual({});
    // Another connection's keys are not visible.
    expect(await createKeyStore(ctx.db, await insertConnection(ctx.db, "whatsapp")).get("pre-key", ["2"])).toEqual({});
    await store.clear();
    expect(await store.get("session", ["a.0"])).toEqual({});
  });

  it("throws on a read error instead of answering 'missing'", async () => {
    const broken = { execute: vi.fn().mockRejectedValue(new Error("connection terminated")) } as unknown as ChannelHost["db"];
    await expect(createKeyStore(broken, "c").get("session", ["a"])).rejects.toThrow("connection terminated");
  });

  it("fails the whole batch when one write fails", async () => {
    const connectionId = await insertConnection(ctx.db, "whatsapp");
    const store = createKeyStore(ctx.db, connectionId);
    // Not serializable to jsonb: a BigInt makes the second write throw inside the transaction.
    await expect(store.set({ "pre-key": { "1": { public: new Uint8Array([1]), private: new Uint8Array([2]) }, "2": { public: 1n } as never } })).rejects.toThrow();
    expect(await store.get("pre-key", ["1"])).toEqual({});
  });
});

describe("credentials", () => {
  it("starts fresh without a secret and revives a stored one", async () => {
    const fresh = await loadCreds(async () => null);
    expect(fresh.registered).toBe(false);
    const stored = await loadCreds(async () => JSON.stringify(fresh, wa.BufferJSON.replacer));
    expect(Buffer.from(stored.noiseKey.public)).toEqual(Buffer.from(fresh.noiseKey.public));
    await expect(loadCreds(async () => Promise.reject(new Error("secret unreadable")))).rejects.toThrow("secret unreadable");
  });

  it("writes snapshots in queue order, retries a failed write and goes on after a write that keeps failing", async () => {
    const saved: Array<string | null> = [];
    let failures = 1;
    const save = vi.fn(async (value: string | null) => {
      if (value?.includes('"nextPreKeyId":2') && failures-- > 0) throw new Error("db down");
      await new Promise((resolve) => setTimeout(resolve, value?.includes('"nextPreKeyId":1') ? 20 : 0));
      saved.push(value);
    });
    const log = { error: vi.fn() };
    const writer = new CredsWriter(save, log, 3, 1);
    const creds = wa.initAuthCreds();
    creds.nextPreKeyId = 1;
    const first = writer.write(creds);
    creds.nextPreKeyId = 2;
    const second = writer.write(creds);
    const cleared = writer.clear();
    await Promise.all([first, second, cleared]);
    expect(saved.map((v) => (v === null ? null : fromJson<{ nextPreKeyId: number }>(v).nextPreKeyId))).toEqual([1, 2, null]);
    expect(save).toHaveBeenCalledTimes(4);

    const failing = new CredsWriter(async () => Promise.reject(new Error("still down")), log, 2, 1);
    await expect(failing.write(creds)).rejects.toThrow("still down");
    await expect(failing.idle()).resolves.toBeUndefined();
    expect(log.error).toHaveBeenCalledTimes(1);
  });
});
