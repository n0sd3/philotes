import {
  peopleListParamsSchema,
  personContactedInputSchema,
  personCreateInputSchema,
  personUpdateInputSchema,
} from "@philotes/shared";
import type { FastifyInstance } from "fastify";
import { readId } from "../../lib/ids.js";
import * as service from "./service.js";

export default async function peopleRoutes(app: FastifyInstance): Promise<void> {
  app.get("/people", async (request) => service.listPeople(app.db, peopleListParamsSchema.parse(request.query)));

  app.post("/people", async (request, reply) => {
    const person = await service.createPerson(app.db, personCreateInputSchema.parse(request.body));
    return reply.status(201).send(person);
  });

  app.get("/people/:id", async (request) => service.getPerson(app.db, readId(request.params, "id", "Person")));

  app.patch("/people/:id", async (request) =>
    service.updatePerson(app.db, readId(request.params, "id", "Person"), personUpdateInputSchema.parse(request.body)),
  );

  app.delete("/people/:id", async (request, reply) => {
    await service.deletePerson(app.db, readId(request.params, "id", "Person"));
    return reply.status(204).send();
  });

  // The body is optional: without a date the contact is recorded now.
  app.post("/people/:id/contacted", async (request) =>
    service.markPersonContacted(
      app.db,
      readId(request.params, "id", "Person"),
      personContactedInputSchema.parse(request.body ?? {}),
    ),
  );
}
