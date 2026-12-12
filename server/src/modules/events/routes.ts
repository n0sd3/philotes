// GET /events: Server-Sent Events for the owner. Events carry ids only; the web refetches what changed.
import { and, eq, gt } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { ServerResponse } from "node:http";
import { sessions } from "../../db/schema.js";
import { subscribe } from "../../lib/events.js";
import { SECURITY_HEADERS } from "../../lib/headers.js";

const HEARTBEAT_MS = 25_000;

export default async function eventsRoutes(app: FastifyInstance): Promise<void> {
  const open = new Map<ServerResponse, () => void>();
  // Before the server stops: an open stream would keep app.close() waiting forever.
  app.addHook("preClose", async () => {
    for (const finish of [...open.values()]) finish();
  });

  app.get("/events", async (request, reply) => {
    reply.hijack();
    const stream = reply.raw;
    // The reply hooks do not run on a hijacked reply: the headers are written here.
    stream.writeHead(200, { ...SECURITY_HEADERS, "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no" });
    stream.write(": connected\n\n");
    const write = (text: string) => {
      if (!stream.writableEnded) stream.write(text);
    };
    const unsubscribe = subscribe((event) => write(`data: ${JSON.stringify(event)}\n\n`));
    // Each heartbeat also checks the session, so signing out or revoking it ends the stream.
    const heartbeat = setInterval(async () => {
      const [live] = await app.db
        .select({ id: sessions.id })
        .from(sessions)
        .where(and(eq(sessions.id, request.sessionId), gt(sessions.expiresAt, new Date())))
        .catch(() => []);
      if (live) write(": ping\n\n");
      else finish();
    }, HEARTBEAT_MS);
    // Cleanup comes before end(): an event published in between would otherwise write to an ended stream.
    const finish = () => {
      clearInterval(heartbeat);
      unsubscribe();
      open.delete(stream);
      if (!stream.writableEnded) stream.end();
    };
    open.set(stream, finish);
    stream.on("close", finish);
    stream.on("error", finish);
  });
}
