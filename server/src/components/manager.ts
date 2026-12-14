// The components manager (v0.9): what is installed is what is on disk (`<id>/<version>/` exists); the install job,
// its progress and the last failures live in memory. One job, one component at a time.
import {
  type ComponentArtifact,
  type ComponentCatalogEntry,
  type ComponentFailureReason,
  type ComponentId,
  type ComponentItem,
  type ComponentLicence,
  type ComponentPhase,
  type ComponentsAnswer,
  type ComponentState,
  type ComponentUnavailableReason,
  aiModelIds,
  componentIds,
  type PlatformKey,
} from "@philotes/shared";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { chmod, lstat, mkdir, readdir, readlink, rename, rm, stat, statfs } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { FastifyBaseLogger } from "fastify";
import { AppError } from "../lib/errors.js";
import { publish as publishEvent } from "../lib/events.js";
import type { Supervisor } from "../supervisor.js";
import { CATALOG } from "./catalog.js";
import { artifactHex, ComponentFailure, downloadArtifact } from "./download.js";
import type { ComponentHooks } from "./hooks.js";
import { componentsDir, platformKey, tarCommand } from "./platform.js";

// shortcut: the connector's npm tarballs have no size in the lockfile; 200 MiB is assumed for the free-space check.
// Upgrade when the manifest records sizes.
const UNKNOWN_SIZE = 200 * 1024 * 1024;
const PROGRESS_EVERY_MS = 1_000;

export type ComponentManagerOptions = {
  dataDir: string;
  log: FastifyBaseLogger;
  supervisor: Supervisor;
  hooks: Partial<Record<ComponentId, ComponentHooks>>;
  /** Tests: a catalog of tiny artifacts. */
  catalog?: Record<ComponentId, ComponentCatalogEntry>;
  /** Tests: another system. Undefined = this one. */
  platform?: PlatformKey | null;
  fetch?: typeof fetch;
};

type Resolved = { version: string; artifacts: ComponentArtifact[] | null; licences: ComponentLicence[]; unavailable: ComponentUnavailableReason | null };
type Running = { id: ComponentId; phase: ComponentPhase; received: Map<string, number>; abort: AbortController; done: Promise<void> };

export class ComponentManager {
  readonly root: string;
  private readonly catalog: Record<ComponentId, ComponentCatalogEntry>;
  private readonly platform: PlatformKey | null;
  private readonly fetch: typeof fetch;
  private readonly queue: ComponentId[] = [];
  private running: Running | null = null;
  private runner: Promise<void> | null = null;
  private readonly failures = new Map<ComponentId, { reason: ComponentFailureReason; at: string }>();
  private readonly restartNeeded = new Set<ComponentId>();
  private readonly lastProgress = new Map<ComponentId, number>();
  private closed = false;
  private mutations: Promise<unknown> = Promise.resolve();
  private booting: Promise<void> = Promise.resolve();

  constructor(private readonly options: ComponentManagerOptions) {
    this.root = componentsDir(options.dataDir);
    this.catalog = options.catalog ?? CATALOG;
    this.platform = options.platform === undefined ? platformKey() : options.platform;
    this.fetch = options.fetch ?? ((input, init) => fetch(input, init));
  }

  entry(id: ComponentId): ComponentCatalogEntry {
    return this.catalog[id];
  }

  /** The folder of the installed version (exists only when installed). */
  dir(id: ComponentId): string {
    return join(this.root, id, this.resolve(id).version);
  }

  isInstalled(id: ComponentId): boolean {
    return existsSync(this.dir(id));
  }

  /** This platform's artifacts of an installed component (the executable's `path` is in them). */
  artifacts(id: ComponentId): ComponentArtifact[] {
    return this.resolve(id).artifacts ?? [];
  }

  private resolve(id: ComponentId, seen: ComponentId[] = []): Resolved {
    const entry = this.catalog[id];
    const hooks = this.options.hooks[id];
    const own = [{ ...entry.licence, packages: [] }];
    if (entry.artifacts === "manifest") {
      const manifest = hooks?.artifacts?.() ?? null;
      if (!manifest) return { version: entry.version, artifacts: null, licences: own, unavailable: "not_packaged" };
      return { version: manifest.version, artifacts: manifest.artifacts, licences: manifest.licences, unavailable: this.platform ? null : "unsupported_platform" };
    }
    const unavailable = (reason: ComponentUnavailableReason): Resolved => ({ version: entry.version, artifacts: null, licences: own, unavailable: reason });
    if (!this.platform) return unavailable("unsupported_platform");
    const artifacts = "any" in entry.artifacts ? entry.artifacts.any : entry.artifacts[this.platform as PlatformKey];
    if (!artifacts?.length) return unavailable(entry.unavailable?.[this.platform] ?? "no_build");
    if (artifacts.some((a) => a.type !== "npm" && !a.sha256)) return unavailable("no_checksum");
    if (entry.needs.some((need) => !seen.includes(need) && this.resolve(need, [...seen, id]).unavailable)) return unavailable("needs_unavailable");
    return { version: entry.version, artifacts, licences: own, unavailable: null };
  }

