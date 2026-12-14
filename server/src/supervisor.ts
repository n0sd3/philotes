// Processes started from installed components (v0.9): a local model's server, the iCloud bridge. Each listens on
// 127.0.0.1 only, gets a secret made for this start, and is stopped with the app. Its stderr is kept as a short tail
// for the owner's screen and never logged: it can echo prompts or paths.
import type { ComponentProcess } from "@philotes/shared";
import { type ChildProcess, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createServer } from "node:net";
import { dirname, delimiter } from "node:path";
import type { FastifyBaseLogger } from "fastify";

export type ChildSpec = {
  /** Absolute path of the executable. */
  command: string;
  /** "{port}" is replaced. The secret never goes on the command line (other users can read it): use `env`. */
  args: string[];
  /** Added to process.env; "{port}" and "{secret}" are replaced. */
  env: Record<string, string>;
  /** The executable's folder. */
  cwd: string;
  /** "pick": a free port chosen here; or read from a stderr line (group 1). */
  port: "pick" | { fromStderr: RegExp };
  /** A path polled on http://127.0.0.1:<port> until it answers 200; null = ready when the stderr port line is seen. */
  health: string | null;
  readyMs: number;
};

export const SUPERVISOR_LIMITS = { tailLines: 20, lineChars: 300, healthEveryMs: 250, stopGraceMs: 3_000 };

type Child = {
  state: ComponentProcess["state"];
  tail: string[];
  proc: ChildProcess | null;
  port: number | null;
  secret: string;
  started: Promise<{ port: number; secret: string }> | null;
  stopping: boolean;
  exited: Promise<void>;
};

export class Supervisor {
  private readonly children = new Map<string, Child>();
  private readonly listeners = new Set<(key: string) => void>();
  private closed = false;

  constructor(private readonly log: FastifyBaseLogger) {}

  /** Running: returns its port and secret. Otherwise starts it once (a failed one too: no restart loop). */
  start(key: string, spec: ChildSpec): Promise<{ port: number; secret: string }> {
    // After stopAll (the app is closing) nothing starts: a late boot hook would leave a process behind.
    if (this.closed) return Promise.reject(new Error(`process ${key} did not start`, { cause: new Error("closing") }));
    const known = this.children.get(key);
    if (known?.started && !known.stopping && (known.state === "running" || known.state === "starting")) return known.started;
    const child: Child = { state: "starting", tail: [], proc: null, port: null, secret: randomBytes(32).toString("base64url"), started: null, stopping: false, exited: Promise.resolve() };
    this.children.set(key, child);
    // One being stopped is not handed out: the new one starts when the old one has ended.
    child.started = known?.stopping ? known.exited.then(() => this.launch(key, child, spec)) : this.launch(key, child, spec);
    this.changed(key);
    return child.started;
  }

