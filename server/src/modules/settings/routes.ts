import { updateSettingsInputSchema } from "@philotes/shared";
import type { FastifyInstance } from "fastify";
import { getAccount } from "../auth/service.js";
import { updateSettings } from "./service.js";

export default async function settingsRoutes(app: FastifyInstance): Promise<void> {
  app.get("/settings", async () => getAccount(app.db));

  app.patch("/settings", async (request) => updateSettings(app.db, updateSettingsInputSchema.parse(request.body)));
}
