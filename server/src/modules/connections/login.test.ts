// Routes of the channel's own login and of the network's user search, with a fake driver.
import type { ConnectionLogin } from "@philotes/shared";
import { beforeEach, describe, expect, it } from "vitest";
import { MatrixHttpError } from "../../channels/matrix/http.js";
import { registerDriver } from "../../channels/registry.js";
import { ChannelLoginError, type ChannelDriver } from "../../channels/types.js";
import { type Inject, useTestApp } from "../../test/helpers.js";

const capabilities = { media: false, reactions: false, edit: false, delete: false, typing: false, readReceipts: false, pairing: ["login" as const] };
const calls: Array<[string, ...unknown[]]> = [];
let refuseWith: Error | null = null;
const step: ConnectionLogin = {
  flows: [{ id: "phone", name: "Phone", description: null }],
  step: { type: "fields", stepId: "s1", instructions: null, fields: [{ id: "phone", name: "Phone", type: "phone", description: null, options: [] }] },
};

const loginDriver: ChannelDriver = {
  channel: "logintest",
  capabilities,
  async start() {},
  async stop() {},
  async sendText() {
    return { id: "x" };
  },
  async getLogin(id) {
    calls.push(["get", id]);
    return { flows: step.flows, step: null };
  },
  async startLogin(id, flowId) {
    calls.push(["start", id, flowId]);
    if (refuseWith) throw refuseWith;
    if (flowId === "nope") throw new ChannelLoginError("LOGIN_VALUES_INVALID", "flowId");
    return step;
  },
  async submitLoginStep(id, stepId, values) {
    calls.push(["step", id, stepId, values]);
    if (stepId !== "s1") throw new ChannelLoginError("LOGIN_STEP_STALE");
    if (values.phone === "bad") throw new ChannelLoginError("LOGIN_VALUES_INVALID", "phone");
    return { flows: step.flows, step: { type: "done", account: "Ana" } };
  },
  async cancelLogin(id) {
    calls.push(["cancel", id]);
  },
  async searchUsers(id, query) {
    calls.push(["search", id, query]);
    return [{ address: "100", displayName: "Ana Exemplo", handle: "ana", phone: null }];
  },
};
const plainDriver: ChannelDriver = { channel: "plaintest", capabilities, async start() {}, async stop() {}, async sendText() { return { id: "x" }; } };
registerDriver(loginDriver);
registerDriver(plainDriver);

const ctx = useTestApp();
let owner: { inject: Inject; cookie: string };

beforeEach(async () => {
  owner = await ctx.signUpOwner();
  calls.length = 0;
  refuseWith = null;
});

async function connection(channel: string, start = true) {
  const res = await owner.inject({ method: "POST", url: "/api/v1/connections", payload: { channel, name: "Account" } });
  const id = res.json().id as string;
  if (start) expect((await owner.inject({ method: "POST", url: `/api/v1/connections/${id}/start` })).statusCode).toBe(200);
  return id;
}

