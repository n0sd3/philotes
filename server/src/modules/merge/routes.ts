import { duplicatesParamsSchema, mergeInputSchema } from "@philotes/shared";
import type { FastifyInstance } from "fastify";
import { readId } from "../../lib/ids.js";
import { listDuplicates } from "./duplicates.js";
import { mergePeople } from "./service.js";

// Routes of the "merge" module: duplicate suggestions and merging two people.
export default async function mergeRoutes(app: FastifyInstance): Promise<void> {
  app.get("/duplicates", async (request) => listDuplicates(app.db, duplicatesParamsSchema.parse(request.query)));

  app.post("/people/:id/merge", async (request) =>
    mergePeople(app.db, readId(request.params, "id", "Person"), mergeInputSchema.parse(request.body)),
  );
}