  private included(id: ComponentId): boolean {
    return this.options.hooks[id]?.included?.() ?? false;
  }

  private inJob(id: ComponentId): boolean {
    return this.running?.id === id || this.queue.includes(id);
  }

  private stateOf(id: ComponentId, resolved: Resolved): ComponentState {
    if (this.included(id)) return "included";
    if (resolved.unavailable) return "unavailable";
    if (this.running?.id === id) return "installing";
    if (this.queue.includes(id)) return "queued";
    const installed = existsSync(join(this.root, id, resolved.version));
    if (installed) return this.restartNeeded.has(id) ? "restart_needed" : "installed";
    return this.failures.has(id) ? "failed" : "not_installed";
  }

  private sizeOf(resolved: Resolved): number | null {
    if (!resolved.artifacts) return null;
    let total = 0;
    for (const artifact of resolved.artifacts) {
      if (artifact.size === null) return null;
      total += artifact.size;
    }
    return total;
  }

  async list(): Promise<ComponentsAnswer> {
    const freeBytes = await this.freeBytes();
    const installed = componentIds.filter((id) => !this.resolve(id).unavailable && this.isInstalled(id));
    const items: ComponentItem[] = [];
    for (const id of componentIds) {
      const entry = this.catalog[id];
      const resolved = this.resolve(id);
      const state = this.stateOf(id, resolved);
      const size = state === "unavailable" ? null : this.sizeOf(resolved);
      const running = this.running?.id === id ? this.running : null;
      items.push({
        id,
        kind: entry.kind,
        group: entry.group,
        version: resolved.version,
        licences: resolved.licences,
        size,
        needs: entry.needs,
        neededBy: installed.filter((other) => this.catalog[other].needs.includes(id)),
        // Everything in the catalog was only ever run on Linux x64: on another system it is all untested.
        untested: entry.untested || this.platform !== "linux-x64",
        state,
        unavailableReason: state === "unavailable" ? resolved.unavailable : null,
        progress: running ? { phase: running.phase, receivedBytes: sum(running.received), totalBytes: size } : null,
        failure: state === "failed" ? this.failures.get(id)! : null,
        process: entry.kind === "model" || entry.kind === "service" ? (this.options.supervisor.state(id) ?? { state: "stopped", stderrTail: [] }) : null,
        ai: entry.ai ? { capabilities: entry.ai.capabilities, ramBytes: entry.ai.ramBytes } : null,
        bridgeLink: id === "icloud-bridge" ? ((await this.options.hooks[id]?.bridgeLink?.().catch(() => "none" as const)) ?? "none") : null,
      });
    }
    return { platform: this.platform, freeBytes, items };
  }

  private async freeBytes(): Promise<number | null> {
    try {
      await mkdir(this.root, { recursive: true });
      const s = await statfs(this.root);
      return Number(s.bavail) * Number(s.bsize);
    } catch {
      return null;
    }
  }

  /**
   * install, cancel and remove run one after the other: each reads the queue and the disk, waits (free space, a
   * process stopping) and then changes them, and two at once would both act on the state the other is changing.
   */
  private serial<T>(work: () => Promise<T>): Promise<T> {
    const run = this.mutations.then(work, work);
    this.mutations = run.catch(() => undefined);
    return run;
  }

  /** Queues the component and its missing needs; answers the list (the route says 202). */
  install(id: ComponentId): Promise<ComponentsAnswer> {
    return this.serial(() => this.installNow(id));
  }