describe("connection login routes", () => {
  it("walks the login and forwards only validated input", async () => {
    const id = await connection("logintest");
    expect((await owner.inject({ url: `/api/v1/connections/${id}/login` })).json()).toEqual({ flows: step.flows, step: null });
    const started = await owner.inject({ method: "POST", url: `/api/v1/connections/${id}/login`, payload: { flowId: "phone" } });
    expect(started.statusCode).toBe(200);
    expect(started.json()).toEqual(step);
    const done = await owner.inject({ method: "POST", url: `/api/v1/connections/${id}/login/step`, payload: { stepId: "s1", values: { phone: "+55 11 90000-0001" } } });
    expect(done.json().step).toEqual({ type: "done", account: "Ana" });
    expect((await owner.inject({ method: "DELETE", url: `/api/v1/connections/${id}/login` })).statusCode).toBe(204);
    expect(calls.map((c) => c[0])).toEqual(["get", "start", "step", "cancel"]);
  });

  it("maps the driver's refusals", async () => {
    const id = await connection("logintest");
    const stale = await owner.inject({ method: "POST", url: `/api/v1/connections/${id}/login/step`, payload: { stepId: "old", values: {} } });
    expect([stale.statusCode, stale.json().error.code]).toEqual([409, "LOGIN_STEP_STALE"]);
    const bad = await owner.inject({ method: "POST", url: `/api/v1/connections/${id}/login/step`, payload: { stepId: "s1", values: { phone: "bad" } } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error).toMatchObject({ code: "VALIDATION_ERROR", details: { issues: [expect.objectContaining({ path: "values.phone" })] } });
    const flow = await owner.inject({ method: "POST", url: `/api/v1/connections/${id}/login`, payload: { flowId: "nope" } });
    expect(flow.json().error.details.issues[0].path).toBe("flowId");
    // CR/LF never reach the driver.
    const crlf = await owner.inject({ method: "POST", url: `/api/v1/connections/${id}/login/step`, payload: { stepId: "s1", values: { phone: "1\r\n2" } } });
    expect(crlf.statusCode).toBe(400);
    expect(calls.filter((c) => c[0] === "step")).toHaveLength(2);
  });

  it("a bridge failure is 502 CHANNEL_REFUSED without bodies or secrets (trap 13)", async () => {
    const id = await connection("logintest");
    refuseWith = new MatrixHttpError("POST", "/login/start/{flow}", 400, "M_BAD_JSON");
    const res = await owner.inject({ method: "POST", url: `/api/v1/connections/${id}/login`, payload: { flowId: "phone" } });
    expect(res.statusCode).toBe(502);
    expect(res.json().error).toMatchObject({ code: "CHANNEL_REFUSED", details: { reason: "POST /login/start/{flow} 400 M_BAD_JSON" } });
  });

  it("refuses a stopped connection, a channel without login and an unknown connection", async () => {
    const stopped = await connection("logintest", false);
    expect((await owner.inject({ url: `/api/v1/connections/${stopped}/login` })).json().error.code).toBe("CONNECTION_NOT_RUNNING");
    const plain = await connection("plaintest");
    const unsupported = await owner.inject({ url: `/api/v1/connections/${plain}/login` });
    expect([unsupported.statusCode, unsupported.json().error.code]).toEqual([409, "CHANNEL_UNSUPPORTED"]);
    expect((await owner.inject({ url: `/api/v1/connections/${plain}/users?q=ana` })).json().error.code).toBe("CHANNEL_UNSUPPORTED");
    const missing = await owner.inject({ url: "/api/v1/connections/00000000-0000-4000-8000-000000000000/login" });
    expect(missing.statusCode).toBe(404);
  });

  it("searches the network's users", async () => {
    const id = await connection("logintest");
    const res = await owner.inject({ url: `/api/v1/connections/${id}/users?q=ana` });
    expect(res.json()).toEqual({ items: [{ address: "100", displayName: "Ana Exemplo", handle: "ana", phone: null }] });
    expect((await owner.inject({ url: `/api/v1/connections/${id}/users` })).statusCode).toBe(400);
  });

  it("needs the session and the CSRF header", async () => {
    const id = await connection("logintest");
    expect((await ctx.app.inject({ url: `/api/v1/connections/${id}/login` })).statusCode).toBe(401);
    const noHeader = await ctx.app.inject({ method: "POST", url: `/api/v1/connections/${id}/login`, headers: { cookie: owner.cookie }, payload: { flowId: "phone" } });
    expect(noHeader.statusCode).toBe(403);
  });

  it("lists the Matrix channels as unavailable when Matrix is not configured", async () => {
    const res = await owner.inject({ url: "/api/v1/connections" });
    const instagram = res.json().channels.find((c: { channel: string }) => c.channel === "instagram");
    expect(instagram).toMatchObject({ available: false, unavailableReason: "matrix_not_configured", userSearch: true });
    const create = await owner.inject({ method: "POST", url: "/api/v1/connections", payload: { channel: "instagram", name: "x" } });
    expect(create.json().error.code).toBe("CHANNEL_UNAVAILABLE");
  });
});
