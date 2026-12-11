import type { FastifyRequest } from "fastify";
import { AppError } from "./errors.js";

export const REQUEST_HEADER = "x-philotes-request";
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * onRequest hook: state-changing requests to any registered route must carry `X-Philotes-Request: 1`
 * (403 otherwise). It checks the matched route, not the URL text (see app.ts).
 */
export async function requireRequestHeader(request: FastifyRequest): Promise<void> {
  if (SAFE_METHODS.has(request.method) || request.is404) return;
  if (request.headers[REQUEST_HEADER] !== "1") {
    throw new AppError(403, "CSRF_HEADER_MISSING", "Missing X-Philotes-Request header");
  }
}