  private async installNow(id: ComponentId): Promise<ComponentsAnswer> {
    const resolved = this.resolve(id);
    if (this.included(id)) throw new AppError(409, "COMPONENT_INCLUDED", "This component is part of this installation");
    if (resolved.unavailable) throw new AppError(409, "COMPONENT_UNAVAILABLE", "This component is not available on this system", { reason: resolved.unavailable });
    const state = this.stateOf(id, resolved);
    if (state === "installed" || state === "restart_needed" || state === "queued" || state === "installing") return this.list();

    const plan: ComponentId[] = [];
    const visit = (current: ComponentId) => {
      const needs = componentIds.filter((other) => this.catalog[current].needs.includes(other));
      for (const need of needs) visit(need);
      if (!plan.includes(current) && !this.inJob(current) && !this.isInstalled(current)) plan.push(current);
    };
    visit(id);

    const freeBytes = await this.freeBytes();
    if (freeBytes !== null) {
      const job = [...(this.running ? [this.running.id] : []), ...this.queue, ...plan];
      const wanted = job.flatMap((each) => this.resolve(each).artifacts ?? []);
      // An unknown size (the connector's 189 tarballs) counts once per component, not once per tarball.
      const toDownload = job.reduce((total, each) => total + (this.sizeOf(this.resolve(each)) ?? UNKNOWN_SIZE), 0);
      const onDisk = await this.bytesOnDisk(new Set(wanted.map(artifactHex)));
      const neededBytes = 2 * Math.max(0, toDownload - onDisk);
      if (freeBytes < neededBytes) throw new AppError(507, "COMPONENT_NO_SPACE", "Not enough free disk space", { neededBytes, freeBytes });
    }

    for (const each of plan) {
      this.failures.delete(each);
      this.queue.push(each);
      this.publish(each);
    }
    this.runner ??= this.run().finally(() => (this.runner = null));
    return this.list();
  }

  private async bytesOnDisk(hexes: Set<string>): Promise<number> {
    let total = 0;
    for (const name of await readdir(this.downloadsDir()).catch(() => [] as string[])) {
      if (!hexes.has(name.replace(/\.part$/, ""))) continue;
      total += await stat(join(this.downloadsDir(), name)).then((s) => s.size, () => 0);
    }
    return total;
  }

  /** Aborts the component's install (or drops it from the queue), with the queued components that need it. */
  cancel(id: ComponentId): Promise<ComponentsAnswer> {
    return this.serial(() => this.cancelNow(id));
  }

  private async cancelNow(id: ComponentId): Promise<ComponentsAnswer> {
    this.dropDependents(id);
    const index = this.queue.indexOf(id);
    if (index >= 0) {
      this.queue.splice(index, 1);
      this.publish(id);
    }
    if (this.running?.id === id) {
      const running = this.running;
      running.abort.abort(new Error("cancelled"));
      await running.done;
    }
    return this.list();
  }

  remove(id: ComponentId, options: { deleteData: boolean }): Promise<ComponentsAnswer> {
    return this.serial(() => this.removeNow(id, options));
  }

  private async removeNow(id: ComponentId, options: { deleteData: boolean }): Promise<ComponentsAnswer> {
    if (this.included(id)) throw new AppError(409, "COMPONENT_INCLUDED", "This component is part of this installation");
    if (this.inJob(id)) throw new AppError(409, "COMPONENT_BUSY", "This component is being installed");
    const neededBy = componentIds.filter((other) => this.catalog[other].needs.includes(id) && !this.resolve(other).unavailable && this.isInstalled(other));
    if (neededBy.length) throw new AppError(409, "COMPONENT_NEEDED", "Other installed components need this one", { neededBy });
    // A running .exe and its DLLs cannot be deleted on Windows. Processes are keyed by model, and a GPU runtime is
    // needed by none (it replaces its base build), so removing any runtime stops every model's process first.
    await this.options.supervisor.stop(id);
    if (this.catalog[id].kind === "runtime") await Promise.all(aiModelIds.map((model) => this.options.supervisor.stop(model)));
    await this.options.hooks[id]?.beforeRemove?.(options);
    await rm(join(this.root, id), { recursive: true, force: true });
    await this.dropDownloads(id);
    this.failures.delete(id);
    this.restartNeeded.delete(id);
    this.options.log.info({ component: id }, "component removed");
    this.publish(id);
    return this.list();
  }

  /** At start: wipes what an interrupted install left half-assembled, then runs the boot hooks. */
  boot(): Promise<void> {
    // Kept, so close() waits for it: main.ts does not await the boot.
    return (this.booting = this.bootNow());
  }

  private async bootNow(): Promise<void> {
    await rm(this.stagingDir(), { recursive: true, force: true });
    for (const id of componentIds) {
      if (this.closed) return;
      const boot = this.options.hooks[id]?.boot;
      if (!boot || this.resolve(id).unavailable || !this.isInstalled(id)) continue;
      await boot(this.dir(id)).catch((error: Error) => this.options.log.warn({ component: id, err: { message: error.message } }, "component boot failed"));
    }
  }

