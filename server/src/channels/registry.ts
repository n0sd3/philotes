// Channel drivers known to this process. The demo driver is built in; optional connectors are workspace
// packages loaded with a dynamic import that may fail: a missing connector only means its channel is not offered.
import type { FastifyBaseLogger } from "fastify";
import { demoDriver } from "./demo.js";
import type { ChannelDriver } from "./types.js";

/** Package names of the optional connectors; each default-exports a ChannelDriver. */
export const CONNECTOR_PACKAGES = ["@philotes/connector-whatsapp"] as const;

const drivers = new Map<string, ChannelDriver>([[demoDriver.channel, demoDriver]]);

export function registerDriver(driver: ChannelDriver): void {
  drivers.set(driver.channel, driver);
}

export function getDriver(channel: string): ChannelDriver | undefined {
  return drivers.get(channel);
}

export function listDrivers(): ChannelDriver[] {
  return [...drivers.values()];
}

const isDriver = (value: unknown): value is ChannelDriver =>
  !!value && typeof (value as ChannelDriver).channel === "string" && typeof (value as ChannelDriver).start === "function";

export async function loadConnectors(log: FastifyBaseLogger, packages: readonly string[] = CONNECTOR_PACKAGES): Promise<void> {
  for (const name of packages) {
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
}
