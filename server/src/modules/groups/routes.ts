// Reference module: routes only parse input with the shared zod schemas, call the service and pick the status.
// Authentication and the CSRF header are enforced globally (app.ts); ZodError becomes 400 VALIDATION_ERROR.
import { createGroupInputSchema, listParamsSchema, updateGroupInputSchema } from "@philotes/shared";
import type { FastifyInstance } from "fastify";
import { readId } from "../../lib/ids.js";
import * as service from "./service.js";

export default async function groupsRoutes(app: FastifyInstance): Promise<void> {
  app.get("/groups", async (request) => service.listGroups(app.db, listParamsSchema.parse(request.query)));

  app.post("/groups", async (request, reply) => {
    const group = await service.createGroup(app.db, createGroupInputSchema.parse(request.body));
    return reply.status(201).send(group);
  });

  app.get("/groups/:id", async (request) => service.getGroup(app.db, readId(request.params, "id", "Group")));

  app.patch("/groups/:id", async (request) =>
    service.updateGroup(app.db, readId(request.params, "id", "Group"), updateGroupInputSchema.parse(request.body)),
  );

  app.delete("/groups/:id", async (request, reply) => {
    await service.deleteGroup(app.db, readId(request.params, "id", "Group"));
    return reply.status(204).send();
  });

  app.get("/groups/:id/members", async (request) =>
    service.listMembers(app.db, readId(request.params, "id", "Group"), listParamsSchema.parse(request.query)),
  );

  app.put("/groups/:id/members/:personId", async (request, reply) => {
    const groupId = readId(request.params, "id", "Group");
    await service.addMember(app.db, groupId, readId(request.params, "personId", "Person"));
    return reply.status(204).send();
  });

  app.delete("/groups/:id/members/:personId", async (request, reply) => {
    const groupId = readId(request.params, "id", "Group");
    await service.removeMember(app.db, groupId, readId(request.params, "personId", "Person"));
    return reply.status(204).send();
  });
}