  /** app.close: the job stops where it is (partial downloads are kept for the next install). */
  async close(): Promise<void> {
    this.closed = true;
    this.queue.length = 0;
    const running = this.running;
    if (running) {
      running.abort.abort(new Error("closing"));
      await running.done;
    }
    await this.booting.catch(() => undefined);
  }

  private downloadsDir(): string {
    return join(this.root, ".downloads");
  }

  private stagingDir(): string {
    return join(this.root, ".staging");
  }

  private publish(id: ComponentId): void {
    publishEvent({ type: "component", id });
  }

  private progress(running: Running): void {
    const now = Date.now();
    if (now - (this.lastProgress.get(running.id) ?? 0) < PROGRESS_EVERY_MS) return;
    this.lastProgress.set(running.id, now);
    this.publish(running.id);
  }

  /** Drops the queued components that need `id`, directly or through another. */
  private dropDependents(id: ComponentId): void {
    const needsIt = (other: ComponentId): boolean => this.catalog[other].needs.some((need) => need === id || needsIt(need));
    for (const other of [...this.queue]) {
      if (!needsIt(other)) continue;
      this.queue.splice(this.queue.indexOf(other), 1);
      this.publish(other);
    }
  }

  private async dropDownloads(id: ComponentId): Promise<void> {
    const hexes = new Set((this.resolve(id).artifacts ?? []).map(artifactHex));
    for (const name of await readdir(this.downloadsDir()).catch(() => [] as string[])) {
      if (hexes.has(name.replace(/\.part$/, ""))) await rm(join(this.downloadsDir(), name), { force: true });
    }
  }

  private async run(): Promise<void> {
    while (this.queue.length && !this.closed) {
      const id = this.queue.shift()!;
      let finish!: () => void;
      const running: Running = { id, phase: "download", received: new Map(), abort: new AbortController(), done: new Promise((r) => (finish = r)) };
      this.running = running;
      this.publish(id);
      try {
        await this.installOne(running);
        this.options.log.info({ component: id }, "component installed");
      } catch (error) {
        await rm(join(this.stagingDir(), `${id}-${this.resolve(id).version}`), { recursive: true, force: true }).catch(() => undefined);
        if (running.abort.signal.aborted) {
          // Cancelled: its partial files go; closing: they stay for the next install.
          if (!this.closed) await this.dropDownloads(id);
        } else {
          const reason = error instanceof ComponentFailure ? error.reason : "setup_failed";
          if (!(error instanceof ComponentFailure)) this.options.log.warn({ component: id, err: { message: (error as Error).message } }, "component install failed");
          else this.options.log.warn({ component: id, reason }, "component install failed");
          this.failures.set(id, { reason, at: new Date().toISOString() });
          this.dropDependents(id);
        }
      } finally {
        this.running = null;
        finish();
        this.publish(id);
      }
    }
  }

