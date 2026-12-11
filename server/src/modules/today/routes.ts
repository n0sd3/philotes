import type { FastifyInstance } from "fastify";
import { getToday } from "./service.js";

// Routes of the "today" module: dashboard read model (upcoming dates, due reminders, keep in touch, recent journal).
export default async function todayRoutes(app: FastifyInstance): Promise<void> {
  app.get("/today", async () => getToday(app.db, new Date()));
}
