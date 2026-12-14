// The routes of the components manager; the manager itself is tested in components/manager.test.ts.
import { componentIds, componentsAnswerSchema } from "@philotes/shared";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { platformKey } from "../../components/platform.js";
import { buildApp } from "../../app.js";
import { API_HEADERS, TEST_APP_OPTIONS, useTestApp } from "../../test/helpers.js";

const ctx = useTestApp();

describe("components routes", () => {
  it("are for the owner only, and writes need the request header", async () => {
    expect((await ctx.app.inject({ url: "/api/v1/components" })).statusCode).toBe(401);
    const owner = await ctx.signUpOwner();
    const noHeader = await ctx.app.inject({ method: "POST", url: "/api/v1/components/llama/install", headers: { cookie: owner.cookie } });
    expect(noHeader.json().error.code).toBe("CSRF_HEADER_MISSING");
    expect((await ctx.app.inject({ method: "POST", url: "/api/v1/components/llama/install", headers: API_HEADERS })).statusCode).toBe(401);
  });

  it("lists the whole catalog for this system", async () => {
    const owner = await ctx.signUpOwner();
    const answer = (await owner.inject({ url: "/api/v1/components" })).json();
    expect(componentsAnswerSchema.parse(answer)).toEqual(answer);
    expect(answer.platform).toBe(platformKey());
    expect(answer.items.map((i: { id: string }) => i.id)).toEqual([...componentIds]);
    expect(answer.freeBytes).toBeGreaterThan(0);
    // In a repository checkout the connector resolves from the app itself.
    expect(answer.items.find((i: { id: string }) => i.id === "whatsapp-connector")).toMatchObject({ state: "included", unavailableReason: null });
  });

  it("an unknown id is 404; one included in the app is 409", async () => {
    const owner = await ctx.signUpOwner();
    expect((await owner.inject({ method: "POST", url: "/api/v1/components/nope/install" })).statusCode).toBe(404);
    expect((await owner.inject({ method: "DELETE", url: "/api/v1/components/nope" })).statusCode).toBe(404);
    const res = await owner.inject({ method: "POST", url: "/api/v1/components/whatsapp-connector/install" });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toMatchObject({ code: "COMPONENT_INCLUDED" });
    expect((await owner.inject({ method: "DELETE", url: "/api/v1/components/whatsapp-connector" })).json().error).toMatchObject({ code: "COMPONENT_INCLUDED" });
  });

  it.skipIf(platformKey() === null)("install answers 202 and a failed download shows as failed; cancel and remove answer the list", async () => {
    const owner = await ctx.signUpOwner();
    const queued = await owner.inject({ method: "POST", url: "/api/v1/components/icloud-bridge/install" });
    expect(queued.statusCode).toBe(202);
    expect(queued.json().items.find((i: { id: string }) => i.id === "icloud-bridge").state).toMatch(/queued|installing|failed/);
    // The tests' fetch refuses every download.
    await vi.waitFor(async () => {
      const item = (await owner.inject({ url: "/api/v1/components" })).json().items.find((i: { id: string }) => i.id === "icloud-bridge");
      expect(item).toMatchObject({ state: "failed", failure: { reason: "network" } });
    });
    expect((await owner.inject({ method: "POST", url: "/api/v1/components/icloud-bridge/cancel" })).statusCode).toBe(200);
    expect((await owner.inject({ method: "DELETE", url: "/api/v1/components/icloud-bridge?deleteData=true" })).json().items.find((i: { id: string }) => i.id === "icloud-bridge").state).toBe("not_installed");
  });

  it.skipIf(platformKey() === null)("refuses to remove a runtime an installed model needs", async () => {
    const owner = await ctx.signUpOwner();
    mkdirSync(join(ctx.dataDir, "components/llama/b13171"), { recursive: true });
    mkdirSync(join(ctx.dataDir, "components/embeddinggemma-2/q8_0"), { recursive: true });
    const res = await owner.inject({ method: "DELETE", url: "/api/v1/components/llama" });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toMatchObject({ code: "COMPONENT_NEEDED", details: { neededBy: ["embeddinggemma-2"] } });
    expect((await owner.inject({ method: "DELETE", url: "/api/v1/components/embeddinggemma-2" })).statusCode).toBe(200);
    expect((await owner.inject({ method: "DELETE", url: "/api/v1/components/llama" })).json().items.find((i: { id: string }) => i.id === "llama").state).toBe("not_installed");
  });

  it("closing the app (the shutdown sequence) stops every process started from a component", async () => {
    const app = await buildApp({ db: ctx.db, ...TEST_APP_OPTIONS, dataDir: ctx.dataDir });
    const script = "process.stderr.write('pid ' + process.pid + '\\n'); setInterval(() => {}, 1000);";
    await app.supervisor.start("icloud-bridge", { command: process.execPath, args: ["-e", script], env: {}, cwd: ctx.dataDir, port: "pick", health: null, readyMs: 5_000 });
    let pid = 0;
    await vi.waitFor(() => {
      pid = Number(app.supervisor.state("icloud-bridge")?.stderrTail.find((l) => l.startsWith("pid "))?.slice(4));
      expect(pid).toBeGreaterThan(0);
    });
    await app.close();
    expect(() => process.kill(pid, 0)).toThrow();
  });
});
