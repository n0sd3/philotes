// What is particular to the WhatsApp connector, the iCloud bridge and ffmpeg (v0.9). Owned by the integrations
// engineer from the hand-over on; the manager only calls these.
import type { ComponentArtifact, ComponentId, ComponentLicence, ConnectorManifest } from "@philotes/shared";
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { delimiter, dirname, join } from "node:path";
import { eq } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import { BRIDGE_OWNER_ID } from "../bridge/client.js";
import type { BridgeRuntime } from "../bridge/runtime.js";
import { getDriver, loadInstalledConnector, prepareConnectorDir, readConnectorManifest, unregisterDriver } from "../channels/registry.js";
import type { ChannelRuntime } from "../channels/runtime.js";
import type { Db } from "../db/client.js";
import { settings } from "../db/schema.js";
import type { SecretBox } from "../lib/secretBox.js";
import type { Supervisor } from "../supervisor.js";
import { CATALOG } from "./catalog.js";
import { platformKey } from "./platform.js";

export type ComponentHooksContext = {
  db: Db;
  secrets: SecretBox;
  log: FastifyBaseLogger;
  dataDir: string;
  supervisor: Supervisor;
  channels: ChannelRuntime;
  bridge: BridgeRuntime;
  /** Tests only: whether the connector counts as part of the app (in the repository it always resolves). */
  connectorIncluded?: boolean;
};

export type ComponentHooks = {
  /** The connector: artifacts from its manifest; null = `not_packaged`. Also gives the version (manifest.version). */
  artifacts?: () => { version: string; artifacts: ComponentArtifact[]; licences: ComponentLicence[] } | null;
  /** The connector: true when "@philotes/connector-whatsapp" resolves from the app itself (Docker, repository). */
  included?: () => boolean;
  /** After the downloads are placed, before the staging folder is renamed. */
  setup?: (stagingDir: string) => Promise<void>;
  /** After the folder is in place. `restartNeeded`: the change waits for a restart. */
  afterInstall?: (dir: string) => Promise<{ restartNeeded: boolean } | void>;
  /** Before the folder is deleted (the process is already stopped). */
  beforeRemove?: (options: { deleteData: boolean }) => Promise<void>;
  /** At start, when installed (main.ts, after listen, in the background). */
  boot?: (dir: string) => Promise<void>;
  /** icloud-bridge: the `bridgeLink` field. */
  bridgeLink?: () => Promise<"managed" | "manual" | "none">;
};

/** Mutable so tests can lower them. */
export const HOOK_LIMITS = { patchMs: 60_000, bridgeReadyMs: 30_000, bridgeReviveGapMs: 60_000 };

/** The `settings` key of the bridge's BRIDGE_TOKEN (sealed); never exported, listed or backed up. */
export const BRIDGE_TOKEN_KEY = "icloud_bridge_token";
const BRIDGE_KEY = "icloud-bridge";

export function createComponentHooks(ctx: ComponentHooksContext): Partial<Record<ComponentId, ComponentHooks>> {
  return { "whatsapp-connector": connectorHooks(ctx), "icloud-bridge": bridgeHooks(ctx), ffmpeg: ffmpegHooks() };
}

// ---- the WhatsApp connector ----

