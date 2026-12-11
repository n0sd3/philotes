import {
  relationshipCreateInputSchema,
  relationshipTypeCreateInputSchema,
  relationshipTypeUpdateInputSchema,
  relationshipUpdateInputSchema,
} from "@philotes/shared";
import type { FastifyInstance } from "fastify";
import { readId } from "../../lib/ids.js";
import * as service from "./service.js";
import * as types from "./types-service.js";

export default async function relationshipsRoutes(app: FastifyInstance): Promise<void> {
  app.get("/relationship-types", async () => types.listTypes(app.db));

  app.post("/relationship-types", async (request, reply) => {
    const type = await types.createType(app.db, relationshipTypeCreateInputSchema.parse(request.body));
    return reply.status(201).send(type);
  });

  app.patch("/relationship-types/:id", async (request) =>
    types.updateType(app.db, readId(request.params, "id", "Relationship type"), relationshipTypeUpdateInputSchema.parse(request.body)),
  );

  app.delete("/relationship-types/:id", async (request, reply) => {
    await types.deleteType(app.db, readId(request.params, "id", "Relationship type"));
    return reply.status(204).send();
  });

  app.get("/people/:id/relationships", async (request) =>
    service.listPersonRelationships(app.db, readId(request.params, "id", "Person")),
  );

  app.post("/relationships", async (request, reply) => {
    const edge = await service.createRelationship(app.db, relationshipCreateInputSchema.parse(request.body));
    return reply.status(201).send(edge);
  });

  app.patch("/relationships/:id", async (request) =>
    service.updateRelationship(app.db, readId(request.params, "id", "Relationship"), relationshipUpdateInputSchema.parse(request.body)),
  );

  app.delete("/relationships/:id", async (request, reply) => {
    await service.deleteRelationship(app.db, readId(request.params, "id", "Relationship"));
    return reply.status(204).send();
  });
}
