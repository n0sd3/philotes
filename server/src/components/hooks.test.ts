// The integrations of the components manager (v0.9): the WhatsApp connector installed from a tiny local registry,
// loaded by the registry from a component folder; the iCloud bridge run under the supervisor and linked; ffmpeg on PATH.
import type { ComponentId, ComponentsAnswer, ConnectorManifest } from "@philotes/shared";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as drizzle from "drizzle-orm";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { LINK_KEY } from "../bridge/runtime.js";
import { CONNECTOR_APP, getDriver, loadConnectors, serverShim, unregisterDriver } from "../channels/registry.js";
import { settings } from "../db/schema.js";
import { status } from "../modules/apple/link.js";
import { API_HEADERS, useTestApp } from "../test/helpers.js";
import { CATALOG } from "./catalog.js";
import { BRIDGE_TOKEN_KEY, createComponentHooks, HOOK_LIMITS, pathWith, pathWithout } from "./hooks.js";
import { ComponentManager } from "./manager.js";

const ctx = useTestApp();
const components = () => join(ctx.dataDir, "components");

// ---- a tiny npm registry ----

const tarballs = new Map<string, Buffer>();
let server: Server;
let origin = "";
beforeAll(async () => {
  server = createServer((req, res) => {
    const body = tarballs.get(req.url!);
    if (!body) return void res.writeHead(404).end();
    res.writeHead(200, { "content-length": body.length }).end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));
// The manifest says https; only the origin is swapped, so the manager's https rule still applies to what it sees.
const testFetch: typeof fetch = (input, init) => {
  const url = new URL(String(input));
  if (url.origin !== "https://test.invalid") return Promise.reject(new TypeError("unexpected host"));
  return fetch(`${origin}${url.pathname}`, init);
};

let scratch: string;
beforeEach(() => {
  scratch = mkdtempSync(join(process.env.DATA_DIR ?? tmpdir(), "philotes-hooks-"));
  rmSync(components(), { recursive: true, force: true });
  rmSync(join(ctx.dataDir, "icloud-bridge"), { recursive: true, force: true });
});
const appDirBefore = CONNECTOR_APP.dir;
const limitsBefore = { ...HOOK_LIMITS };
afterEach(() => {
  CONNECTOR_APP.dir = appDirBefore;
  Object.assign(HOOK_LIMITS, limitsBefore);
  unregisterDriver("whatsapp");
  rmSync(scratch, { recursive: true, force: true });
});

/** An npm tarball: everything under `package/`, as npm packs it. */
function npmTarball(files: Record<string, string>, mode?: string): Buffer {
  const dir = mkdtempSync(join(scratch, "pack-"));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(dir, "package", name, ".."), { recursive: true });
    writeFileSync(join(dir, "package", name), text);
  }
  const out = join(dir, "out.tgz");
  expect(spawnSync("tar", ["-czf", out, ...(mode ? [`--mode=${mode}`] : []), "-C", dir, "package"]).status).toBe(0);
  return readFileSync(out);
}
const integrity = (bytes: Buffer) => `sha512-${createHash("sha512").update(bytes).digest("base64")}`;

const FAKE_DRIVER = `export default { channel: "whatsapp", capabilities: {}, start: async () => {}, stop: async () => {} };\n`;

/** The app's connector folder as the portable folder ships it: our dist, package.json, a patch script, the manifest. */
function connectorApp(packages: ConnectorManifest["packages"], patch = `import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
writeFileSync(join(dirname(createRequire(import.meta.url).resolve("libzapitu-rf")), "patched"), "yes");
`): ConnectorManifest {
  const dir = join(scratch, "app-connector");
  mkdirSync(join(dir, "dist"), { recursive: true });
  mkdirSync(join(dir, "scripts"), { recursive: true });
  writeFileSync(join(dir, "dist", "index.js"), FAKE_DRIVER);
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "@philotes/connector-whatsapp", type: "module", exports: { ".": { default: "./dist/index.js" } } }));
  writeFileSync(join(dir, "scripts", "patch-lib.mjs"), patch);
  const manifest: ConnectorManifest = { format: 1, version: "0123456789ab", packages };
  writeFileSync(join(dir, "component-manifest.json"), JSON.stringify(manifest));
  CONNECTOR_APP.dir = dir;
  return manifest;
}

