import Fastify from "fastify";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { browserCommand, LOCK_FILE, listenOnFirstFree, localUrl, publishUrl, readOrCreateSecretKey, SECRET_FILE, takeInstanceLock, URL_FILE } from "./instance.js";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(process.env.DATA_DIR ?? tmpdir(), "philotes-instance-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const writeLock = (content: unknown) => writeFileSync(join(dir, LOCK_FILE), typeof content === "string" ? content : JSON.stringify(content));
/** A pid that certainly ran and is gone. */
const deadPid = () => spawnSync(process.execPath, ["-e", ""]).pid!;

describe("secret.key", () => {
  it("is created once, owner-only, and reused without being rewritten", () => {
    const key = readOrCreateSecretKey(dir);
    expect(key).toMatch(/^[A-Za-z0-9_-]{64}$/);
    const path = join(dir, SECRET_FILE);
    if (process.platform !== "win32") expect(statSync(path).mode & 0o777).toBe(0o600);
    const before = statSync(path).mtimeMs;
    utimesSync(path, new Date(before - 60_000), new Date(before - 60_000));
    const touched = statSync(path).mtimeMs;
    expect(readOrCreateSecretKey(dir)).toBe(key);
    expect(statSync(path).mtimeMs).toBe(touched);
    expect(readFileSync(path, "utf8")).toBe(`${key}\n`);
  });

  it("keeps an existing key, and refuses a damaged one without replacing it", () => {
    writeFileSync(join(dir, SECRET_FILE), `${"k".repeat(40)}\n`);
    expect(readOrCreateSecretKey(dir)).toBe("k".repeat(40));
    writeFileSync(join(dir, SECRET_FILE), "short");
    expect(() => readOrCreateSecretKey(dir)).toThrow(/at least 32 characters/);
    expect(readFileSync(join(dir, SECRET_FILE), "utf8")).toBe("short");
  });

  it("never makes a new key for a folder that already holds a database", () => {
    mkdirSync(join(dir, "db"));
    expect(() => readOrCreateSecretKey(dir)).toThrow(/already holds a database/);
    expect(existsSync(join(dir, SECRET_FILE))).toBe(false);
  });
});

describe("the instance lock", () => {
  it("leaves a dead lock alone while another start is taking it over, and clears a takeover a crash left", () => {
    writeLock({ pid: deadPid(), url: null });
    const takeover = join(dir, `${LOCK_FILE}.takeover`);
    writeFileSync(takeover, "");
    expect(takeInstanceLock(dir).held).toBe(false);
    utimesSync(takeover, new Date(Date.now() - 60_000), new Date(Date.now() - 60_000));
    const lock = takeInstanceLock(dir);
    expect(lock.held).toBe(true);
    expect(existsSync(takeover)).toBe(false);
    expect(JSON.parse(readFileSync(join(dir, LOCK_FILE), "utf8")).pid).toBe(process.pid);
  });

  it("is taken on a free folder, records the URL, and goes away on release", () => {
    const lock = takeInstanceLock(dir);
    expect(lock.held).toBe(true);
    if (!lock.held) return;
    expect(JSON.parse(readFileSync(join(dir, LOCK_FILE), "utf8"))).toEqual({ pid: process.pid, url: null });
    publishUrl(dir, lock, "http://127.0.0.1:3777");
    expect(JSON.parse(readFileSync(join(dir, LOCK_FILE), "utf8"))).toEqual({ pid: process.pid, url: "http://127.0.0.1:3777" });
    expect(readFileSync(join(dir, URL_FILE), "utf8")).toBe("http://127.0.0.1:3777\n");
    lock.release();
    expect(existsSync(join(dir, LOCK_FILE))).toBe(false);
  });

  it("refuses a second start while the holder lives, and says where it runs", () => {
    // The parent of this test process is alive for the whole test.
    writeLock({ pid: process.ppid, url: "http://127.0.0.1:3778" });
    expect(takeInstanceLock(dir)).toEqual({ held: false, pid: process.ppid, url: "http://127.0.0.1:3778" });
    writeLock({ pid: process.ppid, url: null });
    expect(takeInstanceLock(dir)).toEqual({ held: false, pid: process.ppid, url: null });
    expect(JSON.parse(readFileSync(join(dir, LOCK_FILE), "utf8")).pid).toBe(process.ppid);
  });

  it("takes over a lock whose process is gone", () => {
    writeLock({ pid: deadPid(), url: "http://127.0.0.1:3777" });
    const lock = takeInstanceLock(dir);
    expect(lock.held).toBe(true);
    expect(JSON.parse(readFileSync(join(dir, LOCK_FILE), "utf8"))).toEqual({ pid: process.pid, url: null });
  });

  it("treats an unreadable lock as being written, then as stale after a while", () => {
    writeLock("");
    expect(takeInstanceLock(dir).held).toBe(false);
    const old = new Date(Date.now() - 60_000);
    utimesSync(join(dir, LOCK_FILE), old, old);
    expect(takeInstanceLock(dir).held).toBe(true);
  });

  it("release leaves alone a lock that another process took over", () => {
    const lock = takeInstanceLock(dir);
    if (!lock.held) throw new Error("expected the lock");
    writeLock({ pid: process.ppid, url: null });
    lock.release();
    expect(existsSync(join(dir, LOCK_FILE))).toBe(true);
  });
});

describe("listening", () => {
  const servers: Server[] = [];
  afterEach(async () => {
    await Promise.all(servers.splice(0).map((s) => new Promise((resolve) => s.close(resolve))));
  });
  /** A port held by another program for the rest of the test. */
  const busyPort = async () => {
    const server = createServer();
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    return (server.address() as { port: number }).port;
  };
  /** A port that was free a moment ago. */
  const freePort = async () => {
    const port = await busyPort();
    await new Promise((resolve) => servers.pop()!.close(resolve));
    return port;
  };

  it("takes the next port when one is busy", async () => {
    const [busy, free] = [await busyPort(), await freePort()];
    const app = Fastify();
    try {
      expect(await listenOnFirstFree(app, "127.0.0.1", [busy, free])).toBe(free);
      expect((await app.inject({ url: "/nothing" })).statusCode).toBe(404);
    } finally {
      await app.close();
    }
  });

  it("fails clearly when PORT is set and busy, and when every port of the range is", async () => {
    const busy = await busyPort();
    const other = await busyPort();
    const app = Fastify();
    try {
      await expect(listenOnFirstFree(app, "127.0.0.1", [busy])).rejects.toThrow(`Port ${busy} is in use (PORT=${busy})`);
      await expect(listenOnFirstFree(app, "127.0.0.1", [busy, other])).rejects.toThrow(/are all in use/);
    } finally {
      await app.close();
    }
  });

  it("gives a URL a browser on this machine can open", () => {
    expect(localUrl("127.0.0.1", 3777)).toBe("http://127.0.0.1:3777");
    expect(localUrl("0.0.0.0", 3777)).toBe("http://127.0.0.1:3777");
    expect(localUrl("::1", 3777)).toBe("http://[::1]:3777");
  });
});

describe("opening the browser", () => {
  it("uses each platform's opener with the URL as one argument", () => {
    const url = "http://127.0.0.1:3777";
    expect(browserCommand(url, "win32")).toEqual([process.env.ComSpec ?? "cmd.exe", ["/c", "start", '""', url]]);
    expect(browserCommand(url, "darwin")).toEqual(["open", [url]]);
    expect(browserCommand(url, "linux")).toEqual(["xdg-open", [url]]);
  });

  it("refuses anything but a plain URL of our own", () => {
    for (const url of ["http://127.0.0.1:3777/&calc", 'http://x" & calc', "file:///etc/passwd", "http://a b"]) expect(browserCommand(url, "win32")).toBeNull();
  });
});
