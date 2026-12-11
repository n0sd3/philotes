import type { FastifyError, FastifyReply, FastifyRequest } from "fastify";
import { ZodError } from "zod";
import { AppError, errorBody } from "./errors.js";

export function errorHandler(error: FastifyError | Error, request: FastifyRequest, reply: FastifyReply) {
  if (error instanceof AppError) {
    return reply.status(error.statusCode).send(errorBody(error.code, error.message, error.details));
  }
  if (error instanceof ZodError) {
    const issues = error.issues.map((i) => ({ path: i.path.join("."), code: i.code, message: i.message }));
    return reply.status(400).send(errorBody("VALIDATION_ERROR", "Invalid request", { issues }));
  }
  // Fastify's own client errors: malformed JSON, unsupported content type, body too large...
  const status = "statusCode" in error ? error.statusCode : undefined;
  if (status !== undefined && status >= 400 && status < 500) {
    return reply.status(status).send(errorBody(status === 413 ? "PAYLOAD_TOO_LARGE" : "BAD_REQUEST", error.message));
  }
  // Explicit fields only: database errors carry row values in `detail`, which may be personal data.
  const { name, message, stack } = error;
  request.log.error({ err: { name, message, code: (error as { code?: unknown }).code, stack } }, "unhandled error");
  return reply.status(500).send(errorBody("INTERNAL_ERROR", "Internal server error"));
}