function npmEntry(name: string, bytes: Buffer, license: string | null, claimed = bytes): ConnectorManifest["packages"][number] {
  tarballs.set(`/${name}.tgz`, bytes);
  return { path: `node_modules/${name}`, version: "1.0.0", resolved: `https://test.invalid/${name}.tgz`, integrity: integrity(claimed), license, hasInstallScript: false };
}

function connectorManager(): ComponentManager {
  const { app } = ctx;
  const hooks = createComponentHooks({ db: app.db, secrets: app.secrets, log: app.log, dataDir: ctx.dataDir, supervisor: app.supervisor, channels: app.channels, bridge: app.bridge, connectorIncluded: false });
  return new ComponentManager({ dataDir: ctx.dataDir, log: app.log, supervisor: app.supervisor, hooks, platform: "linux-x64", fetch: testFetch });
}

const item = (answer: ComponentsAnswer, id: ComponentId) => answer.items.find((i) => i.id === id)!;
async function settled(m: ComponentManager, id: ComponentId) {
  let answer!: ComponentsAnswer;
  await vi.waitFor(async () => {
    answer = await m.list();
    expect(["queued", "installing"]).not.toContain(item(answer, id).state);
  }, { timeout: 15_000, interval: 25 });
  return item(answer, id);
}

const LIB = { "package.json": JSON.stringify({ name: "libzapitu-rf", version: "1.0.0", main: "lib/index.js" }), "lib/index.js": "module.exports = {};\n" };
const SIGNAL = { "package.json": JSON.stringify({ name: "libsignal", version: "1.0.0" }), "index.js": "module.exports = {};\n" };