function connectorHooks(ctx: ComponentHooksContext): ComponentHooks {
  let included = ctx.connectorIncluded;
  let built: { manifest: ConnectorManifest; value: ReturnType<NonNullable<ComponentHooks["artifacts"]>> } | null = null;
  return {
    included: () => (included ??= connectorResolves()),
    artifacts: () => {
      const manifest = readConnectorManifest();
      if (!manifest) return null;
      if (built?.manifest !== manifest) {
        const artifacts = manifest.packages.map((p): ComponentArtifact => ({ type: "npm", url: p.resolved, size: null, integrity: p.integrity, path: p.path }));
        built = { manifest, value: { version: manifest.version, artifacts, licences: connectorLicences(manifest) } };
      }
      return built.value;
    },
    setup: async (staging) => {
      await prepareConnectorDir(staging, true);
      await runPatchStep(staging);
    },
    afterInstall: async (dir) => {
      // A copy already loaded in this process (ES modules cannot be unloaded): the new one waits for a restart.
      if (getDriver("whatsapp")) return { restartNeeded: true };
      try {
        await loadInstalledConnector(dir);
      } catch (error) {
        // Left in place it would read "installed" with no WhatsApp channel and no way to try again: it goes, and
        // the install fails.
        await rm(dir, { recursive: true, force: true });
        throw error;
      }
      // The enabled WhatsApp connections that could not start without it.
      void ctx.channels.startAll().catch((error: Error) => ctx.log.error({ err: { message: error.message } }, "starting connections failed"));
    },
    beforeRemove: async () => {
      // Unregistered first: a start asked for while the connections stop finds no driver, instead of running on
      // code whose files are about to go. The running ones keep their driver and are stopped through it.
      unregisterDriver("whatsapp");
      await ctx.channels.stopChannel("whatsapp");
    },
  };
}

function connectorResolves(): boolean {
  try {
    createRequire(import.meta.url).resolve("@philotes/connector-whatsapp");
    return true;
  } catch {
    return false;
  }
}

/** The closure grouped by its declared licence; a package that declares none is under "unknown". */
export function connectorLicences(manifest: ConnectorManifest): ComponentLicence[] {
  const groups = new Map<string, Set<string>>();
  for (const p of manifest.packages) {
    const name = p.license ?? "unknown";
    const set = groups.get(name) ?? new Set<string>();
    set.add(p.path.slice(p.path.lastIndexOf("node_modules/") + "node_modules/".length));
    groups.set(name, set);
  }
  return [...groups]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, packages]) => ({
      name,
      // A plain SPDX id has a page; an expression like "(MIT AND Zlib)" or "unknown" has none.
      url: /^[A-Za-z0-9.+-]+$/.test(name) && name !== "unknown" ? `https://spdx.org/licenses/${name}.html` : null,
      packages: [...packages].sort(),
    }));
}

/** The connector's own patches over its library (scripts/patch-lib.mjs), run by this Node; no package script runs. */
function runPatchStep(dir: string): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(process.execPath, [join(dir, "scripts", "patch-lib.mjs")], { cwd: dir, timeout: HOOK_LIMITS.patchMs, windowsHide: true }, (error) => {
      if (!error) return resolve();
      // Only the exit code: its output names files.
      reject(new Error(`the patch step failed (${error.code ?? error.signal ?? "error"})`));
    });
  });
}

// ---- the iCloud bridge ----

