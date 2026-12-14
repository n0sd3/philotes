import cookie from "@fastify/cookie";
import type { DatabaseMode } from "@philotes/shared";
import Fastify, { type FastifyInstance } from "fastify";
import { createMatrixDrivers } from "./channels/matrix/index.js";
import { registerDriver } from "./channels/registry.js";
import { ChannelRuntime } from "./channels/runtime.js";
import type { MatrixConfig } from "./config.js";
import type { Db } from "./db/client.js";
import { BridgeRuntime } from "./bridge/runtime.js";
import { requireOwner } from "./lib/auth.js";
import { requireRequestHeader } from "./lib/csrf.js";
import { errorHandler } from "./lib/error-handler.js";
import { AppError, errorBody } from "./lib/errors.js";
import { SECURITY_HEADERS } from "./lib/headers.js";
import type { MediaConfig } from "./lib/media.js";
import { createSecretBox } from "./lib/secretBox.js";
import type { DavEndpoints } from "./dav/providers.js";
import { DavRuntime } from "./dav/runtime.js";
import type { MailConnectors, MailDevEndpoints } from "./mail/providers.js";
import { MailRuntime } from "./mail/runtime.js";
import { serveWebApp } from "./lib/static.js";
import { registerModules } from "./modules/index.js";

declare module "fastify" {
  interface FastifyInstance {
    db: Db;
    /** Running connections and their drivers. */
    channels: ChannelRuntime;
    media: MediaConfig;
    /** The owner's mailboxes: sessions, gate and the small in-memory state of the mail code. */
    mail: MailRuntime;
    /** The owner's iCloud calendar and contacts: the gate, the memos and the pending contact previews. */
    dav: DavRuntime;
    /** The link to the iCloud bridge (Apple Reminders and Notes) and the heartbeat's memory. */
    bridge: BridgeRuntime;
    /** The database mode, and the shutdown sequence when the owner may stop the server (embedded mode). */
    system: { mode: DatabaseMode; shutdown?: () => void };
  }
  interface FastifyRequest {
    /** Id of the owner's current session; set by `requireOwner`. */
    sessionId: string;
  }
  interface FastifyContextConfig {
    /** Route reachable without a session (only setup, login and health). */
    public?: boolean;
  }
}

/** How a request appears in the logs. No query strings: they can carry search terms (personal data). */
export const logSerializers = {
  req: (req: { method: string; url: string; id: string }) => ({ method: req.method, url: req.url.split("?")[0], reqId: req.id }),
};

export type AppOptions = {
  db: Db;
  /** Default "postgres". */
  mode?: DatabaseMode;
  /** Embedded mode only (main.ts): offers POST /system/shutdown, which runs it after answering. */
  shutdown?: () => void;
  /** Answer only to this machine's own names (embedded mode on a loopback address). */
  loopbackOnly?: boolean;
  /** Directory of the built web app; omitted in tests. */
  webDist?: string;
  /** Behind one reverse proxy: trust exactly one hop, so clients cannot forge their IP (rate limit). */
  trustProxy?: boolean;
  logLevel?: string;
  /** Seals connection secrets (32+ characters). */
  secretKey: string;
  /** Media files live under `<dataDir>/media`. */
  dataDir: string;
  mediaMaxBytes: number;
  /** Offer the built-in demo channel. */
  enableDemoChannel: boolean;
  /** Homeserver and bridges of Instagram, Messenger, Discord and Telegram; absent or null = those channels are listed as unavailable. */
  matrix?: MatrixConfig | null;
  /** The development mail server (MAIL_DEV_HOST, or a test's own endpoints); null = the `dev` provider is not offered. */
  mailDev?: MailDevEndpoints | null;
  /** Tests only: stub IMAP clients and SMTP transports. */
  mailConnectors?: MailConnectors;
  /** The development DAV server (DAV_DEV_URL, or a test's own endpoints); null = the `dev` provider is not offered. */
  davDev?: DavEndpoints | null;
  /** Unit tests only: a stub that plays iCloud's answers. */
  davFetch?: typeof fetch;
  /** Unit tests only: a stub that plays the iCloud bridge's answers. */
  bridgeFetch?: typeof fetch;
};