describe("the WhatsApp connector as a component", () => {
  it("lists its licences from the manifest; outside the portable folder it is not packaged", async () => {
    CONNECTOR_APP.dir = join(scratch, "nothing-here");
    expect(item(await connectorManager().list(), "whatsapp-connector")).toMatchObject({ state: "unavailable", unavailableReason: "not_packaged" });

    connectorApp([npmEntry("libzapitu-rf", npmTarball(LIB), "MIT"), npmEntry("libsignal", npmTarball(SIGNAL), "GPL-3.0"), npmEntry("exif-parser", npmTarball(SIGNAL), null)]);
    const listed = item(await connectorManager().list(), "whatsapp-connector");
    expect(listed).toMatchObject({ state: "not_installed", version: "0123456789ab", size: null });
    expect(listed.licences).toEqual([
      { name: "GPL-3.0", url: "https://spdx.org/licenses/GPL-3.0.html", packages: ["libsignal"] },
      { name: "MIT", url: "https://spdx.org/licenses/MIT.html", packages: ["libzapitu-rf"] },
      { name: "unknown", url: null, packages: ["exif-parser"] },
    ]);
  });

  it("installs from the registry: tarballs checked by integrity, our code copied in, the patch step run, loaded live; removed again", async () => {
    connectorApp([npmEntry("libzapitu-rf", npmTarball(LIB), "MIT"), npmEntry("libsignal", npmTarball(SIGNAL), "GPL-3.0")]);
    const m = connectorManager();
    await m.install("whatsapp-connector");
    expect(await settled(m, "whatsapp-connector")).toMatchObject({ state: "installed", failure: null });

    const dir = join(components(), "whatsapp-connector", "0123456789ab");
    expect(JSON.parse(readFileSync(join(dir, "node_modules/libzapitu-rf/package.json"), "utf8")).name).toBe("libzapitu-rf");
    expect(existsSync(join(dir, "node_modules/libsignal/index.js"))).toBe(true);
    expect(readFileSync(join(dir, "node_modules/libzapitu-rf/lib/patched"), "utf8")).toBe("yes");
    expect(readFileSync(join(dir, "dist/index.js"), "utf8")).toBe(FAKE_DRIVER);
    expect(JSON.parse(readFileSync(join(dir, "node_modules/@philotes/server/package.json"), "utf8")).exports).toEqual({ "./channels": "./channels.js" });
    expect(readdirSync(components()).sort()).toEqual([".downloads", ".staging", "whatsapp-connector"]);
    expect(readdirSync(join(components(), ".staging"))).toEqual([]);
    expect(getDriver("whatsapp")?.channel).toBe("whatsapp");

    await m.remove("whatsapp-connector", { deleteData: false });
    expect(existsSync(join(components(), "whatsapp-connector"))).toBe(false);
    expect(getDriver("whatsapp")).toBeUndefined();
    await m.close();
  });

  it("unpacks one tarball that the manifest places at several paths", async () => {
    const shared = npmTarball({ "package.json": JSON.stringify({ name: "dup", version: "1.0.0" }) });
    const at = (path: string) => ({ ...npmEntry("dup", shared, "MIT"), path });
    connectorApp([npmEntry("libzapitu-rf", npmTarball(LIB), "MIT"), at("node_modules/a/node_modules/dup"), at("node_modules/b/node_modules/dup")]);
    const m = connectorManager();
    await m.install("whatsapp-connector");
    expect(await settled(m, "whatsapp-connector")).toMatchObject({ state: "installed" });
    const dir = join(components(), "whatsapp-connector", "0123456789ab");
    expect(existsSync(join(dir, "node_modules/a/node_modules/dup/package.json"))).toBe(true);
    expect(existsSync(join(dir, "node_modules/b/node_modules/dup/package.json"))).toBe(true);
    await m.remove("whatsapp-connector", { deleteData: false });
    await m.close();
  });

  it.skipIf(process.platform !== "linux")("unpacks a tarball whose directories lack the x bit, as pngjs ships, into a readable package", async () => {
    const pngjs = npmTarball({ "package.json": JSON.stringify({ name: "pngjs", version: "1.0.0" }), "lib/png.js": "module.exports = 1;\n" }, "a-x");
    expect(spawnSync("tar", ["-tvzf", "-"], { input: pngjs, encoding: "utf8" }).stdout).toMatch(/^drw-r--r-- .* package\/lib\/$/m);
    connectorApp([npmEntry("libzapitu-rf", npmTarball(LIB), "MIT"), npmEntry("pngjs", pngjs, "MIT")]);
    const m = connectorManager();
    await m.install("whatsapp-connector");
    expect(await settled(m, "whatsapp-connector")).toMatchObject({ state: "installed" });
    expect(readFileSync(join(components(), "whatsapp-connector", "0123456789ab", "node_modules/pngjs/lib/png.js"), "utf8")).toBe("module.exports = 1;\n");
    await m.remove("whatsapp-connector", { deleteData: false });
    await m.close();
  });

  it("installs nothing when one tarball is not the one the manifest names", async () => {
    connectorApp([npmEntry("libzapitu-rf", npmTarball(LIB), "MIT"), npmEntry("libsignal", npmTarball(SIGNAL), "GPL-3.0", Buffer.from("other bytes"))]);
    const m = connectorManager();
    await m.install("whatsapp-connector");
    expect(await settled(m, "whatsapp-connector")).toMatchObject({ state: "failed", failure: { reason: "hash_mismatch" } });
    expect(existsSync(join(components(), "whatsapp-connector"))).toBe(false);
    const staging = join(components(), ".staging");
    expect(existsSync(staging) ? readdirSync(staging) : []).toEqual([]);
    expect(readdirSync(join(components(), ".downloads")).some((name) => name.endsWith(".part"))).toBe(false);
    expect(getDriver("whatsapp")).toBeUndefined();
    await m.close();
  });

  it("fails the install when the patch step fails, leaving no folder", async () => {
    connectorApp([npmEntry("libzapitu-rf", npmTarball(LIB), "MIT")], "process.exit(1);\n");
    const m = connectorManager();
    await m.install("whatsapp-connector");
    expect(await settled(m, "whatsapp-connector")).toMatchObject({ state: "failed", failure: { reason: "setup_failed" } });
    expect(existsSync(join(components(), "whatsapp-connector"))).toBe(false);
    await m.close();
  });

  it("fails the install when the connector does not load, instead of reading installed with no channel", async () => {
    const manifest = connectorApp([npmEntry("libzapitu-rf", npmTarball(LIB), "MIT")]);
    // A version of its own: a module already imported from the usual folder would be served again from memory.
    writeFileSync(join(scratch, "app-connector", "component-manifest.json"), JSON.stringify({ ...manifest, version: "bad0bad0bad0" }));
    writeFileSync(join(scratch, "app-connector", "dist", "index.js"), `throw new Error("broken build");\n`);
    const m = connectorManager();
    await m.install("whatsapp-connector");
    expect(await settled(m, "whatsapp-connector")).toMatchObject({ state: "failed", failure: { reason: "setup_failed" } });
    expect(existsSync(join(components(), "whatsapp-connector", "bad0bad0bad0"))).toBe(false);
    expect(getDriver("whatsapp")).toBeUndefined();
    await m.close();
  });

  it("is loaded at start from its component folder, with our code copied over it again and the shim written", async () => {
    const manifest = connectorApp([npmEntry("libzapitu-rf", npmTarball(LIB), "MIT")]);
    const dir = join(components(), "whatsapp-connector", manifest.version);
    mkdirSync(join(dir, "dist"), { recursive: true });
    writeFileSync(join(dir, "dist", "index.js"), "export default null;\n"); // old code: replaced by the app's
    await loadConnectors(ctx.app.log, { dataDir: ctx.dataDir, packages: [] });
    expect(getDriver("whatsapp")?.channel).toBe("whatsapp");
    expect(readFileSync(join(dir, "dist/index.js"), "utf8")).toBe(FAKE_DRIVER);
    expect(existsSync(join(dir, "node_modules/@philotes/server/channels.js"))).toBe(true);
  });

  it("is not loaded from a folder of another manifest version", async () => {
    connectorApp([npmEntry("libzapitu-rf", npmTarball(LIB), "MIT")]);
    mkdirSync(join(components(), "whatsapp-connector", "fedcba987654", "dist"), { recursive: true });
    writeFileSync(join(components(), "whatsapp-connector", "fedcba987654", "dist", "index.js"), FAKE_DRIVER);
    await loadConnectors(ctx.app.log, { dataDir: ctx.dataDir, packages: [] });
    expect(getDriver("whatsapp")).toBeUndefined();
  });

  it("points the connector's @philotes/server/channels at the server's own module", () => {
    expect(serverShim("file:///app/server/dist/channels/index.js")).toEqual({
      packageJson: '{"name":"@philotes/server","type":"module","exports":{"./channels":"./channels.js"}}\n',
      channelsJs: 'export * from "file:///app/server/dist/channels/index.js";\n',
    });
    expect(serverShim().channelsJs).toContain(pathToFileURL(fileURLToPath(new URL("../channels/", import.meta.url))).href);
  });

  it("runs a query built by a second copy of drizzle-orm through the host's database", async () => {
    const copy = join(scratch, "node_modules", "drizzle-orm");
    cpSync(fileURLToPath(new URL("../../../node_modules/drizzle-orm", import.meta.url)), copy, { recursive: true });
    const copied = (await import(pathToFileURL(join(copy, "index.js")).href)) as typeof drizzle;
    expect(copied.sql).not.toBe(drizzle.sql);
    const result = await ctx.app.db.execute(copied.sql`select ${41}::int + 1 as answer`);
    expect(result.rows).toEqual([{ answer: 42 }]);
  });
});

