// The embedded mode's place on the desktop: one process per data folder (a lock file), the secret key kept in the
// folder, the first free port, and the browser opened on request (docs/ARCHITECTURE.md, "v0.8 contract").
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { closeSync, existsSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync, writeSync } from "node:fs";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";

export const LOCK_FILE = "philotes.lock";
export const URL_FILE = "philotes.url";
export const SECRET_FILE = "secret.key";

/**
 * The key that seals connection secrets, from `<dataDir>/secret.key`; created once (48 random bytes, base64url)
 * when the file does not exist. Called with the instance lock held, so no other process writes it meanwhile.
 * An existing file is never rewritten, and a folder that already holds a database never gets a new key (a copy or
 * a restore that left `secret.key` behind): a new key would make every sealed secret unreadable.
 */
export function readOrCreateSecretKey(dataDir: string): string {
  const path = join(dataDir, SECRET_FILE);
  let key: string;
  try {
    key = readFileSync(path, "utf8").trim();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    if (existsSync(join(dataDir, "db"))) {
      throw new Error(`${path} is missing but this data folder already holds a database: restore secret.key from a backup, or set SECRET_KEY as before (a new key cannot open the stored secrets)`, { cause: error });
    }
    key = randomBytes(48).toString("base64url");
    // Written whole to a temporary file, then renamed: a crash never leaves a half-written key.
    const tmp = `${path}.${process.pid}.tmp`;
    writeFileSync(tmp, `${key}\n`, { mode: 0o600, flag: "w", flush: true });
    renameSync(tmp, path);
  }
  if (key.length < 32) throw new Error(`${path} must hold at least 32 characters; restore it from a backup (a new key cannot open the stored secrets)`);
  return key;
}

const UNREADABLE_LOCK_STALE_MS = 10_000;

type LockContent = { pid: number; url: string | null };

export type InstanceLock =
  | { held: true; setUrl(url: string): void; release(): void }
  | { held: false; pid: number; url: string | null };

