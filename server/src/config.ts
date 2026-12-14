import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import type { DavEndpoints } from "./dav/providers.js";
import type { MailDevEndpoints } from "./mail/providers.js";

/** The bridged networks this build knows (docs/ARCHITECTURE.md, "v0.3 contract"). */
export const MATRIX_CHANNELS = ["instagram", "messenger", "discord", "telegram"] as const;
export type MatrixChannel = (typeof MATRIX_CHANNELS)[number];

/** Embedded mode without PORT: the first free port of this range. */
export const EMBEDDED_PORTS = { first: 3777, last: 3796 } as const;

const envSchema = z.object({
  // Absent: the embedded database in <DATA_DIR>/db (docs/ARCHITECTURE.md, "v0.8 contract").
  DATABASE_URL: z.string().min(1).optional(),
  HOST: z.string().trim().min(1).default("0.0.0.0"),
  PORT: z.coerce.number().int().min(1).max(65535).optional(),
  TRUST_PROXY: z.enum(["true", "false"]).default("false"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),
  // Same relative location from src/ and dist/.
  WEB_DIST: z.string().default(fileURLToPath(new URL("../../web/dist", import.meta.url))),
  // Required with DATABASE_URL; in embedded mode, absent = <DATA_DIR>/secret.key (created on the first start).
  SECRET_KEY: z.string().min(32, "SECRET_KEY must have at least 32 characters").optional(),
  DATA_DIR: z.string().min(1).default("/data"),
  MEDIA_MAX_BYTES: z.coerce.number().int().positive().default(64 * 1024 * 1024),
  NODE_ENV: z.string().default("development"),
  ENABLE_DEMO_CHANNEL: z.enum(["true", "false"]).default("false"),
  MATRIX_HOMESERVER_URL: z.url().default("http://synapse:8008"),
  MATRIX_SERVER_NAME: z.string().default(""),
  MATRIX_REGISTRATION_SECRET: z.string().default(""),
  MATRIX_PROVISIONING_SECRET: z
    .string()
    .default("")
    .refine((v) => v === "" || v.length >= 16, "MATRIX_PROVISIONING_SECRET must have at least 16 characters"),
  MATRIX_CHANNELS: z
    .string()
    .default(MATRIX_CHANNELS.join(","))
    .transform((v) => v.split(",").map((c) => c.trim()).filter(Boolean))
    .pipe(z.array(z.enum(MATRIX_CHANNELS, { error: `MATRIX_CHANNELS accepts only ${MATRIX_CHANNELS.join(", ")}` }))),
  MATRIX_PROVISIONING_URL_INSTAGRAM: z.url().default("http://mautrix-instagram:29336"),
  MATRIX_PROVISIONING_URL_MESSENGER: z.url().default("http://mautrix-messenger:29335"),
  MATRIX_PROVISIONING_URL_DISCORD: z.url().default("http://mautrix-discord:29334"),
  MATRIX_PROVISIONING_URL_TELEGRAM: z.url().default("http://mautrix-telegram:29337"),
  MAIL_DEV_HOST: z.string().trim().default(""),
  DAV_DEV_URL: z.string().trim().default(""),
  PHILOTES_OPEN_BROWSER: z.string().default(""),
}).refine((env) => !env.DATABASE_URL || !!env.SECRET_KEY, { path: ["SECRET_KEY"], message: "SECRET_KEY is required" });

export type Config = ReturnType<typeof loadConfig>;

/** Null when Matrix is not configured: the four channels are then listed as unavailable. */
export type MatrixConfig = {
  homeserverUrl: string;
  serverName: string;
  registrationSecret: string;
  provisioningSecret: string;
  /** The bridges this installation runs. */
  channels: MatrixChannel[];
  provisioningUrls: Record<MatrixChannel, string>;
};

const noTrailingSlash = (url: string) => url.replace(/\/+$/, "");