// ---- the iCloud bridge ----

/** Stands in for the bridge binary: prints the port line, serves /health, notes what it was given. */
function fakeBridge(): string {
  const dir = join(components(), "icloud-bridge", CATALOG["icloud-bridge"].version);
  mkdirSync(dir, { recursive: true });
  const path = join(dir, "icloud-bridge");
  writeFileSync(
    path,
    `#!${process.execPath}
const { createServer } = require("node:http");
const { writeFileSync } = require("node:fs");
const { join } = require("node:path");
writeFileSync(join(process.env.BRIDGE_STATE, "seen.json"), JSON.stringify({ args: process.argv.slice(2), token: process.env.BRIDGE_TOKEN, owner: process.env.BRIDGE_OWNER, listen: process.env.BRIDGE_LISTEN }));
const server = createServer((req, res) => res.writeHead(req.url === "/health" ? 200 : 404).end());
server.listen(0, "127.0.0.1", () => process.stderr.write("bridge ouvindo em 127.0.0.1:" + server.address().port + "\\n"));
process.on("SIGTERM", () => process.exit(0));
`,
  );
  chmodSync(path, 0o755);
  return dir;
}

const linkRow = async () => (await ctx.app.db.select().from(settings).where(eq(settings.key, LINK_KEY)))[0]?.value as Record<string, unknown> | undefined;
const tokenRow = async () => (await ctx.app.db.select().from(settings).where(eq(settings.key, BRIDGE_TOKEN_KEY)))[0]?.value as { secret: string } | undefined;
const seen = () => JSON.parse(readFileSync(join(ctx.dataDir, "icloud-bridge", "seen.json"), "utf8")) as { args: string[]; token: string; owner: string; listen: string };

