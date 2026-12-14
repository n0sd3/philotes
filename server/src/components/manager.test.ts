import type { ComponentArtifact, ComponentCatalogEntry, ComponentId, ComponentsAnswer } from "@philotes/shared";
import type { FastifyBaseLogger } from "fastify";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { subscribe } from "../lib/events.js";
import { Supervisor } from "../supervisor.js";
import { CATALOG } from "./catalog.js";
import { COMPONENT_LIMITS } from "./download.js";
import { ComponentManager } from "./manager.js";

const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } as unknown as FastifyBaseLogger;

// ---- tiny archives, written by hand so an entry can be anything (`..`, a link out of the folder) ----

type TarEntry = { name: string; data?: string; symlink?: string; mode?: number };
function tar(entries: TarEntry[]): Buffer {
  const blocks: Buffer[] = [];
  for (const entry of entries) {
    const data = Buffer.from(entry.data ?? "");
    const header = Buffer.alloc(512);
    header.write(entry.name, 0, 100);
    header.write(`${(entry.mode ?? 0o644).toString(8).padStart(7, "0")}\0`, 100);
    header.write("0000000\0", 108);
    header.write("0000000\0", 116);
    header.write(`${(entry.symlink ? 0 : data.length).toString(8).padStart(11, "0")}\0`, 124);
    header.write("00000000000\0", 136);
    header.write("        ", 148);
    header.write(entry.symlink ? "2" : "0", 156);
    if (entry.symlink) header.write(entry.symlink, 157, 100);
    header.write("ustar\0", 257);
    header.write("00", 263);
    let sum = 0;
    for (const byte of header) sum += byte;
    header.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148);
    blocks.push(header);
    if (!entry.symlink && data.length) blocks.push(data, Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  blocks.push(Buffer.alloc(1024));
  return Buffer.concat(blocks);
}
const tarGz = (entries: TarEntry[]) => gzipSync(tar(entries));

const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

// ---- a tiny file server that plays what each test needs ----

type Handler = (req: IncomingMessage, res: ServerResponse) => void;
const routes = new Map<string, Handler>();
const seen: { path: string; range: string | undefined }[] = [];
let server: Server;
let origin = "";

const serve = (bytes: Buffer): Handler => (req, res) => {
  const range = /^bytes=(\d+)-$/.exec(req.headers.range ?? "");
  if (range) {
    const from = Number(range[1]);
    res.writeHead(206, { "content-range": `bytes ${from}-${bytes.length - 1}/${bytes.length}`, "content-length": bytes.length - from });
    res.end(bytes.subarray(from));
  } else {
    res.writeHead(200, { "content-length": bytes.length });
    res.end(bytes);
  }
};

beforeAll(async () => {
  server = createServer((req, res) => {
    seen.push({ path: req.url!, range: req.headers.range });
    const handler = routes.get(req.url!);
    if (!handler) {
      res.writeHead(404).end();
      return;
    }
    handler(req, res);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

// The catalog says https; the test server is plain http on this machine. Only the origin is swapped, so every
// redirect rule still applies to what the manager sees.
const testFetch: typeof fetch = (input, init) => {
  const url = new URL(String(input instanceof Request ? input.url : input));
  if (url.origin !== "https://test.invalid") return Promise.reject(new TypeError("unexpected host"));
  return fetch(`${origin}${url.pathname}`, init);
};

// ---- the catalog: real ids, tiny artifacts ----

const TOOL = tarGz([{ name: "rt/bin/tool", data: "#!/bin/sh\necho hi\n", mode: 0o755 }, { name: "rt/lib/libx.so.1", data: "lib" }, { name: "rt/lib/libx.so", symlink: "libx.so.1" }]);
const MODEL = Buffer.from("tiny model weights");

function catalogWith(overrides: Partial<Record<ComponentId, Partial<ComponentCatalogEntry>>>): Record<ComponentId, ComponentCatalogEntry> {
  const out = { ...CATALOG };
  for (const [id, entry] of Object.entries(overrides)) out[id as ComponentId] = { ...CATALOG[id as ComponentId], ...entry } as ComponentCatalogEntry;
  return out;
}
const archive = (path: string, bytes: Buffer, at = "/rt.tar.gz"): ComponentArtifact => ({ type: "tar.gz", url: `https://test.invalid${at}`, size: bytes.length, sha256: sha256(bytes), path });
const modelFile = (bytes: Buffer, at = "/model.gguf"): ComponentArtifact => ({ type: "file", url: `https://test.invalid${at}`, size: bytes.length, sha256: sha256(bytes), path: "model.gguf" });

const TEST_CATALOG = catalogWith({
  llama: { artifacts: { "linux-x64": [archive("rt/bin/tool", TOOL)] } },
  "gemma-4-e2b": { artifacts: { any: [modelFile(MODEL)] } },
});

let dataDir: string;
const managers: ComponentManager[] = [];
function manager(options: Partial<ConstructorParameters<typeof ComponentManager>[0]> = {}): ComponentManager {
  const made = new ComponentManager({ dataDir, log, supervisor: new Supervisor(log), hooks: {}, catalog: TEST_CATALOG, platform: "linux-x64", fetch: testFetch, ...options });
  managers.push(made);
  return made;
}
const item = (answer: ComponentsAnswer, id: ComponentId) => answer.items.find((i) => i.id === id)!;
async function settled(m: ComponentManager, id: ComponentId) {
  let answer!: ComponentsAnswer;
  await vi.waitFor(async () => {
    answer = await m.list();
    expect(["queued", "installing"]).not.toContain(item(answer, id).state);
  }, { timeout: 10_000, interval: 20 });
  return item(answer, id);
}
const downloads = () => (existsSync(join(dataDir, "components/.downloads")) ? readdirSync(join(dataDir, "components/.downloads")) : []);

beforeEach(() => {
  dataDir = mkdtempSync(join(process.env.DATA_DIR ?? tmpdir(), "philotes-components-"));
  routes.clear();
  seen.length = 0;
  routes.set("/rt.tar.gz", serve(TOOL));
  routes.set("/model.gguf", serve(MODEL));
});
afterEach(async () => {
  await Promise.all(managers.splice(0).map((m) => m.close()));
  rmSync(dataDir, { recursive: true, force: true });
  COMPONENT_LIMITS.stallMs = 60_000;
});

describe("components manager", () => {
  it("installs a model with the runtime it needs first: hashes checked, archive unpacked, executable marked", async () => {
    const events: string[] = [];
    const unsubscribe = subscribe((event) => event.type === "component" && events.push(event.id));
    const m = manager();
    const queued = await m.install("gemma-4-e2b");
    expect(item(queued, "llama").state).toMatch(/queued|installing/);
    expect(item(queued, "gemma-4-e2b").state).toBe("queued");
    expect((await settled(m, "gemma-4-e2b")).state).toBe("installed");
    unsubscribe();

    const answer = await m.list();
    expect(item(answer, "llama")).toMatchObject({ state: "installed", neededBy: ["gemma-4-e2b"], size: TOOL.length });
    const runtime = join(dataDir, "components/llama/b13171");
    expect(statSync(join(runtime, "rt/bin/tool")).mode & 0o111).not.toBe(0);
    expect(readFileSync(join(runtime, "rt/lib/libx.so"), "utf8")).toBe("lib");
    expect(readFileSync(join(dataDir, "components/gemma-4-e2b/q4_0/model.gguf"))).toEqual(MODEL);
    expect(downloads()).toEqual([]);
    expect(events).toContain("llama");
    expect(events).toContain("gemma-4-e2b");
    expect(seen.map((s) => s.path)).toEqual(["/rt.tar.gz", "/model.gguf"]);
  });

  it("a bad hash leaves nothing installed and no partial file", async () => {
    routes.set("/model.gguf", serve(Buffer.from("tiny model weightz")));
    const m = manager({ catalog: catalogWith({ "gemma-4-e2b": { needs: [], artifacts: { any: [modelFile(MODEL)] } } }) });
    await m.install("gemma-4-e2b");
    const failed = await settled(m, "gemma-4-e2b");
    expect(failed).toMatchObject({ state: "failed", failure: { reason: "hash_mismatch" } });
    expect(existsSync(join(dataDir, "components/gemma-4-e2b"))).toBe(false);
    expect(downloads()).toEqual([]);
  });

  it("a size other than the pinned one fails and is not kept", async () => {
    routes.set("/model.gguf", serve(Buffer.concat([MODEL, Buffer.from("more")])));
    const m = manager({ catalog: catalogWith({ "gemma-4-e2b": { needs: [], artifacts: { any: [modelFile(MODEL)] } } }) });
    await m.install("gemma-4-e2b");
    expect((await settled(m, "gemma-4-e2b")).failure?.reason).toBe("size_mismatch");
    expect(downloads()).toEqual([]);
  });

  it("a cut download is kept and the next install (after a restart) asks only for the rest", async () => {
    const big = Buffer.alloc(256 * 1024, 7);
    let cut = true;
    routes.set("/model.gguf", (req, res) => {
      if (!cut) return serve(big)(req, res);
      cut = false;
      res.writeHead(200, { "content-length": big.length });
      // Cut a moment after the bytes left: a reset that overtakes them would make the client drop what it had not read yet.
      res.write(big.subarray(0, 100_000), () => setTimeout(() => res.socket?.destroy(), 150));
    });
    const catalog = catalogWith({ "gemma-4-e2b": { needs: [], artifacts: { any: [modelFile(big)] } } });
    const first = manager({ catalog });
    await first.install("gemma-4-e2b");
    expect((await settled(first, "gemma-4-e2b")).failure?.reason).toBe("network");
    expect(downloads()).toEqual([`${sha256(big)}.part`]);
    const partial = statSync(join(dataDir, "components/.downloads", `${sha256(big)}.part`)).size;
    expect(partial).toBeGreaterThan(0);

    // A new process: the failure is forgotten, the partial file is not.
    const second = manager({ catalog });
    expect(item(await second.list(), "gemma-4-e2b").state).toBe("not_installed");
    await second.install("gemma-4-e2b");
    expect((await settled(second, "gemma-4-e2b")).state).toBe("installed");
    expect(seen.at(-1)!.range).toBe(`bytes=${partial}-`);
    expect(readFileSync(join(dataDir, "components/gemma-4-e2b/q4_0/model.gguf"))).toEqual(big);
  });

  it.each([
    ["a 200 (range ignored)", (bytes: Buffer): Handler => (_req, res) => res.writeHead(200, { "content-length": bytes.length }).end(bytes)],
    [
      "a range that starts elsewhere",
      (bytes: Buffer): Handler => (req, res) =>
        req.headers.range ? res.writeHead(206, { "content-range": `bytes 0-${bytes.length - 1}/${bytes.length}` }).end(bytes) : serve(bytes)(req, res),
    ],
    ["416", (bytes: Buffer): Handler => (req, res) => (req.headers.range ? res.writeHead(416).end() : serve(bytes)(req, res))],
  ])("resuming against %s starts over and still installs", async (_name, handler) => {
    const catalog = catalogWith({ "gemma-4-e2b": { needs: [], artifacts: { any: [modelFile(MODEL)] } } });
    mkdirSync(join(dataDir, "components/.downloads"), { recursive: true });
    writeFileSync(join(dataDir, "components/.downloads", `${sha256(MODEL)}.part`), MODEL.subarray(0, 5));
    routes.set("/model.gguf", handler(MODEL));
    const m = manager({ catalog });
    await m.install("gemma-4-e2b");
    expect((await settled(m, "gemma-4-e2b")).state).toBe("installed");
    expect(readFileSync(join(dataDir, "components/gemma-4-e2b/q4_0/model.gguf"))).toEqual(MODEL);
  });

  it("follows relative redirects, refuses one that leaves https, and stops after 5 hops", async () => {
    const hop = (to: string): Handler => (_req, res) => res.writeHead(302, { location: to }).end();
    routes.set("/a", hop("/b"));
    routes.set("/b", hop("model.gguf"));
    const via = (path: string) => catalogWith({ "gemma-4-e2b": { needs: [], artifacts: { any: [{ ...modelFile(MODEL), url: `https://test.invalid${path}` }] } } });
    const ok = manager({ catalog: via("/a") });
    await ok.install("gemma-4-e2b");
    expect((await settled(ok, "gemma-4-e2b")).state).toBe("installed");

    routes.set("/plain", hop("http://test.invalid/model.gguf"));
    const plain = manager({ catalog: via("/plain"), dataDir: mkdtempSync(join(dataDir, "p-")) });
    await plain.install("gemma-4-e2b");
    expect((await settled(plain, "gemma-4-e2b")).failure?.reason).toBe("not_https");

    for (let i = 0; i < 6; i++) routes.set(`/r${i}`, hop(`/r${i + 1}`));
    routes.set("/r6", serve(MODEL));
    const loop = manager({ catalog: via("/r0"), dataDir: mkdtempSync(join(dataDir, "l-")) });
    await loop.install("gemma-4-e2b");
    expect((await settled(loop, "gemma-4-e2b")).failure?.reason).toBe("too_many_redirects");
  });

  it("a server that stops sending is a stall; the partial file stays", async () => {
    COMPONENT_LIMITS.stallMs = 200;
    routes.set("/model.gguf", (_req, res) => {
      res.writeHead(200, { "content-length": MODEL.length });
      res.write(MODEL.subarray(0, 4));
    });
    const m = manager({ catalog: catalogWith({ "gemma-4-e2b": { needs: [], artifacts: { any: [modelFile(MODEL)] } } }) });
    await m.install("gemma-4-e2b");
    expect((await settled(m, "gemma-4-e2b")).failure?.reason).toBe("stalled");
    expect(downloads()).toEqual([`${sha256(MODEL)}.part`]);
  });

  it("a server that accepts the request and never answers is a stall too, and the queue goes on", async () => {
    COMPONENT_LIMITS.stallMs = 200;
    routes.set("/rt.tar.gz", () => undefined);
    // The model needs nothing here, so the runtime's failure does not drop it from the queue.
    const m = manager({ catalog: { ...TEST_CATALOG, "gemma-4-e2b": { ...TEST_CATALOG["gemma-4-e2b"], needs: [] } } });
    await m.install("llama");
    await m.install("gemma-4-e2b");
    expect((await settled(m, "llama")).failure?.reason).toBe("stalled");
    expect((await settled(m, "gemma-4-e2b")).state).toBe("installed");
  });

  it("two installs of the same component at once queue it, and what it needs, once", async () => {
    const m = manager();
    await Promise.all([m.install("gemma-4-e2b"), m.install("gemma-4-e2b"), m.install("llama")]);
    expect((await settled(m, "gemma-4-e2b")).state).toBe("installed");
    expect(seen.filter((r) => r.path === "/rt.tar.gz")).toHaveLength(1);
    expect(seen.filter((r) => r.path === "/model.gguf")).toHaveLength(1);
  });

  it("cancel aborts the download, deletes its partial file and drops what needed it", async () => {
    routes.set("/rt.tar.gz", (_req, res) => {
      res.writeHead(200, { "content-length": TOOL.length });
      res.write(TOOL.subarray(0, 10));
    });
    const m = manager();
    await m.install("gemma-4-e2b");
    await vi.waitFor(() => expect(downloads()).toEqual([`${sha256(TOOL)}.part`]));
    const answer = await m.cancel("llama");
    expect(item(answer, "llama").state).toBe("not_installed");
    expect(item(answer, "gemma-4-e2b").state).toBe("not_installed");
    expect(downloads()).toEqual([]);
    expect(seen.map((s) => s.path)).not.toContain("/model.gguf");
  });

  it("refuses to remove what an installed component needs, and anything being installed", async () => {
    const m = manager();
    await m.install("gemma-4-e2b");
    await settled(m, "gemma-4-e2b");
    await expect(m.remove("llama", { deleteData: false })).rejects.toMatchObject({ statusCode: 409, code: "COMPONENT_NEEDED", details: { neededBy: ["gemma-4-e2b"] } });
    expect(existsSync(join(dataDir, "components/llama/b13171/rt/bin/tool"))).toBe(true);

    expect(item(await m.remove("gemma-4-e2b", { deleteData: false }), "gemma-4-e2b").state).toBe("not_installed");
    expect(item(await m.remove("llama", { deleteData: false }), "llama").state).toBe("not_installed");
    expect(existsSync(join(dataDir, "components/llama"))).toBe(false);

    routes.set("/rt.tar.gz", (_req, res) => res.writeHead(200, { "content-length": TOOL.length }).write("x"));
    await m.install("llama");
    await expect(m.remove("llama", { deleteData: false })).rejects.toMatchObject({ code: "COMPONENT_BUSY" });
  });

  it("a platform without an artifact is unavailable with its reason, and so is what needs it", async () => {
    const mac = manager({ catalog: CATALOG, platform: "darwin-arm64" });
    const answer = await mac.list();
    expect(item(answer, "whisper")).toMatchObject({ state: "unavailable", unavailableReason: "no_macos_build", size: null });
    expect(item(answer, "whisper-large-v3-turbo")).toMatchObject({ state: "unavailable", unavailableReason: "needs_unavailable" });
    expect(item(answer, "ffmpeg").unavailableReason).toBe("no_lgpl_macos_build");
    expect(item(answer, "llama-vulkan").unavailableReason).toBe("no_build");
    expect(item(answer, "llama")).toMatchObject({ state: "not_installed", size: 17281988 });
    expect(item(answer, "whatsapp-connector").unavailableReason).toBe("not_packaged");
    await expect(mac.install("whisper-large-v3-turbo")).rejects.toMatchObject({ statusCode: 409, code: "COMPONENT_UNAVAILABLE", details: { reason: "needs_unavailable" } });

    const other = manager({ catalog: CATALOG, platform: null });
    expect((await other.list()).items.every((i) => i.state === "unavailable" && i.unavailableReason === "unsupported_platform" || i.id === "whatsapp-connector")).toBe(true);
  });

  it("refuses an install that would not fit on the disk (twice what is still to download)", async () => {
    const huge: ComponentArtifact = { type: "file", url: "https://test.invalid/model.gguf", size: 2 ** 52, sha256: sha256(MODEL), path: "model.gguf" };
    const m = manager({ catalog: catalogWith({ "gemma-4-e2b": { needs: [], artifacts: { any: [huge] } } }) });
    const error = await m.install("gemma-4-e2b").catch((e) => e);
    expect(error).toMatchObject({ statusCode: 507, code: "COMPONENT_NO_SPACE" });
    expect(error.details.neededBytes).toBe(2 ** 53);
    expect(error.details.freeBytes).toBeGreaterThan(0);
    expect(item(await m.list(), "gemma-4-e2b").state).toBe("not_installed");
  });

  it.each([
    ["an entry with ..", [{ name: "rt/bin/tool", data: "x" }, { name: "../escaped.txt", data: "out" }]],
    ["a link to a folder outside", [{ name: "rt/bin/tool", data: "x" }, { name: "rt/out", symlink: "../../.." }]],
    ["an absolute link", [{ name: "rt/bin/tool", data: "x" }, { name: "rt/abs", symlink: "/etc" }]],
    ["a write through a link", [{ name: "rt/bin/tool", data: "x" }, { name: "rt/out", symlink: "../../.." }, { name: "rt/out/escaped.txt", data: "out" }]],
    ["an executable that is a link", [{ name: "rt/real", data: "x" }, { name: "rt/bin/tool", symlink: "../real" }]],
  ])("an archive with %s installs nothing and writes nothing outside", async (_name, entries) => {
    const evil = tarGz(entries as TarEntry[]);
    routes.set("/rt.tar.gz", serve(evil));
    const m = manager({ catalog: catalogWith({ llama: { artifacts: { "linux-x64": [archive("rt/bin/tool", evil)] } } }) });
    await m.install("llama");
    expect((await settled(m, "llama")).failure?.reason).toBe("unpack_failed");
    expect(existsSync(join(dataDir, "components/llama"))).toBe(false);
    expect(readdirSync(join(dataDir, "components/.staging"))).toEqual([]);
    for (const where of [dataDir, join(dataDir, "components"), join(dataDir, "components/.staging")]) expect(existsSync(join(where, "escaped.txt"))).toBe(false);
  });

  it("unpacks npm tarballs into their folder (sha512 integrity) and places a single file", async () => {
    const pkg = tarGz([{ name: "package/package.json", data: '{"name":"tiny"}' }, { name: "package/index.js", data: "export {}" }]);
    const integrity = `sha512-${createHash("sha512").update(pkg).digest("base64")}`;
    routes.set("/tiny.tgz", serve(pkg));
    const bin = Buffer.from("binary");
    routes.set("/bin", serve(bin));
    const m = manager({
      catalog: catalogWith({ "icloud-bridge": { artifacts: { "linux-x64": [{ type: "file", url: "https://test.invalid/bin", size: bin.length, sha256: sha256(bin), path: "icloud-bridge", executable: true }] } } }),
      hooks: { "whatsapp-connector": { artifacts: () => ({ version: "0123456789ab", artifacts: [{ type: "npm", url: "https://test.invalid/tiny.tgz", size: null, integrity, path: "node_modules/tiny" }], licences: [{ name: "MIT", url: null, packages: ["tiny"] }] }) } },
    });
    expect(item(await m.list(), "whatsapp-connector")).toMatchObject({ version: "0123456789ab", size: null, licences: [{ name: "MIT", packages: ["tiny"] }] });
    await m.install("whatsapp-connector");
    expect((await settled(m, "whatsapp-connector")).state).toBe("installed");
    expect(readFileSync(join(dataDir, "components/whatsapp-connector/0123456789ab/node_modules/tiny/index.js"), "utf8")).toBe("export {}");

    await m.install("icloud-bridge");
    expect((await settled(m, "icloud-bridge")).state).toBe("installed");
    expect(statSync(join(dataDir, "components/icloud-bridge/v0.1.0/icloud-bridge")).mode & 0o111).not.toBe(0);
  });

  it("unpacks a tar.xz with the system tar (the Linux ffmpeg build is one)", async () => {
    const xz = spawnSync("xz", ["-c"], { input: tar([{ name: "ff/bin/ffmpeg", data: "#!/bin/sh\n" }]) }).stdout;
    routes.set("/ff.tar.xz", serve(xz));
    const m = manager({ catalog: catalogWith({ ffmpeg: { artifacts: { "linux-x64": [{ type: "tar.xz", url: "https://test.invalid/ff.tar.xz", size: xz.length, sha256: sha256(xz), path: "ff/bin/ffmpeg" }] } } }) });
    await m.install("ffmpeg");
    expect((await settled(m, "ffmpeg")).state).toBe("installed");
    expect(statSync(join(dataDir, "components/ffmpeg", CATALOG.ffmpeg.version, "ff/bin/ffmpeg")).mode & 0o111).not.toBe(0);
  });

  // shortcut: zip archives (Windows) are unpacked by bsdtar, which only Windows and macOS have; no zip test runs on
  // Linux. Upgrade when a Windows runner exists.

  it("removing a runtime stops the model processes first, even a GPU build that no model lists in its needs", async () => {
    const supervisor = new Supervisor(log);
    const m = manager({ supervisor });
    const script = "process.stderr.write('pid ' + process.pid + '\\n'); setInterval(() => {}, 1000);";
    await supervisor.start("gemma-4-e2b", { command: process.execPath, args: ["-e", script], env: {}, cwd: dataDir, port: "pick", health: null, readyMs: 5_000 });
    let pid = 0;
    await vi.waitFor(() => {
      pid = Number(supervisor.state("gemma-4-e2b")?.stderrTail.find((l) => l.startsWith("pid "))?.slice(4));
      expect(pid).toBeGreaterThan(0);
    });
    mkdirSync(join(dataDir, "components/llama-vulkan/b13171"), { recursive: true });
    expect(item(await m.remove("llama-vulkan", { deleteData: false }), "llama-vulkan").state).toBe("not_installed");
    expect(supervisor.state("gemma-4-e2b")).toBeNull();
    expect(() => process.kill(pid, 0)).toThrow();
  });

  it("boot wipes a staging folder an interrupted install left behind", async () => {
    mkdirSync(join(dataDir, "components/.staging/llama-b13171"), { recursive: true });
    await manager().boot();
    expect(existsSync(join(dataDir, "components/.staging"))).toBe(false);
  });
});