export async function buildApp(options: AppOptions): Promise<FastifyInstance> {
  const app = Fastify({
    // iCloud Drive and Photos ids travel in paths encoded: up to 256 UTF-8 bytes, so up to 768 characters.
    maxParamLength: 800,
    // Trust only the hop that connects to us (the proxy); the hop count form is missing from the types.
    trustProxy: options.trustProxy ? (_address: string, hop: number) => hop < 1 : false,
    logger: options.logLevel
      ? {
          level: options.logLevel,
          serializers: logSerializers,
        }
      : false,
  });

  app.decorate("db", options.db);
  app.decorate("system", { mode: options.mode ?? "postgres", shutdown: options.shutdown });
  // Always registered, so the screens can list them and say why one is unavailable.
  for (const driver of createMatrixDrivers({ matrix: options.matrix ?? null, secretKey: options.secretKey })) registerDriver(driver);
  app.decorate("media", { dataDir: options.dataDir, maxBytes: options.mediaMaxBytes });
  const secrets = createSecretBox(options.secretKey);
  const channels = new ChannelRuntime({
    db: options.db,
    log: app.log,
    secrets,
    media: app.media,
    enableDemo: options.enableDemoChannel,
  });
  app.decorate("channels", channels);
  // Shutdown stops the connections without logging out.
  app.addHook("onClose", () => channels.stopAll());
  const mail = new MailRuntime({ db: options.db, secrets, log: app.log, mailDev: options.mailDev ?? null, connectors: options.mailConnectors });
  app.decorate("mail", mail);
  app.addHook("onClose", () => mail.closeAll());
  const dav = new DavRuntime({ db: options.db, secrets, log: app.log, davDev: options.davDev ?? null, fetch: options.davFetch });
  app.decorate("dav", dav);
  app.addHook("onClose", async () => dav.closeAll());
  const bridge = new BridgeRuntime({ db: options.db, secrets, log: app.log, fetch: options.bridgeFetch });
  app.decorate("bridge", bridge);
  app.addHook("onClose", async () => bridge.closeAll());
  app.decorateRequest("sessionId", "");
  await app.register(cookie);
  app.setErrorHandler(errorHandler);
  app.addHook("onSend", async (request, reply) => {
    // A byte route sets a stricter policy of its own (no script, sandboxed); it is kept.
    const ownPolicy = reply.getHeader("content-security-policy");
    reply.headers(SECURITY_HEADERS);
    if (ownPolicy !== undefined) reply.header("content-security-policy", ownPolicy);
    // API answers (exports included) carry personal data: no browser or proxy may store them.
    if (!request.is404) reply.header("cache-control", "no-store");
  });
  if (options.loopbackOnly) {
    // A page on another site can point its own name at 127.0.0.1 (DNS rebinding) and would then count as this
    // origin, custom header and all; before the owner exists it could even run the setup. A server that listens
    // only on this machine answers only to this machine's names.
    app.addHook("onRequest", async (request) => {
      const name = (request.headers.host ?? "").replace(/:\d+$/, "").toLowerCase();
      if (!["127.0.0.1", "localhost", "[::1]"].includes(name)) throw new AppError(403, "HOST_NOT_ALLOWED", "This address is not served");
    });
  }
  app.addHook("onRequest", requireRequestHeader);
  // Every registered route is an API route (the web app is served by the not-found handler), so the gates
  // look at the route that MATCHED, never at the raw URL: the router decodes paths ("/%61pi/v1/people"
  // reaches "/api/v1/people"), and a test on the text of the URL would let such a request in.
  app.addHook("onRequest", async (request, reply) => {
    if (!request.is404 && !request.routeOptions.config?.public) await requireOwner(request, reply);
  });

  app.get("/api/v1/health", { config: { public: true } }, async () => ({ status: "ok" }));
  await app.register(registerModules, { prefix: "/api/v1" });

  app.setNotFoundHandler((request, reply) => {
    if (options.webDist && request.method === "GET" && !request.url.startsWith("/api/")) {
      return serveWebApp(reply, options.webDist, request.url);
    }
    return reply.status(404).send(errorBody("NOT_FOUND", "Route not found"));
  });

  return app;
}