describe.skipIf(process.platform !== "linux")("the iCloud bridge as a component", () => {
  it("starts with a sealed, stable token and links Philotes to it; remove unlinks it and keeps or deletes its data", async () => {
    const { inject } = await ctx.signUpOwner();
    fakeBridge();
    await ctx.app.components.boot();
    expect(ctx.app.supervisor.state("icloud-bridge")?.state).toBe("running");
    const given = seen();
    expect(given).toMatchObject({ args: ["serve"], owner: "999999", listen: "127.0.0.1:0" });
    expect(given.token).toMatch(/^[A-Za-z0-9_-]{64}$/);
    // Sealed at rest: neither row holds the token itself.
    const sealed = (await tokenRow())!.secret;
    expect(sealed).not.toContain(given.token);
    expect(ctx.app.secrets.open(sealed)).toBe(given.token);
    const link = (await linkRow())!;
    expect(link).toMatchObject({ managed: true, url: expect.stringMatching(/^http:\/\/127\.0\.0\.1:\d+$/) });
    expect(ctx.app.secrets.open(link.secret as string)).toBe(given.token);
    expect((await inject({ method: "GET", url: "/api/v1/apple/bridge" })).json().link).toMatchObject({ managed: true });
    expect(item((await inject({ method: "GET", url: "/api/v1/components" })).json(), "icloud-bridge")).toMatchObject({ state: "installed", bridgeLink: "managed", process: { state: "running" } });

    // Removed keeping the data: unlinked, stopped, the state folder and the token stay.
    expect((await inject({ method: "DELETE", url: "/api/v1/components/icloud-bridge" })).statusCode).toBe(200);
    expect(ctx.app.supervisor.state("icloud-bridge")).toBeNull();
    expect(await linkRow()).toBeUndefined();
    expect(existsSync(join(ctx.dataDir, "icloud-bridge", "seen.json"))).toBe(true);
    expect(await tokenRow()).toBeDefined();

    // Installed again: the same token.
    fakeBridge();
    await ctx.app.components.boot();
    expect(seen().token).toBe(given.token);

    // Removed with its data: the Apple session's folder and the token go.
    const removed = await inject({ method: "DELETE", url: "/api/v1/components/icloud-bridge?deleteData=true", headers: API_HEADERS });
    expect(removed.statusCode).toBe(200);
    expect(existsSync(join(ctx.dataDir, "icloud-bridge"))).toBe(false);
    expect(await tokenRow()).toBeUndefined();
    expect(await linkRow()).toBeUndefined();
  });

  it("never overwrites or deletes a link the owner typed", async () => {
    await ctx.app.bridge.saveLink("http://192.168.0.5:8080", "a-token-the-owner-typed-with-32-characters");
    const typed = await linkRow();
    fakeBridge();
    await ctx.app.components.boot();
    expect(ctx.app.supervisor.state("icloud-bridge")?.state).toBe("running");
    expect(await linkRow()).toEqual(typed);
    expect(item(await ctx.app.components.list(), "icloud-bridge").bridgeLink).toBe("manual");
    await ctx.app.components.remove("icloud-bridge", { deleteData: false });
    expect(await linkRow()).toEqual(typed);
  });

  it("starts a stopped bridge again when the Apple status is asked, and links again a running one", async () => {
    fakeBridge();
    await ctx.app.components.boot();
    await ctx.app.supervisor.stop("icloud-bridge");
    HOOK_LIMITS.bridgeReviveGapMs = 0;
    await status(ctx.app.bridge);
    expect(ctx.app.supervisor.state("icloud-bridge")?.state).toBe("running");

    await ctx.app.bridge.removeLink();
    expect((await status(ctx.app.bridge)).link).toMatchObject({ managed: true });
    await ctx.app.components.remove("icloud-bridge", { deleteData: true });
  });

  it("is not started again within the gap after a failed start", async () => {
    const dir = fakeBridge();
    writeFileSync(join(dir, "icloud-bridge"), `#!${process.execPath}\nprocess.stderr.write("cannot open libdbus-1.so.3\\n");\nprocess.exit(1);\n`);
    await ctx.app.components.boot();
    expect(ctx.app.supervisor.state("icloud-bridge")).toMatchObject({ state: "failed", stderrTail: ["cannot open libdbus-1.so.3"] });
    fakeBridge();
    await status(ctx.app.bridge);
    expect(ctx.app.supervisor.state("icloud-bridge")?.state).toBe("failed");
    await ctx.app.components.remove("icloud-bridge", { deleteData: true });
  });
});