  private async installOne(running: Running): Promise<void> {
    const { id } = running;
    const resolved = this.resolve(id);
    if (!resolved.artifacts) throw new ComponentFailure("setup_failed");
    const signal = running.abort.signal;
    await mkdir(this.downloadsDir(), { recursive: true });
    // Files of no component still in the job are leftovers (a cancelled or replaced download).
    const kept = new Set([id, ...this.queue].flatMap((each) => (this.resolve(each).artifacts ?? []).map(artifactHex)));
    for (const name of await readdir(this.downloadsDir())) {
      if (!kept.has(name.replace(/\.part$/, ""))) await rm(join(this.downloadsDir(), name), { force: true });
    }

    const files: string[] = [];
    for (const artifact of resolved.artifacts) {
      const hex = artifactHex(artifact);
      files.push(
        await downloadArtifact(artifact, {
          dir: this.downloadsDir(),
          fetch: this.fetch,
          signal,
          onProgress: (bytes) => {
            running.received.set(hex, bytes);
            this.progress(running);
          },
          onPhase: (phase) => {
            if (running.phase === phase) return;
            running.phase = phase;
            this.publish(id);
          },
        }),
      );
    }

    running.phase = "unpack";
    this.publish(id);
    const staging = join(this.stagingDir(), `${id}-${resolved.version}`);
    await rm(staging, { recursive: true, force: true });
    await mkdir(staging, { recursive: true });
    for (const [index, artifact] of resolved.artifacts.entries()) {
      const downloaded = files[index]!;
      const target = join(staging, artifact.path);
      if (artifact.type === "file") {
        await mkdir(dirname(target), { recursive: true });
        await rename(downloaded, target);
        if (artifact.executable && process.platform !== "win32") await chmod(target, 0o755);
      } else if (artifact.type === "npm") {
        await mkdir(target, { recursive: true });
        // Some npm tarballs store directories without the x bit (pngjs: drw-rw-rw-); npm fixes modes as it unpacks.
        // GNU tar would refuse to write inside them unless it sets directory modes last (bsdtar always does).
        await this.tar(["-xzf", downloaded, "--strip-components=1", "-C", target, ...(process.platform === "linux" ? ["--delay-directory-restore"] : [])], signal);
        if (process.platform !== "win32") await npmModes(target);
        // The same tarball can sit at several paths (16 nested copies of one zod in the connector): kept until its last.
        if (!files.slice(index + 1).includes(downloaded)) await rm(downloaded, { force: true });
        // Checked now, not at the end: the next package is unpacked inside this one's folders, and a link left
        // here would carry that write outside the staging folder.
        await assertContained(staging, target);
      } else {
        await this.tar(["-xf", downloaded, "-C", staging], signal);
        if (!files.slice(index + 1).includes(downloaded)) await rm(downloaded, { force: true });
        await assertContained(staging);
      }
    }
    for (const artifact of resolved.artifacts) {
      if (artifact.type === "npm" || artifact.type === "file") continue;
      const target = join(staging, artifact.path);
      const info = await lstat(target).catch(() => null);
      if (!info?.isFile()) throw new ComponentFailure("unpack_failed");
      if (process.platform !== "win32") await chmod(target, 0o755);
    }

    const hooks = this.options.hooks[id];
    if (hooks?.setup) {
      running.phase = "setup";
      this.publish(id);
      try {
        await hooks.setup(staging);
      } catch (error) {
        this.options.log.warn({ component: id, err: { message: (error as Error).message } }, "component setup failed");
        throw new ComponentFailure("setup_failed");
      }
    }
    if (signal.aborted) throw signal.reason;

    const home = join(this.root, id);
    const final = join(home, resolved.version);
    await rm(final, { recursive: true, force: true });
    await mkdir(home, { recursive: true });
    await rename(staging, final);
    for (const name of await readdir(home)) {
      if (name !== resolved.version) await rm(join(home, name), { recursive: true, force: true });
    }
    await this.dropDownloads(id);
    const after = await hooks?.afterInstall?.(final);
    if (after?.restartNeeded) this.restartNeeded.add(id);
    else this.restartNeeded.delete(id);
  }

  /** The system tar; its stderr carries paths and is never logged, its exit code is. */
  private tar(args: string[], signal: AbortSignal): Promise<void> {
    return new Promise((resolvePromise, reject) => {
      const child = spawn(tarCommand(), args, { stdio: ["ignore", "ignore", "ignore"], signal, windowsHide: true });
      child.on("error", (error: NodeJS.ErrnoException) => {
        if (signal.aborted) return reject(signal.reason);
        this.options.log.warn({ code: error.code }, "tar did not run");
        reject(new ComponentFailure("unpack_failed"));
      });
      child.on("close", (code) => {
        if (signal.aborted) return reject(signal.reason);
        if (code === 0) return resolvePromise();
        this.options.log.warn({ code }, "tar failed");
        reject(new ComponentFailure("unpack_failed"));
      });
    });
  }
}

/** What npm gives an unpacked package: directories 0755, files readable by all (exec bits kept). */
async function npmModes(dir: string): Promise<void> {
  await chmod(dir, 0o755);
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) await npmModes(path);
    else if (entry.isFile()) await chmod(path, ((await stat(path)).mode & 0o777) | 0o644);
  }
}

function sum(map: Map<string, number>): number {
  let total = 0;
  for (const value of map.values()) total += value;
  return total;
}

/**
 * tar refuses `..` and strips a leading `/`, but it still creates a symlink that points outside the folder (only a
 * write through it fails). Such a link would let a later chmod or a start reach outside: refuse the archive.
 */
async function assertContained(root: string, from: string = root): Promise<void> {
  const inside = (path: string) => {
    const rel = relative(root, path);
    return rel === "" || (!rel.startsWith(`..${sep}`) && rel !== ".." && !isAbsolute(rel));
  };
  const walk = async (dir: string): Promise<void> => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isSymbolicLink()) {
        if (!inside(resolve(dir, await readlink(path)))) throw new ComponentFailure("unpack_failed");
      } else if (entry.isDirectory()) await walk(path);
    }
  };
  await walk(from);
}
