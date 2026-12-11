import { searchParamsSchema } from "@philotes/shared";
import type { FastifyInstance } from "fastify";
import * as service from "./service.js";

// Routes of the "search" module: global search over people, groups and journal.
export default async function searchRoutes(app: FastifyInstance): Promise<void> {
  app.get("/search", async (request) => service.search(app.db, searchParamsSchema.parse(request.query)));
}