// ---- ffmpeg ----

describe("ffmpeg from the component", () => {
  it("puts a folder first on PATH once, and takes it out again", () => {
    expect(pathWith("/c/bin", ["/usr/bin", "/c/bin", "/bin"].join(delimiter))).toBe(["/c/bin", "/usr/bin", "/bin"].join(delimiter));
    expect(pathWith("/c/bin", undefined)).toBe("/c/bin");
    expect(pathWithout("/c/bin", ["/c/bin", "/usr/bin"].join(delimiter))).toBe("/usr/bin");
  });

  it.skipIf(process.platform !== "linux")("is the ffmpeg every spawn finds while installed, and the system's afterwards", async () => {
    const before = process.env.PATH;
    const artifact = (CATALOG.ffmpeg.artifacts as Record<string, Array<{ path: string }>>)["linux-x64"]![0]!;
    const exe = join(components(), "ffmpeg", CATALOG.ffmpeg.version, artifact.path);
    mkdirSync(join(exe, ".."), { recursive: true });
    writeFileSync(exe, "#!/bin/sh\necho component-ffmpeg\n");
    chmodSync(exe, 0o755);
    try {
      await ctx.app.components.boot();
      expect(spawnSync("ffmpeg", [], { encoding: "utf8" }).stdout).toBe("component-ffmpeg\n");
      await ctx.app.components.remove("ffmpeg", { deleteData: false });
      expect(process.env.PATH).toBe(before);
    } finally {
      process.env.PATH = before;
    }
  });
});
