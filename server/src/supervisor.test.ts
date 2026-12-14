import type { FastifyBaseLogger } from "fastify";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { type ChildSpec, SUPERVISOR_LIMITS, Supervisor } from "./supervisor.js";

// The child is this same Node running a tiny script, so the test needs nothing installed.
const dir = mkdtempSync(join(process.env.DATA_DIR ?? tmpdir(), "philotes-supervisor-"));
const script = join(dir, "child.mjs");
writeFileSync(
  script,
  `import { createServer } from "node:http";
import { writeFileSync } from "node:fs";
const mode = process.env.MODE;
if (process.env.RAN) writeFileSync(process.env.RAN, "ran");
if (mode === "leak") process.stderr.write("env " + process.env.CHILD_SECRET + " " + process.env.TOKEN + "\\n");
process.stderr.write("pid " + process.pid + "\\n");
process.stderr.write("argv " + process.argv.slice(2).join(" ") + "\\n");
if (mode === "crash") { process.stderr.write("loading model\\nerror: out of memory\\n"); process.exit(3); }
if (mode === "stubborn") process.on("SIGTERM", () => process.stderr.write("ignoring SIGTERM\\n"));
let ready = false;
setTimeout(() => (ready = true), 300);
const server = createServer((req, res) => {
  if (req.url === "/health") return res.writeHead(ready ? 200 : 503).end();
  if (req.url === "/secret") return res.end(process.env.CHILD_SECRET);
  res.writeHead(404).end();
});
server.listen(mode === "line" ? 0 : Number(process.argv[2]), "127.0.0.1", () => {
  if (mode === "line") process.stderr.write("tool ouvindo em 127.0.0.1:" + server.address().port + "\\n");
  if (mode === "dies") setTimeout(() => { process.stderr.write("segfault in worker\\n"); process.exit(1); }, 500);
});
`,
);

const logged: unknown[] = [];
const log = Object.fromEntries(["info", "warn", "error", "debug"].map((level) => [level, (...args: unknown[]) => logged.push(args)])) as unknown as FastifyBaseLogger;
const spec = (mode: string, overrides: Partial<ChildSpec> = {}): ChildSpec => ({
  command: process.execPath,
  args: [script, "{port}"],
  env: { MODE: mode, CHILD_SECRET: "{secret}" },
  cwd: dir,
  port: "pick",
  health: "/health",
  readyMs: 10_000,
  ...overrides,
});
const pidOf = (tail: string[]) => Number(tail.find((l) => l.startsWith("pid "))!.slice(4));
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