function bridgeHooks(ctx: ComponentHooksContext): ComponentHooks {
  const stateDir = join(ctx.dataDir, "icloud-bridge");
  let installedDir: string | null = null;
  let current: { url: string; token: string } | null = null;
  let lastStart = 0;

  const token = async (): Promise<string> => {
    const [row] = await ctx.db.select().from(settings).where(eq(settings.key, BRIDGE_TOKEN_KEY));
    const sealed = (row?.value as { secret?: unknown } | undefined)?.secret;
    if (typeof sealed === "string") {
      try {
        return ctx.secrets.open(sealed);
      } catch {
        ctx.log.warn("icloud bridge: stored token unreadable; a new one is made");
      }
    }
    const fresh = randomBytes(48).toString("base64url");
    const value = { secret: ctx.secrets.seal(fresh) };
    await ctx.db.insert(settings).values({ key: BRIDGE_TOKEN_KEY, value }).onConflictDoUpdate({ target: settings.key, set: { value, updatedAt: new Date() } });
    return fresh;
  };

  const start = async (dir: string): Promise<void> => {
    installedDir = dir;
    lastStart = Date.now();
    current = null;
    await mkdir(stateDir, { recursive: true });
    const bridgeToken = await token();
    const { port } = await ctx.supervisor.start(BRIDGE_KEY, {
      command: join(dir, process.platform === "win32" ? "icloud-bridge.exe" : "icloud-bridge"),
      args: ["serve"],
      env: { BRIDGE_STATE: stateDir, BRIDGE_LISTEN: "127.0.0.1:0", BRIDGE_TOKEN: bridgeToken, BRIDGE_OWNER: BRIDGE_OWNER_ID },
      cwd: dir,
      port: { fromStderr: /ouvindo em [^\s]+:(\d+)/ },
      health: "/health",
      readyMs: HOOK_LIMITS.bridgeReadyMs,
    });
    current = { url: `http://127.0.0.1:${port}`, token: bridgeToken };
    // The port changes at every start. A link the owner typed is kept (saveLink refuses to replace it).
    await ctx.bridge.saveLink(current.url, bridgeToken, true);
  };
  const startLogged = (dir: string) => start(dir).catch((error: Error) => ctx.log.warn({ component: BRIDGE_KEY, err: { message: error.message } }, "icloud bridge did not start"));

  // GET /apple/status: one more start when the process is not running, at most once per gap; a running bridge whose
  // link the owner deleted is linked again.
  ctx.bridge.revive = async () => {
    if (!installedDir) return;
    const state = ctx.supervisor.state(BRIDGE_KEY)?.state;
    if (state === "running" && current) {
      if (!(await ctx.bridge.readLink())) await ctx.bridge.saveLink(current.url, current.token, true);
      return;
    }
    if (state === "starting" || Date.now() - lastStart < HOOK_LIMITS.bridgeReviveGapMs) return;
    await startLogged(installedDir);
  };

  return {
    boot: startLogged,
    afterInstall: async (dir) => void (await startLogged(dir)),
    beforeRemove: async ({ deleteData }) => {
      installedDir = null;
      current = null;
      // Again: a status call between the manager's stop and here may have revived it.
      await ctx.supervisor.stop(BRIDGE_KEY);
      await ctx.bridge.removeLink(true);
      if (!deleteData) return;
      await rm(stateDir, { recursive: true, force: true });
      await ctx.db.delete(settings).where(eq(settings.key, BRIDGE_TOKEN_KEY));
    },
    bridgeLink: async () => {
      const link = await ctx.bridge.readLink();
      return !link ? "none" : link.managed ? "managed" : "manual";
    },
  };
}

// ---- ffmpeg ----

/** `dir` first on a PATH value, once. */
export function pathWith(dir: string, path: string | undefined): string {
  return [dir, ...(path ?? "").split(delimiter).filter((entry) => entry && entry !== dir)].join(delimiter);
}

/** A PATH value without `dir`. */
export function pathWithout(dir: string, path: string | undefined): string {
  return (path ?? "")
    .split(delimiter)
    .filter((entry) => entry && entry !== dir)
    .join(delimiter);
}

/**
 * Every `spawn("ffmpeg" | "ffprobe")` (the Matrix audio, the WhatsApp connector's media, the AI conversion) looks the
 * tool up on PATH when it runs: the installed component's bin folder goes first, so it wins over the system's, and
 * without it nothing changes. On Windows process.env is case-insensitive, so this also sets `Path`.
 */
function ffmpegHooks(): ComponentHooks {
  let added: string | null = null;
  const on = async (dir: string) => {
    const key = platformKey();
    const entry = CATALOG.ffmpeg.artifacts;
    const artifact = key && typeof entry === "object" && !("any" in entry) ? entry[key]?.[0] : undefined;
    if (!artifact) return;
    added = join(dir, dirname(artifact.path));
    process.env.PATH = pathWith(added, process.env.PATH);
  };
  return {
    boot: on,
    afterInstall: async (dir) => void (await on(dir)),
    beforeRemove: async () => {
      if (added) process.env.PATH = pathWithout(added, process.env.PATH);
      added = null;
    },
  };
}