function matrixConfig(parsed: z.infer<typeof envSchema>): MatrixConfig | null {
  if (!parsed.MATRIX_SERVER_NAME || !parsed.MATRIX_REGISTRATION_SECRET || !parsed.MATRIX_PROVISIONING_SECRET) return null;
  return {
    homeserverUrl: noTrailingSlash(parsed.MATRIX_HOMESERVER_URL),
    serverName: parsed.MATRIX_SERVER_NAME,
    registrationSecret: parsed.MATRIX_REGISTRATION_SECRET,
    provisioningSecret: parsed.MATRIX_PROVISIONING_SECRET,
    channels: [...new Set(parsed.MATRIX_CHANNELS)],
    provisioningUrls: {
      instagram: noTrailingSlash(parsed.MATRIX_PROVISIONING_URL_INSTAGRAM),
      messenger: noTrailingSlash(parsed.MATRIX_PROVISIONING_URL_MESSENGER),
      discord: noTrailingSlash(parsed.MATRIX_PROVISIONING_URL_DISCORD),
      telegram: noTrailingSlash(parsed.MATRIX_PROVISIONING_URL_TELEGRAM),
    },
  };
}

/** The throwaway mail server of tools/check.sh: plain IMAP and SMTP on its fixed ports. Development only. */
function mailDevConfig(parsed: z.infer<typeof envSchema>): MailDevEndpoints | null {
  if (!parsed.MAIL_DEV_HOST) return null;
  if (parsed.NODE_ENV === "production") throw new Error("MAIL_DEV_HOST is for development only and must not be set with NODE_ENV=production");
  return {
    imap: { host: parsed.MAIL_DEV_HOST, port: 3143, security: "plain" },
    smtp: { host: parsed.MAIL_DEV_HOST, port: 3025, security: "plain" },
  };
}

/** The throwaway CalDAV/CardDAV server of tools/check.sh: plain HTTP, Basic auth. Development only. */
function davDevConfig(parsed: z.infer<typeof envSchema>): DavEndpoints | null {
  if (!parsed.DAV_DEV_URL) return null;
  if (parsed.NODE_ENV === "production") throw new Error("DAV_DEV_URL is for development only and must not be set with NODE_ENV=production");
  let url: URL;
  try {
    url = new URL(parsed.DAV_DEV_URL);
  } catch {
    throw new Error("DAV_DEV_URL must be an http: or https: URL");
  }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("DAV_DEV_URL must be an http: or https: URL without user, path or query");
  }
  return { caldav: `${url.origin}/.well-known/caldav`, carddav: `${url.origin}/.well-known/carddav` };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  const embedded = env.DATABASE_URL === undefined;
  // A desktop start has no environment: listen on this machine only, and no demo channel.
  const parsed = envSchema.parse(embedded ? { HOST: "127.0.0.1", NODE_ENV: "production", ...env } : env);
  const ports = parsed.PORT
    ? [parsed.PORT]
    : embedded
      ? Array.from({ length: EMBEDDED_PORTS.last - EMBEDDED_PORTS.first + 1 }, (_, i) => EMBEDDED_PORTS.first + i)
      : [3000];
  return {
    databaseUrl: parsed.DATABASE_URL ?? null,
    mode: embedded ? ("embedded" as const) : ("postgres" as const),
    host: parsed.HOST,
    /** Tried in order; more than one only in embedded mode without PORT. */
    ports,
    trustProxy: parsed.TRUST_PROXY === "true",
    logLevel: parsed.LOG_LEVEL,
    webDist: parsed.WEB_DIST,
    /** Null only in embedded mode: main.ts then reads or creates <DATA_DIR>/secret.key. */
    secretKey: parsed.SECRET_KEY ?? null,
    dataDir: resolve(parsed.DATA_DIR),
    mediaMaxBytes: parsed.MEDIA_MAX_BYTES,
    // The demo channel exists for tests and for trying the screens.
    enableDemoChannel: parsed.NODE_ENV !== "production" || parsed.ENABLE_DEMO_CHANNEL === "true",
    matrix: matrixConfig(parsed),
    mailDev: mailDevConfig(parsed),
    davDev: davDevConfig(parsed),
    openBrowser: parsed.PHILOTES_OPEN_BROWSER === "1",
  };
}