function isAlive(pid: number): boolean {
  if (pid === process.pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: it exists but belongs to another user.
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

function readLock(path: string): LockContent | null {
  try {
    const content = JSON.parse(readFileSync(path, "utf8")) as Partial<LockContent>;
    return Number.isInteger(content.pid) && content.pid! > 0 ? { pid: content.pid!, url: typeof content.url === "string" ? content.url : null } : null;
  } catch {
    return null;
  }
}

/** A lock nothing holds: its process is gone, or it is unreadable (being written, or cut by a crash) for a while, or it is not there. */
function isStale(path: string): boolean {
  const current = readLock(path);
  if (current) return !isAlive(current.pid);
  try {
    return Date.now() - statSync(path).mtimeMs > UNREADABLE_LOCK_STALE_MS;
  } catch {
    return true;
  }
}

/**
 * Takes `<dataDir>/philotes.lock` before the database is opened. When another live process holds it, returns
 * `held: false` with that process's pid and URL (null while it is still starting). A lock whose process is gone
 * is taken over.
 */
// shortcut: liveness is "a process with that pid exists", so after a crash a pid reused by another program (more
// likely after a reboot) keeps the folder looking busy until that program ends or the file is deleted; upgrade
// by recording the process start time, or a handshake with the recorded URL, if users meet it.
export function takeInstanceLock(dataDir: string): InstanceLock {
  const path = join(dataDir, LOCK_FILE);
  const write = (content: LockContent) => writeFileSync(path, JSON.stringify(content));
  const takeover = `${path}.takeover`;
  for (let attempt = 0; attempt < 3; attempt++) {
    let fd: number;
    try {
      // "wx": of two processes starting at once, exactly one creates the file.
      fd = openSync(path, "wx");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      if (!isStale(path)) break;
      // One process at a time removes a stale lock, and it looks again once it is alone: of two starts that saw
      // the same dead lock, the second must not remove the live one the first has just written.
      let mutex: number;
      try {
        mutex = openSync(takeover, "wx");
      } catch (busy) {
        if ((busy as NodeJS.ErrnoException).code !== "EEXIST") throw busy;
        // What a crash in the middle of a takeover left behind.
        if (isStale(takeover)) rmSync(takeover, { force: true });
        else break;
        continue;
      }
      try {
        if (isStale(path)) rmSync(path, { force: true });
      } finally {
        closeSync(mutex);
        rmSync(takeover, { force: true });
      }
      continue;
    }
    writeSync(fd, JSON.stringify({ pid: process.pid, url: null } satisfies LockContent));
    closeSync(fd);
    let released = false;
    return {
      held: true,
      setUrl: (url) => write({ pid: process.pid, url }),
      release() {
        if (released) return;
        released = true;
        // Only our own lock: never the one of a process that took over meanwhile. Never throws: on Windows a file
        // another process is reading cannot be removed, and the next start takes a dead lock over anyway.
        try {
          if (readLock(path)?.pid === process.pid) rmSync(path, { force: true });
        } catch {
          // left behind, stale
        }
      },
    };
  }
  const current = readLock(path);
  return { held: false, pid: current?.pid ?? 0, url: current?.url ?? null };
}

/** Records the URL for the launchers and for a second start: in the lock and in `<dataDir>/philotes.url`. */
export function publishUrl(dataDir: string, lock: { setUrl(url: string): void }, url: string): void {
  lock.setUrl(url);
  writeFileSync(join(dataDir, URL_FILE), `${url}\n`);
}

/**
 * Listens on the first port of `ports` that is free and returns it. With a single port (PORT set), a busy port
 * is an error that says so.
 */
export async function listenOnFirstFree(app: FastifyInstance, host: string, ports: readonly number[]): Promise<number> {
  for (const [i, port] of ports.entries()) {
    try {
      await app.listen({ host, port });
      return port;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EADDRINUSE") throw error;
      if (i === ports.length - 1) {
        const message =
          ports.length === 1
            ? `Port ${port} is in use (PORT=${port}): stop the program using it or choose another PORT`
            : `Ports ${ports[0]} to ${port} are all in use: stop a program using one of them or set PORT`;
        throw new Error(message, { cause: error });
      }
    }
  }
  throw new Error("No port to listen on");
}

/** The URL a browser on this machine opens: a wildcard host is reached through the loopback address. */
export function localUrl(host: string, port: number): string {
  const name = host === "0.0.0.0" || host === "::" || host === "localhost" ? "127.0.0.1" : host;
  return `http://${name.includes(":") ? `[${name}]` : name}:${port}`;
}

/** The commands that open the default browser; the URL is one argument, never part of a shell string. */
export function browserCommand(url: string, platform: NodeJS.Platform = process.platform): [string, string[]] | null {
  // cmd.exe still reads its line: only a plain loopback URL of our own reaches it (no &, ^, quotes or spaces).
  if (!/^http:\/\/[\w.:[\]-]+$/.test(url)) return null;
  // ComSpec: the system's own cmd.exe by its full path, never one found next to the launcher.
  if (platform === "win32") return [process.env.ComSpec ?? "cmd.exe", ["/c", "start", '""', url]];
  return platform === "darwin" ? ["open", [url]] : ["xdg-open", [url]];
}

/** Opens the default browser on `url`, detached, errors ignored. */
export function openBrowser(url: string, platform: NodeJS.Platform = process.platform): void {
  const command = browserCommand(url, platform);
  if (!command) return;
  try {
    // Verbatim on Windows: Node would otherwise escape the empty title "" that `start` needs.
    const child = spawn(command[0], command[1], { detached: true, stdio: "ignore", windowsHide: true, windowsVerbatimArguments: platform === "win32" });
    child.on("error", () => undefined);
    child.unref();
  } catch {
    // No browser to open is not a reason to stop.
  }
}
