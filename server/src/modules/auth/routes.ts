import { changePasswordInputSchema, loginInputSchema, setupInputSchema, type SetupStatus } from "@philotes/shared";
import type { FastifyInstance } from "fastify";
import { clearSessionCookie, setSessionCookie } from "../../lib/auth.js";
import { AppError } from "../../lib/errors.js";
import { readId } from "../../lib/ids.js";
import { createRateLimiter } from "../../lib/rate-limit.js";
import * as service from "./service.js";

const PUBLIC = { config: { public: true } };

export default async function authRoutes(app: FastifyInstance): Promise<void> {
  // 5 attempts per 15 minutes per IP; lives with this app instance.
  const loginLimiter = createRateLimiter(5, 15 * 60 * 1000);

  app.get("/setup/status", PUBLIC, async (): Promise<SetupStatus> => ({ needsSetup: await service.needsSetup(app.db) }));

  app.post("/setup", PUBLIC, async (request, reply) => {
    const input = setupInputSchema.parse(request.body);
    const owner = await service.createOwner(app.db, input);
    setSessionCookie(request, reply, await service.openSession(app.db, request.headers["user-agent"]));
    return reply.status(201).send(owner);
  });

  app.post("/auth/login", PUBLIC, async (request, reply) => {
    const retryAfter = loginLimiter.hit(request.ip);
    if (retryAfter > 0) {
      reply.header("retry-after", retryAfter);
      throw new AppError(429, "RATE_LIMITED", "Too many sign-in attempts; try again later");
    }
    const input = loginInputSchema.parse(request.body);
    const owner = await service.checkCredentials(app.db, input);
    loginLimiter.reset(request.ip);
    setSessionCookie(request, reply, await service.openSession(app.db, request.headers["user-agent"]));
    return owner;
  });

  app.post("/auth/logout", async (request, reply) => {
    await service.closeSession(app.db, request.sessionId);
    clearSessionCookie(reply);
    return reply.status(204).send();
  });

  app.get("/auth/me", async () => service.getAccount(app.db));

  app.post("/auth/password", async (request, reply) => {
    await service.changePassword(app.db, request.sessionId, changePasswordInputSchema.parse(request.body));
    return reply.status(204).send();
  });

  app.get("/auth/sessions", async (request) => service.listSessions(app.db, request.sessionId));

  app.delete("/auth/sessions/:id", async (request, reply) => {
    const id = readId(request.params, "id", "Session");
    await service.revokeSession(app.db, id);
    if (id === request.sessionId) clearSessionCookie(reply);
    return reply.status(204).send();
  });
}
