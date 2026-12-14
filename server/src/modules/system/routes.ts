// GET /system/info and, in embedded mode, POST /system/shutdown (the desktop's "quit" button).
import type { SystemInfo } from "@philotes/shared";
import type { FastifyInstance } from "fastify";
import { readFileSync } from "node:fs";
import { notFound } from "../../lib/errors.js";

// server/package.json: the same relative location from src/ and dist/.
const { version } = JSON.parse(readFileSync(new URL("../../../package.json", import.meta.url), "utf8")) as { version: string };

export default async function systemRoutes(app: FastifyInstance): Promise<void> {
  app.get("/system/info", async (): Promise<SystemInfo> => {
    const embedded = app.system.mode === "embedded";
    return { mode: app.system.mode, version, ...(embedded ? { dataDir: app.media.dataDir } : {}), canShutdown: !!app.system.shutdown };
  });

  app.post(
    "/system/shutdown",
    {
      // After the answer has left: the sequence closes this server.
      onResponse: async (_request, reply) => {
        if (reply.statusCode === 202) app.system.shutdown?.();
      },
    },
    async (_request, reply) => {
      if (!app.system.shutdown) throw notFound("Route");
      return reply.status(202).send();
    },
  );
}
