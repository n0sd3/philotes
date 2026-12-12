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

describe("mail development server", () => {
  it("is offered only when MAIL_DEV_HOST is set, with plain IMAP and SMTP on the throwaway server's ports", () => {
    expect(loadConfig(base).mailDev).toBeNull();
    expect(loadConfig({ ...base, MAIL_DEV_HOST: "mail.test" }).mailDev).toEqual({
      imap: { host: "mail.test", port: 3143, security: "plain" },
      smtp: { host: "mail.test", port: 3025, security: "plain" },
    });
  });

  it("refuses to start in production with MAIL_DEV_HOST set", () => {
    expect(() => loadConfig({ ...base, NODE_ENV: "production", MAIL_DEV_HOST: "mail.test" })).toThrow(/MAIL_DEV_HOST/);
    expect(loadConfig({ ...base, NODE_ENV: "production" }).mailDev).toBeNull();
  });
});

describe("DAV development server", () => {
  it("is offered only when DAV_DEV_URL is set, with its well-known entry points", () => {
    expect(loadConfig(base).davDev).toBeNull();
    expect(loadConfig({ ...base, DAV_DEV_URL: "http://dav.test:5232" }).davDev).toEqual({
      caldav: "http://dav.test:5232/.well-known/caldav",
      carddav: "http://dav.test:5232/.well-known/carddav",
    });
  });

  it("refuses to start in production with DAV_DEV_URL set, and refuses a URL with a user, path or query", () => {
    expect(() => loadConfig({ ...base, NODE_ENV: "production", DAV_DEV_URL: "http://dav.test:5232" })).toThrow(/DAV_DEV_URL/);
    expect(loadConfig({ ...base, NODE_ENV: "production" }).davDev).toBeNull();
    for (const url of ["http://ana:x@dav.test", "http://dav.test/ana/", "http://dav.test/?x=1", "ftp://dav.test", "not a url"]) {
      expect(() => loadConfig({ ...base, DAV_DEV_URL: url }), url).toThrow(/DAV_DEV_URL/);
    }
  });
});
