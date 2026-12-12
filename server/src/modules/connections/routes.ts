import {
  connectionCreateInputSchema,
  connectionLoginStartInputSchema,
  connectionLoginStepInputSchema,
  connectionPairingCodeInputSchema,
  connectionUpdateInputSchema,
  networkUserSearchParamsSchema,
} from "@philotes/shared";
import type { FastifyInstance } from "fastify";
import { readId } from "../../lib/ids.js";
import * as service from "./service.js";

const connectionId = (params: unknown) => readId(params, "id", "Connection");

export default async function connectionsRoutes(app: FastifyInstance): Promise<void> {
  app.get("/connections", async () => service.listConnections(app.db, app.channels));

  app.post("/connections", async (request, reply) => {
    const connection = await service.createConnection(app.db, app.channels, connectionCreateInputSchema.parse(request.body));
    return reply.status(201).send(connection);
  });

  app.get("/connections/:id", async (request) => service.getConnection(app.db, app.channels, connectionId(request.params)));

  app.patch("/connections/:id", async (request) =>
    service.updateConnection(app.db, app.channels, connectionId(request.params), connectionUpdateInputSchema.parse(request.body)),
  );

  app.delete("/connections/:id", async (request, reply) => {
    await service.deleteConnection(app.db, app.channels, app.media, connectionId(request.params));
    return reply.status(204).send();
  });

  app.post("/connections/:id/start", async (request) => service.startConnection(app.db, app.channels, connectionId(request.params)));
  app.post("/connections/:id/stop", async (request) => service.stopConnection(app.db, app.channels, connectionId(request.params)));
  app.post("/connections/:id/logout", async (request) => service.logoutConnection(app.db, app.channels, connectionId(request.params)));

  app.post("/connections/:id/pairing-code", async (request) =>
    service.requestPairingCode(app.db, app.channels, connectionId(request.params), connectionPairingCodeInputSchema.parse(request.body).phone),
  );

  app.get("/connections/:id/login", async (request) => service.getLogin(app.db, app.channels, connectionId(request.params)));
  app.post("/connections/:id/login", async (request) =>
    service.startLogin(app.db, app.channels, connectionId(request.params), connectionLoginStartInputSchema.parse(request.body).flowId),
  );
  app.post("/connections/:id/login/step", async (request) => {
    const input = connectionLoginStepInputSchema.parse(request.body);
    return service.submitLoginStep(app.db, app.channels, connectionId(request.params), input.stepId, input.values);
  });
  app.delete("/connections/:id/login", async (request, reply) => {
    await service.cancelLogin(app.db, app.channels, connectionId(request.params));
    return reply.status(204).send();
  });
  app.get("/connections/:id/users", async (request) =>
    service.searchNetworkUsers(app.db, app.channels, connectionId(request.params), networkUserSearchParamsSchema.parse(request.query).q),
  );
}
