// The components the owner installs from the app (v0.9). The work is in server/src/components/manager.ts.
import { type ComponentId, componentIdSchema, componentRemoveParamsSchema } from "@philotes/shared";
import type { FastifyInstance } from "fastify";
import { notFound } from "../../lib/errors.js";

function componentId(params: unknown): ComponentId {
  const parsed = componentIdSchema.safeParse((params as Record<string, unknown>).id);
  if (!parsed.success) throw notFound("Component");
  return parsed.data;
}

export default async function componentsRoutes(app: FastifyInstance): Promise<void> {
  app.get("/components", async () => app.components.list());

  app.post("/components/:id/install", async (request, reply) => reply.status(202).send(await app.components.install(componentId(request.params))));

  app.post("/components/:id/cancel", async (request) => app.components.cancel(componentId(request.params)));

  app.delete("/components/:id", async (request) => {
    const id = componentId(request.params);
    const { deleteData } = componentRemoveParamsSchema.parse(request.query);
    return app.components.remove(id, { deleteData: deleteData ?? false });
  });
}
