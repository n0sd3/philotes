import { fileURLToPath } from "node:url";
import { z } from "zod";

const envSchema = z.object({
  DATABASE_URL: z.string().min(1),
  HOST: z.string().default("0.0.0.0"),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  TRUST_PROXY: z.enum(["true", "false"]).default("false"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),
  // Same relative location from src/ and dist/.
  WEB_DIST: z.string().default(fileURLToPath(new URL("../../web/dist", import.meta.url))),
  SECRET_KEY: z.string({ error: "SECRET_KEY is required" }).min(32, "SECRET_KEY must have at least 32 characters"),
  DATA_DIR: z.string().min(1).default("/data"),
  MEDIA_MAX_BYTES: z.coerce.number().int().positive().default(64 * 1024 * 1024),
  NODE_ENV: z.string().default("development"),
  ENABLE_DEMO_CHANNEL: z.enum(["true", "false"]).default("false"),
});

export type Config = ReturnType<typeof loadConfig>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  const parsed = envSchema.parse(env);
  return {
    databaseUrl: parsed.DATABASE_URL,
    host: parsed.HOST,
    port: parsed.PORT,
    trustProxy: parsed.TRUST_PROXY === "true",
    logLevel: parsed.LOG_LEVEL,
    webDist: parsed.WEB_DIST,
    secretKey: parsed.SECRET_KEY,
    dataDir: parsed.DATA_DIR,
    mediaMaxBytes: parsed.MEDIA_MAX_BYTES,
    // The demo channel exists for tests and for trying the screens.
    enableDemoChannel: parsed.NODE_ENV !== "production" || parsed.ENABLE_DEMO_CHANNEL === "true",
  };
}