let supervisor = new Supervisor(log);
afterEach(async () => {
  await supervisor.stopAll();
  supervisor = new Supervisor(log);
  SUPERVISOR_LIMITS.stopGraceMs = 3_000;
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("supervisor", () => {
  it("starts on a picked port, ready once the health URL answers 200; the secret goes in the environment only", async () => {
    const changes: string[] = [];
    supervisor.onChange((key) => changes.push(`${key}:${supervisor.state(key)?.state ?? "gone"}`));
    const { port, secret } = await supervisor.start("gemma-4-e2b", spec("health"));
    expect(supervisor.state("gemma-4-e2b")?.state).toBe("running");
    expect(changes).toEqual(["gemma-4-e2b:starting", "gemma-4-e2b:running"]);
    expect(secret).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await (await fetch(`http://127.0.0.1:${port}/secret`)).text()).toBe(secret);
    // Asking again while it runs gives the same process.
    expect(await supervisor.start("gemma-4-e2b", spec("health"))).toEqual({ port, secret });

    const tail = supervisor.state("gemma-4-e2b")!.stderrTail;
    expect(tail).toContain(`argv ${port}`);
    expect(tail.join("\n")).not.toContain(secret);
    expect(JSON.stringify(logged)).not.toContain(secret);
  });

  it("reads the port from a stderr line and is ready when it is seen", async () => {
    const { port } = await supervisor.start("icloud-bridge", spec("line", { args: [script], port: { fromStderr: /ouvindo em [^\s]+:(\d+)/ }, health: null }));
    expect(port).toBeGreaterThan(0);
    expect((await fetch(`http://127.0.0.1:${port}/health`)).status).toBeLessThan(600);
  });

  it("a child that exits before it is ready fails the start, with its last stderr lines", async () => {
    await expect(supervisor.start("whisper-large-v3-turbo", spec("crash"))).rejects.toThrow();
    const state = supervisor.state("whisper-large-v3-turbo")!;
    expect(state.state).toBe("failed");
    expect(state.stderrTail).toContain("error: out of memory");
    // The stderr itself is never logged.
    expect(JSON.stringify(logged)).not.toContain("out of memory");
  });

  it("a child that dies after it was ready is marked failed, and the next start tries once more", async () => {
    await supervisor.start("gemma-4-e4b", spec("dies"));
    await vi.waitFor(() => expect(supervisor.state("gemma-4-e4b")?.state).toBe("failed"), { timeout: 5_000 });
    expect(supervisor.state("gemma-4-e4b")!.stderrTail).toContain("segfault in worker");
    await supervisor.start("gemma-4-e4b", spec("health"));
    expect(supervisor.state("gemma-4-e4b")?.state).toBe("running");
  });

  it("a missing executable is a failed start", async () => {
    await expect(supervisor.start("llama", spec("health", { command: join(dir, "nothing-here") }))).rejects.toThrow();
    expect(supervisor.state("llama")).toMatchObject({ state: "failed", stderrTail: ["spawn failed: ENOENT"] });
  });

  it("not ready within readyMs fails and the child is killed", async () => {
    await expect(supervisor.start("bonsai-27b", spec("health", { health: "/never", readyMs: 800 }))).rejects.toThrow();
    const pid = pidOf(supervisor.state("bonsai-27b")!.stderrTail);
    await vi.waitFor(() => expect(alive(pid)).toBe(false));
  });

  it("stopAll (the app's shutdown) ends every child; one that ignores SIGTERM is killed after the grace", async () => {
    SUPERVISOR_LIMITS.stopGraceMs = 300;
    await supervisor.start("gemma-4-e2b", spec("health"));
    await supervisor.start("embeddinggemma-2", spec("stubborn"));
    const pids = ["gemma-4-e2b", "embeddinggemma-2"].map((key) => pidOf(supervisor.state(key)!.stderrTail));
    await supervisor.stopAll();
    for (const pid of pids) expect(alive(pid)).toBe(false);
    expect(supervisor.state("gemma-4-e2b")).toBeNull();
  });

  it("a start asked for while the process is being stopped gets a new process, not the one that is ending", async () => {
    await supervisor.start("m", spec("stubborn"));
    const firstPid = pidOf(supervisor.state("m")!.stderrTail);
    const stopping = supervisor.stop("m"); // SIGTERM is ignored: the grace period runs
    const second = await supervisor.start("m", spec("plain"));
    await stopping;
    expect(alive(firstPid)).toBe(false);
    expect(supervisor.state("m")?.state).toBe("running");
    expect(pidOf(supervisor.state("m")!.stderrTail)).not.toBe(firstPid);
    expect((await fetch(`http://127.0.0.1:${second.port}/health`)).status).toBe(200);
  }, 15_000);

  it("a stop that arrives while the port is being picked starts no process", async () => {
    const ran = join(dir, "ran-after-stop");
    const start = supervisor.start("gemma-4-e2b", spec("health", { env: { MODE: "health", RAN: ran } }));
    start.catch(() => undefined);
    await supervisor.stop("gemma-4-e2b");
    await expect(start).rejects.toThrow("did not start");
    await new Promise((r) => setTimeout(r, 500));
    expect(existsSync(ran)).toBe(false);
    expect(supervisor.state("gemma-4-e2b")).toBeNull();
  });

  it("after stopAll nothing starts any more (a boot hook that comes late)", async () => {
    await supervisor.stopAll();
    await expect(supervisor.start("icloud-bridge", spec("health"))).rejects.toThrow("did not start");
    expect(supervisor.state("icloud-bridge")).toBeNull();
  });

  it("a child that prints its secrets does not put them in the tail the screen shows", async () => {
    const token = "a-long-lived-token-0123456789";
    await supervisor.start("icloud-bridge", spec("leak", { env: { MODE: "leak", CHILD_SECRET: "{secret}", TOKEN: token } }));
    const tail = supervisor.state("icloud-bridge")!.stderrTail.join("\n");
    expect(tail).toContain("env <hidden> <hidden>");
    expect(tail).not.toContain(token);
  });
});
