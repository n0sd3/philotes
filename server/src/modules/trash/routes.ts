import type { FastifyInstance } from "fastify";
import { readId } from "../../lib/ids.js";
import * as service from "./service.js";

// Routes of the "trash" module: list, restore and purge deleted people and journal entries.
export default async function trashRoutes(app: FastifyInstance): Promise<void> {
  app.get("/trash", async () => service.listTrash(app.db));

  app.delete("/trash", async (_request, reply) => {
    await service.purgeTrash(app.db);
    return reply.status(204).send();
  });

  app.post("/trash/people/:id/restore", async (request, reply) => {
    await service.restorePerson(app.db, readId(request.params, "id", "Person"));
    return reply.status(204).send();
  });

  app.delete("/trash/people/:id", async (request, reply) => {
    await service.purgePerson(app.db, readId(request.params, "id", "Person"));
    return reply.status(204).send();
  });

  app.post("/trash/journal/:id/restore", async (request, reply) => {
    await service.restoreJournalEntry(app.db, readId(request.params, "id", "Journal entry"));
    return reply.status(204).send();
  });

  app.delete("/trash/journal/:id", async (request, reply) => {
    await service.purgeJournalEntry(app.db, readId(request.params, "id", "Journal entry"));
    return reply.status(204).send();
  });
}
