import { and, eq, gt } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { createHash, randomBytes } from "node:crypto";
import { sessions } from "../db/schema.js";
import { AppError } from "./errors.js";

export const SESSION_COOKIE = "philotes_session";
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
// Sliding expiry is written at most this often, not on every request.
const SLIDE_EVERY_MS = 5 * 60 * 1000;

export function newSessionToken(): string {
  return randomBytes(32).toString("base64url");
}

/** Only this hash is stored; the token itself lives in the cookie. */
export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function setSessionCookie(request: FastifyRequest, reply: FastifyReply, token: string): void {
  reply.setCookie(SESSION_COOKIE, token, {
    path: "/",
    httpOnly: true,
    sameSite: "strict",
    secure: request.protocol === "https",
    maxAge: SESSION_TTL_MS / 1000,
  });
}

export function clearSessionCookie(reply: FastifyReply): void {
  reply.clearCookie(SESSION_COOKIE, { path: "/" });
}

/**
 * Auth guard: 401 `UNAUTHENTICATED` unless the request carries a live session cookie.
 * app.ts runs it for every /api route; a route opts out with `{ config: { public: true } }`.
 * Sets `request.sessionId`.
 */
export async function requireOwner(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  const token = request.cookies[SESSION_COOKIE];
  if (!token) throw new AppError(401, "UNAUTHENTICATED", "Sign in required");
  const db = request.server.db;
  const now = new Date();
  const [session] = await db
    .select({ id: sessions.id, lastSeenAt: sessions.lastSeenAt })
    .from(sessions)
    .where(and(eq(sessions.tokenHash, hashSessionToken(token)), gt(sessions.expiresAt, now)));
  if (!session) {
    clearSessionCookie(reply);
    throw new AppError(401, "UNAUTHENTICATED", "Sign in required");
  }
  request.sessionId = session.id;
  if (now.getTime() - session.lastSeenAt.getTime() > SLIDE_EVERY_MS) {
    await db
      .update(sessions)
      .set({ lastSeenAt: now, expiresAt: new Date(now.getTime() + SESSION_TTL_MS) })
      .where(eq(sessions.id, session.id));
    setSessionCookie(request, reply, token);
  }
}
