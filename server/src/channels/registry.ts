// Channel drivers known to this process. The demo driver is built in; optional connectors are workspace
// packages loaded with a dynamic import that may fail: a missing connector only means its channel is not offered.
// The WhatsApp connector can also be an installed component (v0.9, the portable folder): its packages under
// <DATA_DIR>/components/whatsapp-connector/<version>/, our own code copied there from the app.
import { type ConnectorManifest, connectorManifestSchema } from "@philotes/shared";
import { existsSync, readFileSync } from "node:fs";
import { cp, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { FastifyBaseLogger } from "fastify";
import { componentsDir } from "../components/platform.js";
import { demoDriver } from "./demo.js";
import type { ChannelDriver } from "./types.js";

/** Package names of the optional connectors; each default-exports a ChannelDriver. */
export const CONNECTOR_PACKAGES = ["@philotes/connector-whatsapp"] as const;

/**
 * The app's own copy of the WhatsApp connector: `connectors/whatsapp/` beside `server/` (dist, package.json, the patch
 * script and, in the portable folder, component-manifest.json). The same depth from `src/channels` and `dist/channels`.
 * Mutable for tests.
 */
export const CONNECTOR_APP = { dir: fileURLToPath(new URL("../../../connectors/whatsapp/", import.meta.url)) };

const drivers = new Map<string, ChannelDriver>([[demoDriver.channel, demoDriver]]);

export function registerDriver(driver: ChannelDriver): void {
  drivers.set(driver.channel, driver);
}

/** The installed connector was removed. Its module stays in memory (ES modules cannot be unloaded), unused. */
export function unregisterDriver(channel: string): void {
  drivers.delete(channel);
}

export function getDriver(channel: string): ChannelDriver | undefined {
  return drivers.get(channel);
}

export function listDrivers(): ChannelDriver[] {
  return [...drivers.values()];
}

const isDriver = (value: unknown): value is ChannelDriver =>
  !!value && typeof (value as ChannelDriver).channel === "string" && typeof (value as ChannelDriver).start === "function";

export async function loadConnectors(log: FastifyBaseLogger, options: { dataDir?: string; packages?: readonly string[] } = {}): Promise<void> {
  for (const name of options.packages ?? CONNECTOR_PACKAGES) {
    let module: { default?: unknown };
    try {
      module = (await import(name)) as { default?: unknown };
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code === "ERR_MODULE_NOT_FOUND" && String((error as Error).message).includes(name)) {
        log.debug({ connector: name }, "connector not installed");
      } else {
        log.warn({ connector: name, err: { message: (error as Error).message, code } }, "connector failed to load");
      }
      continue;
    }
    if (isDriver(module.default)) registerDriver(module.default);
    else log.warn({ connector: name }, "connector does not export a channel driver");
  }
  if (drivers.has("whatsapp") || !options.dataDir) return;
  const manifest = readConnectorManifest();
  const dir = manifest && join(componentsDir(options.dataDir), "whatsapp-connector", manifest.version);
  if (!dir || !existsSync(dir)) return;
  try {
    await loadInstalledConnector(dir);
  } catch (error) {
    log.warn({ connector: "whatsapp-connector", err: { message: (error as Error).message, code: (error as { code?: string }).code } }, "installed connector failed to load");
  }
}

let manifestCache: { path: string; manifest: ConnectorManifest | null } | null = null;

/**
 * The app's connector manifest (portable folder only); null when absent or not valid. Read once: it changes only with
 * an app update, which is a restart (the components list asks for it many times per request).
 */
export function readConnectorManifest(): ConnectorManifest | null {
  const path = join(CONNECTOR_APP.dir, "component-manifest.json");
  if (manifestCache?.path === path) return manifestCache.manifest;
  let manifest: ConnectorManifest | null = null;
  try {
    manifest = connectorManifestSchema.parse(JSON.parse(readFileSync(path, "utf8")));
  } catch {
    // Absent outside the portable folder; a broken one reads the same: `not_packaged`.
  }
  manifestCache = { path, manifest };
  return manifest;
}

/**
 * The connector resolves `@philotes/server/channels` from its folder to this file: the module instance the server itself
 * uses, so `instanceof ChannelRejectedError` keeps working and nothing of the server is copied.
 */
export function serverShim(channelsUrl: string = new URL("./index.js", import.meta.url).href): { packageJson: string; channelsJs: string } {
  return {
    packageJson: `${JSON.stringify({ name: "@philotes/server", type: "module", exports: { "./channels": "./channels.js" } })}\n`,
    channelsJs: `export * from ${JSON.stringify(channelsUrl)};\n`,
  };
}

/** Our code into the component folder (dist and package.json; at install also the patch script) and the shim. */
export async function prepareConnectorDir(dir: string, withPatchScript = false): Promise<void> {
  await cp(join(CONNECTOR_APP.dir, "dist"), join(dir, "dist"), { recursive: true, force: true });
  await cp(join(CONNECTOR_APP.dir, "package.json"), join(dir, "package.json"), { force: true });
  if (withPatchScript) await cp(join(CONNECTOR_APP.dir, "scripts", "patch-lib.mjs"), join(dir, "scripts", "patch-lib.mjs"), { force: true });
  const shim = serverShim();
  const shimDir = join(dir, "node_modules", "@philotes", "server");
  await mkdir(shimDir, { recursive: true });
  await writeFile(join(shimDir, "package.json"), shim.packageJson);
  await writeFile(join(shimDir, "channels.js"), shim.channelsJs);
}

/** Refreshes our code in the folder (an app update brings new connector code without a download), imports and registers it. */
export async function loadInstalledConnector(dir: string): Promise<void> {
  await prepareConnectorDir(dir);
  const module = (await import(pathToFileURL(join(dir, "dist", "index.js")).href)) as { default?: unknown };
  if (!isDriver(module.default)) throw new Error("the installed connector does not export a channel driver");
  registerDriver(module.default);
}
