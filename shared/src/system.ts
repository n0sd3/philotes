import { z } from "zod";

/** Where the data lives: PostgreSQL (DATABASE_URL, the Docker install) or the embedded database of a portable folder. */
export const databaseModeSchema = z.enum(["embedded", "postgres"]);
export type DatabaseMode = z.infer<typeof databaseModeSchema>;

/** GET /api/v1/system/info. `dataDir` only in embedded mode; `canShutdown`: POST /api/v1/system/shutdown is offered. */
export const systemInfoSchema = z.object({
  mode: databaseModeSchema,
  version: z.string(),
  dataDir: z.string().optional(),
  canShutdown: z.boolean(),
});
export type SystemInfo = z.infer<typeof systemInfoSchema>;
