import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "../../app.js";
import { API_HEADERS, authedInject, EMBEDDED_TEST_DB, OWNER, sessionCookie, TEST_APP_OPTIONS, useTestApp } from "../../test/helpers.js";

const ctx = useTestApp();

describe("system", () => {
  it("info tells the mode and the version; the data folder only in embedded mode", async () => {
    const owner = await ctx.signUpOwner();
    const res = await owner.inject({ method: "GET", url: "/api/v1/system/info" });
    expect(res.statusCode).toBe(200);
    const info = res.json();
    expect(info).toMatchObject({ mode: EMBEDDED_TEST_DB ? "embedded" : "postgres", canShutdown: false });
    expect(info.version).toMatch(/^\d+\.\d+\.\d+/);
    expect(info.dataDir).toBe(EMBEDDED_TEST_DB ? ctx.dataDir : undefined);
  });

  it("shutdown is 404 when not offered (PostgreSQL mode)", async () => {
    const owner = await ctx.signUpOwner();
    expect((await owner.inject({ method: "POST", url: "/api/v1/system/shutdown" })).statusCode).toBe(404);
  });

  it("on a loopback-only server, answers only to this machine's own names", async () => {
    const app = await buildApp({ db: ctx.db, ...TEST_APP_OPTIONS, dataDir: ctx.dataDir, mode: "embedded", loopbackOnly: true });
    try {
      const health = (host: string) => app.inject({ method: "GET", url: "/api/v1/health", headers: { host } });
      expect((await health("127.0.0.1:3777")).statusCode).toBe(200);
      expect((await health("localhost:3777")).statusCode).toBe(200);
      const rebound = await health("evil.example:3777");
      expect(rebound.statusCode).toBe(403);
      expect(rebound.json().error.code).toBe("HOST_NOT_ALLOWED");
    } finally {
      await app.close();
    }
  });

  describe("in embedded mode", () => {
    let app: FastifyInstance;
    const shutdown = vi.fn();
    beforeEach(async () => {
      shutdown.mockClear();
      app = await buildApp({ db: ctx.db, ...TEST_APP_OPTIONS, dataDir: ctx.dataDir, mode: "embedded", shutdown });
    });
    afterEach(() => app.close());

    it("shutdown is for the owner only, needs the request header, answers 202 and then runs the sequence once", async () => {
      expect((await app.inject({ method: "POST", url: "/api/v1/system/shutdown", headers: API_HEADERS })).statusCode).toBe(401);
      const setup = await app.inject({ method: "POST", url: "/api/v1/setup", headers: API_HEADERS, payload: OWNER });
      const cookie = sessionCookie(setup);
      expect((await app.inject({ method: "POST", url: "/api/v1/system/shutdown", headers: { cookie } })).json().error.code).toBe("CSRF_HEADER_MISSING");
      expect(shutdown).not.toHaveBeenCalled();

      const inject = authedInject(app, cookie);
      expect((await inject({ method: "GET", url: "/api/v1/system/info" })).json()).toMatchObject({ mode: "embedded", dataDir: ctx.dataDir, canShutdown: true });
      const res = await inject({ method: "POST", url: "/api/v1/system/shutdown" });
      expect(res.statusCode).toBe(202);
      await vi.waitFor(() => expect(shutdown).toHaveBeenCalledTimes(1));
    });
  });
});
