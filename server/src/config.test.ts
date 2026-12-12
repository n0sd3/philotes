import { describe, expect, it } from "vitest";
import { loadConfig } from "./config.js";

const base = { DATABASE_URL: "postgres://x", SECRET_KEY: "k".repeat(32) };
const matrix = { MATRIX_SERVER_NAME: "philotes.test", MATRIX_REGISTRATION_SECRET: "registration", MATRIX_PROVISIONING_SECRET: "p".repeat(16) };

describe("Matrix configuration", () => {
  it("is null until the server name and both secrets are set", () => {
    expect(loadConfig(base).matrix).toBeNull();
    expect(loadConfig({ ...base, ...matrix, MATRIX_REGISTRATION_SECRET: "" }).matrix).toBeNull();
  });

  it("lists the installed bridges and trims URLs", () => {
    const config = loadConfig({ ...base, ...matrix, MATRIX_CHANNELS: "instagram, discord,instagram", MATRIX_HOMESERVER_URL: "http://synapse:8008/" }).matrix!;
    expect(config.channels).toEqual(["instagram", "discord"]);
    expect(config.homeserverUrl).toBe("http://synapse:8008");
    expect(config.provisioningUrls.telegram).toBe("http://mautrix-telegram:29337");
    expect(loadConfig({ ...base, ...matrix }).matrix!.channels).toEqual(["instagram", "messenger", "discord", "telegram"]);
  });

  it("refuses an unknown channel and a short provisioning secret at startup", () => {
    expect(() => loadConfig({ ...base, ...matrix, MATRIX_CHANNELS: "instagram,whatsapp" })).toThrow();
    expect(() => loadConfig({ ...base, ...matrix, MATRIX_PROVISIONING_SECRET: "short" })).toThrow();
  });
});