  async stop(key: string): Promise<void> {
    const child = this.children.get(key);
    if (!child) return;
    child.stopping = true;
    const proc = child.proc;
    if (proc && proc.exitCode === null && proc.signalCode === null) {
      proc.kill("SIGTERM");
      const ended = await Promise.race([child.exited.then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), SUPERVISOR_LIMITS.stopGraceMs).unref())]);
      if (!ended) {
        proc.kill("SIGKILL");
        await child.exited;
      }
    }
    if (this.children.get(key) === child) this.children.delete(key);
    this.changed(key);
  }

  async stopAll(): Promise<void> {
    this.closed = true;
    await Promise.all([...this.children.keys()].map((key) => this.stop(key)));
  }

  state(key: string): ComponentProcess | null {
    const child = this.children.get(key);
    return child ? { state: child.state, stderrTail: [...child.tail] } : null;
  }

  onChange(listener: (key: string) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private changed(key: string): void {
    for (const listener of this.listeners) listener(key);
  }

  private async launch(key: string, child: Child, spec: ChildSpec): Promise<{ port: number; secret: string }> {
    const startedAt = Date.now();
    const picked = spec.port === "pick" ? await freePort() : null;
    // stop() ran while the port was being picked: it saw no process and forgot this child, so nothing may start now.
    if (child.stopping) throw new Error(`process ${key} did not start`, { cause: new Error("stopped") });
    const fill = (value: string, withSecret: boolean) => {
      let out = picked === null ? value : value.replaceAll("{port}", String(picked));
      if (withSecret) out = out.replaceAll("{secret}", child.secret);
      return out;
    };
    const env: NodeJS.ProcessEnv = { ...process.env };
    for (const [name, value] of Object.entries(spec.env)) env[name] = fill(value, true);
    // A child that prints its environment in an error must not put a token on the owner's screen (the tail is an API answer).
    const hidden = [child.secret, ...Object.values(spec.env).filter((value) => value.length >= 16 && !value.includes("{"))];
    const redact = (line: string) => hidden.reduce((text, value) => text.replaceAll(value, "<hidden>"), line);
    // The shared libraries sit beside the executable (llama.cpp, whisper.cpp). macOS finds them by @rpath, Windows beside the .exe.
    if (process.platform === "linux") env.LD_LIBRARY_PATH = [dirname(spec.command), process.env.LD_LIBRARY_PATH].filter(Boolean).join(delimiter);

    let resolveExit!: () => void;
    child.exited = new Promise((resolve) => (resolveExit = resolve));
    let fail!: (why: string) => void;
    let portSeen!: (port: number) => void;
    const failed = new Promise<never>((_, reject) => (fail = (why) => reject(new Error(why))));
    const portFromStderr = new Promise<number>((resolve) => (portSeen = resolve));
    failed.catch(() => undefined);

    const proc = spawn(spec.command, spec.args.map((a) => fill(a, false)), { cwd: spec.cwd, env, stdio: ["ignore", "ignore", "pipe"], windowsHide: true });
    child.proc = proc;
    let pending = "";
    proc.stderr!.setEncoding("utf8");
    proc.stderr!.on("data", (chunk: string) => {
      pending += chunk;
      const lines = pending.split(/\r?\n/);
      pending = lines.pop() ?? "";
      if (pending.length > SUPERVISOR_LIMITS.lineChars * 4) {
        lines.push(pending);
        pending = "";
      }
      for (const line of lines) {
        if (!line) continue;
        child.tail.push(redact(line).slice(0, SUPERVISOR_LIMITS.lineChars));
        if (child.tail.length > SUPERVISOR_LIMITS.tailLines) child.tail.shift();
        if (spec.port !== "pick" && child.port === null) {
          const m = spec.port.fromStderr.exec(line);
          if (m && Number(m[1]) > 0 && Number(m[1]) < 65536) portSeen(Number(m[1]));
        }
      }
    });
    proc.on("error", (error: NodeJS.ErrnoException) => {
      // ENOENT, EACCES: nothing ran.
      child.tail.push(`spawn failed: ${error.code ?? "error"}`);
      fail("spawn");
      resolveExit();
    });
    // "close", not "exit": the last stderr lines (the reason of a crash) have been read by then.
    proc.on("close", (code, signal) => {
      this.log.info({ key, code, signal, ms: Date.now() - startedAt }, "component process ended");
      child.proc = null;
      if (!child.stopping) {
        child.state = "failed";
        this.changed(key);
      }
      fail("exited");
      resolveExit();
    });

    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error("timeout")), spec.readyMs)));
    deadline.catch(() => undefined);
    try {
      const port = picked ?? (await Promise.race([portFromStderr, failed, deadline]));
      child.port = port;
      if (spec.health) await Promise.race([waitHealthy(port, spec.health, () => child.state !== "starting" || child.stopping), failed, deadline]);
      else if (picked !== null) await Promise.race([new Promise((r) => proc.once("spawn", r)), failed, deadline]);
      if (child.state !== "starting") throw new Error("stopped");
      child.state = "running";
      this.log.info({ key, ms: Date.now() - startedAt }, "component process ready");
      this.changed(key);
      return { port, secret: child.secret };
    } catch (error) {
      if (!child.stopping) {
        child.state = "failed";
        this.log.warn({ key, why: (error as Error).message, ms: Date.now() - startedAt }, "component process did not start");
      }
      child.proc?.kill("SIGKILL");
      this.changed(key);
      throw new Error(`process ${key} did not start`, { cause: error });
    } finally {
      clearTimeout(timer);
    }
  }
}

async function waitHealthy(port: number, path: string, gaveUp: () => boolean): Promise<void> {
  for (;;) {
    if (gaveUp()) return;
    const ok = await fetch(`http://127.0.0.1:${port}${path}`, { signal: AbortSignal.timeout(2_000), redirect: "manual" }).then(
      async (res) => {
        await res.body?.cancel();
        return res.status === 200;
      },
      () => false,
    );
    if (ok) return;
    await new Promise((r) => setTimeout(r, SUPERVISOR_LIMITS.healthEveryMs));
  }
}

/** A port free on 127.0.0.1 right now (the child binds it a moment later). */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => (typeof address === "object" && address ? resolve(address.port) : reject(new Error("no port"))));
    });
  });
}
