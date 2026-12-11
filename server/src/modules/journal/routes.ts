import {
  createJournalEntryInputSchema,
  journalListParamsSchema,
  updateJournalEntryInputSchema,
} from "@philotes/shared";
import type { FastifyInstance } from "fastify";
import { readId } from "../../lib/ids.js";
import * as service from "./service.js";

export default async function journalRoutes(app: FastifyInstance): Promise<void> {
  app.get("/journal", async (request) => service.listEntries(app.db, journalListParamsSchema.parse(request.query)));

  app.post("/journal", async (request, reply) => {
    const entry = await service.createEntry(app.db, createJournalEntryInputSchema.parse(request.body));
    return reply.status(201).send(entry);
  });

  app.get("/journal/:id", async (request) => service.getEntry(app.db, readId(request.params, "id", "Journal entry")));

  app.patch("/journal/:id", async (request) =>
    service.updateEntry(
      app.db,
      readId(request.params, "id", "Journal entry"),
      updateJournalEntryInputSchema.parse(request.body),
    ),
  );

  app.delete("/journal/:id", async (request, reply) => {
    await service.deleteEntry(app.db, readId(request.params, "id", "Journal entry"));
    return reply.status(204).send();
  });
}
