import Fastify from "fastify";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serveWebApp } from "./static.js";

describe("serveWebApp", () => {
  const app = Fastify();
  let base: string;

  beforeAll(async () => {
    base = await mkdtemp(path.join(tmpdir(), "philotes-static-"));
    const dist = path.join(base, "dist");
    await mkdir(path.join(dist, "assets"), { recursive: true });
    await writeFile(path.join(dist, "index.html"), "<html>app</html>");
    await writeFile(path.join(dist, "assets", "main.js"), "console.log(1)");
    await writeFile(path.join(base, "secret.txt"), "secret");
    app.setNotFoundHandler((request, reply) => serveWebApp(reply, dist, request.url));
  });
  afterAll(() => app.close());

  it("serves hashed assets with a long cache", async () => {
    const res = await app.inject({ url: "/assets/main.js" });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toContain("text/javascript");
    expect(res.headers["cache-control"]).toContain("immutable");
  });

  it("falls back to index.html for client routes", async () => {
    const res = await app.inject({ url: "/people/123?tab=notes" });
    expect(res.body).toBe("<html>app</html>");
    expect(res.headers["cache-control"]).toBe("no-cache");
  });

  it("never serves files outside the dist directory", async () => {
    for (const url of ["/../secret.txt", "/%2e%2e/secret.txt", "/..%2fsecret.txt"]) {
      const res = await app.inject({ url });
      expect(res.body).toBe("<html>app</html>");
    }
  });
});
