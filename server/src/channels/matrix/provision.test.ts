// The bridges' provisioning API and the login step machine against a stub bridge; the sync's ack rules against a
// stub homeserver. No real homeserver here (those tests are *.matrix.test.ts).
import type { ConnectionLogin } from "@philotes/shared";
import type { Readable } from "node:stream";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { MatrixConfig } from "../../config.js";
import type { Db } from "../../db/client.js";
import { PROVISIONING_SECRET, silentLogger, type StubBridge, stubBridge, waitFor } from "../../test/matrix.js";
import { ChannelLoginError, type ChannelHost, type ConnectionRow, type InboundMessage } from "../types.js";
import { isInfraFailure, MatrixHttpError, provision, request } from "./http.js";
import { checkValues, LoginMachine } from "./login.js";
import { downloadInto } from "./media.js";
import { NETWORKS, type Network } from "./networks.js";
import { MatrixConnection, type SyncResponse } from "./sync.js";

const silent = silentLogger;
const USER = "@philotes_0001:philotes.test";
const V3 = "/_matrix/provision/v3";
const V1 = "/_matrix/provision/v1";

let bridge: StubBridge;
let matrix: MatrixConfig;

beforeEach(async () => {
  bridge = await stubBridge();
  matrix = {
    homeserverUrl: bridge.url,
    serverName: "philotes.test",
    registrationSecret: "registration-secret",
    provisioningSecret: PROVISIONING_SECRET,
    channels: ["instagram", "messenger", "discord", "telegram"],
    provisioningUrls: { instagram: bridge.url, messenger: bridge.url, discord: bridge.url, telegram: bridge.url },
  };
});
afterEach(() => bridge.close());

const provisioning = (network: Network = NETWORKS.telegram) => ({ matrix, network, userId: USER });

describe("provisioning client", () => {
  it("sends the secret as a bearer token and the user as user_id", async () => {
    bridge.on(`GET ${V3}/whoami`, () => ({ body: { login_flows: [] } }));
    await provision(provisioning(), { path: "/whoami" });
    const [req] = bridge.requests;
    expect(req!.headers.authorization).toBe(`Bearer ${PROVISIONING_SECRET}`);
    expect(req!.query.get("user_id")).toBe(USER);
  });

  it("an error carries method, path template, status and code, never a body or a secret (trap 13)", async () => {
    const echo = { errcode: "M_BAD_JSON", error: `cookie sessionid=abc123 and ${PROVISIONING_SECRET}` };
    bridge.on(`POST ${V3}/login/step/l1/s1/cookies`, () => ({ status: 400, body: echo }));
    bridge.on(`GET ${V3}/whoami`, () => ({ status: 500, body: { errcode: PROVISIONING_SECRET.toUpperCase(), error: PROVISIONING_SECRET } }));
    const error = (await provision(provisioning(), { method: "POST", path: "/login/step/{login}/{step}/cookies", params: { login: "l1", step: "s1" }, body: { sessionid: "abc123" } }).catch((e: unknown) => e)) as Error;
    expect(error).toBeInstanceOf(MatrixHttpError);
    expect(error.message).toBe("POST /login/step/{login}/{step}/cookies 400 M_BAD_JSON");
    const other = (await provision(provisioning(), { path: "/whoami" }).catch((e: unknown) => e)) as Error;
    for (const text of [error.message, other.message, JSON.stringify(error), JSON.stringify(other)]) {
      expect(text).not.toContain("abc123");
      expect(text.toLowerCase()).not.toContain(PROVISIONING_SECRET);
    }
    expect(isInfraFailure(other)).toBe(true);
    expect(isInfraFailure(error)).toBe(false);
  });

  it("classifies transport failures as infrastructure", async () => {
    const refused = await request({ base: "http://127.0.0.1:1", path: "/x" }).catch((e: unknown) => e);
    expect(refused).toMatchObject({ transport: "network" });
    expect(isInfraFailure(refused)).toBe(true);
    expect(isInfraFailure(new MatrixHttpError("GET", "/x", 429, null))).toBe(true);
    expect(isInfraFailure(new MatrixHttpError("GET", "/x", 404, "M_NOT_FOUND"))).toBe(false);
    expect(isInfraFailure(Object.assign(new Error("db"), { code: "57P01" }))).toBe(true);
    expect(isInfraFailure(new Error("The server is shutting down"))).toBe(true);
  });
});

describe("login step machine", () => {
  const machine = (network: Network = NETWORKS.telegram, account: string | null = "Ana") => {
    const changes: number[] = [];
    const login = new LoginMachine({ provisioning: provisioning(network), log: silent, onChange: () => changes.push(1), onDone: async () => account });
    return { login, changes };
  };
  const flows = { login_flows: [{ id: "phone", name: "Phone number" }, { id: "manual", name: "Manual" }, { id: "qr", name: "QR" }], logins: [] };

  it("lists the bridge's flows, hiding Telegram's manual flow", async () => {
    bridge.on(`GET ${V3}/whoami`, () => ({ body: flows }));
    const { login } = machine();
    expect((await login.get()).flows.map((f) => f.id)).toEqual(["phone", "qr"]);
  });

  it("walks fields → display → done, checking the values first (trap 22)", async () => {
    bridge.on(`GET ${V3}/whoami`, () => ({ body: flows }));
    bridge.on(`POST ${V3}/login/start/phone`, () => ({
      body: {
        login_id: "l1",
        type: "user_input",
        step_id: "s.phone",
        instructions: "Enter your phone",
        user_input: { fields: [{ type: "phone_number", id: "phone", name: "Phone" }, { type: "select", id: "dc", name: "DC", options: ["a", "b"] }] },
      },
    }));
    bridge.on(`POST ${V3}/login/step/l1/s.phone/user_input`, () => ({ body: { login_id: "l1", type: "display_and_wait", step_id: "s.wait", display_and_wait: { type: "code", data: "12345" } } }));
    let release: () => void = () => undefined;
    const released = new Promise<void>((resolve) => (release = resolve));
    bridge.on(`POST ${V3}/login/step/l1/s.wait/display_and_wait`, async () => {
      await released;
      return { body: { login_id: "l1", type: "complete", step_id: "s.done" } };
    });
    const { login } = machine();
    const first = await login.start("phone");
    expect(first.step).toEqual({
      type: "fields",
      stepId: "s.phone",
      instructions: "Enter your phone",
      fields: [
        { id: "phone", name: "Phone", type: "phone", description: null, options: [] },
        { id: "dc", name: "DC", type: "select", description: null, options: ["a", "b"] },
      ],
    });
    const refused = async (stepId: string, values: Record<string, string>) => (await login.submit(stepId, values).catch((e: unknown) => e)) as ChannelLoginError;
    expect(await refused("s.other", { phone: "+5511900000001", dc: "a" })).toMatchObject({ code: "LOGIN_STEP_STALE" });
    expect(await refused("s.phone", { phone: "+5511900000001", dc: "a", extra: "x" })).toMatchObject({ code: "LOGIN_VALUES_INVALID", field: "extra" });
    expect(await refused("s.phone", { dc: "a" })).toMatchObject({ code: "LOGIN_VALUES_INVALID", field: "phone" });
    expect(await refused("s.phone", { phone: "+55\r\n11", dc: "a" })).toMatchObject({ code: "LOGIN_VALUES_INVALID", field: "phone" });
    expect(await refused("s.phone", { phone: "+5511900000001", dc: "z" })).toMatchObject({ code: "LOGIN_VALUES_INVALID", field: "dc" });
    expect(bridge.requests.filter((r) => r.path.includes("/login/step/"))).toHaveLength(0);

    const display = await login.submit("s.phone", { phone: "+5511900000001", dc: "a" });
    expect(display.step).toEqual({ type: "display", stepId: "s.wait", instructions: null, display: "code", data: "12345" });
    expect(bridge.requests.find((r) => r.path.endsWith("/user_input"))!.body).toEqual({ phone: "+5511900000001", dc: "a" });
    // A second submit of the same step is stale: the bridge has moved on.
    expect(await refused("s.phone", { phone: "+5511900000001", dc: "a" })).toMatchObject({ code: "LOGIN_STEP_STALE" });
    release();
    const done = await waitFor(async () => ((await login.get()).step?.type === "done" ? (await login.get()).step : null), 5000, "done step");
    expect(done).toEqual({ type: "done", account: "Ana" });
  });

  it("cookies: required ids only, and the domain from the bridge", async () => {
    bridge.on(`GET ${V3}/whoami`, () => ({ body: { login_flows: [{ id: "cookies" }], logins: [] } }));
    bridge.on(`POST ${V3}/login/start/cookies`, () => ({
      body: { login_id: "l2", type: "cookies", step_id: "s.c", cookies: { url: "https://www.instagram.com/", fields: [{ id: "sessionid", required: true, sources: [{ cookie_domain: "instagram.com" }] }, { id: "csrftoken", required: false }] } },
    }));
    const { login } = machine(NETWORKS.instagram);
    const step = (await login.start("cookies")).step;
    expect(step).toEqual({ type: "cookies", stepId: "s.c", instructions: null, url: "https://www.instagram.com/", domain: "instagram.com", fields: [{ id: "sessionid", required: true }, { id: "csrftoken", required: false }] });
    expect(await login.submit("s.c", { csrftoken: "x" }).catch((e: unknown) => e)).toMatchObject({ code: "LOGIN_VALUES_INVALID", field: "sessionid" });
  });

  it("a bridge refusal becomes an error step without the body; an account already logged in is refused", async () => {
    bridge.on(`GET ${V3}/whoami`, () => ({ body: flows }));
    bridge.on(`POST ${V3}/login/start/phone`, () => ({ status: 400, body: { errcode: "FI.MAU.BAD_INPUT", error: `echo ${PROVISIONING_SECRET}` } }));
    const { login } = machine();
    const answer: ConnectionLogin = await login.start("phone");
    expect(answer.step).toEqual({ type: "error", reason: "400 FI.MAU.BAD_INPUT" });
    bridge.on(`GET ${V3}/whoami`, () => ({ body: { ...flows, logins: [{ id: "900", name: "Ana" }] } }));
    expect(await login.start("phone").catch((e: unknown) => e)).toMatchObject({ code: "LOGIN_ALREADY_DONE" });
    expect(await login.start("manual").catch((e: unknown) => e)).toBeInstanceOf(ChannelLoginError);
  });

  it("cancel stops the wait: a late answer changes nothing", async () => {
    bridge.on(`GET ${V3}/whoami`, () => ({ body: flows }));
    bridge.on(`POST ${V3}/login/start/qr`, () => ({ body: { login_id: "l3", type: "display_and_wait", step_id: "s.qr", display_and_wait: { type: "qr", data: "qr-1" } } }));
    bridge.on(`POST ${V3}/login/step/l3/s.qr/display_and_wait`, async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
      return { body: { type: "complete" } };
    });
    const { login } = machine();
    expect((await login.start("qr")).step).toMatchObject({ type: "display", display: "qr", data: "qr-1" });
    login.cancel();
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect((await login.get()).step).toBeNull();
  });

  it("Discord: the QR comes over a WebSocket authorised by header, not subprotocol (trap 22)", async () => {
    bridge.on(`GET ${V1}/ping`, () => ({ body: { discord: { logged_in: false } } }));
    bridge.onQrSocket((socket) => {
      socket.send(JSON.stringify({ code: "qr-discord-1" }));
      setTimeout(() => socket.send(JSON.stringify({ success: true, id: "123456789012345678", username: "ana" })), 100);
    });
    const { login } = machine(NETWORKS.discord, null);
    const first = await login.start("qr");
    expect(first.flows).toEqual([{ id: "qr", name: "QR code", description: null }]);
    expect(first.step).toMatchObject({ type: "display", display: "qr", data: "qr-discord-1" });
    const upgrade = bridge.requests.find((r) => r.method === "UPGRADE")!;
    expect(upgrade.path).toBe(`${V1}/login/qr`);
    expect(upgrade.headers.authorization).toBe(`Bearer ${PROVISIONING_SECRET}`);
    expect(upgrade.headers["sec-websocket-protocol"]).toBeUndefined();
    expect(upgrade.query.get("user_id")).toBe(USER);
    await waitFor(async () => (await login.get()).step?.type === "done", 5000, "done");
    expect((await login.get()).step).toEqual({ type: "done", account: "ana" });
  });

  it("checkValues alone", () => {
    expect(() => checkValues([{ id: "a", required: false, options: null }], {})).not.toThrow();
    expect(() => checkValues([], { a: "x" })).toThrow(ChannelLoginError);
  });
});

// ---- The sync, with a stub homeserver and a recording host ----

type Recorded = { received: InboundMessage[]; acks: Array<[string, number, string | null | undefined]>; host: ChannelHost };

const emptyQuery: Record<string, unknown> = { from: () => emptyQuery, innerJoin: () => emptyQuery, where: async () => [] };

function fakeHost(): Recorded {
  const received: InboundMessage[] = [];
  const acks: Recorded["acks"] = [];
  const host = {
    connectionId: "00000000-0000-4000-8000-000000000001",
    // Nothing is stored yet: the only query (already stored?) answers no rows.
    db: { select: () => emptyQuery } as unknown as Db,
    logger: silent,
    receiveMessage: async (m: InboundMessage) => {
      received.push(m);
      return { conversationId: "c", stored: true };
    },
    updateAck: async () => undefined,
    applyEdit: async () => undefined,
    applyDelete: async () => undefined,
    upsertIdentity: async () => ({ identityId: "i", personId: null, metadata: {} }),
    updateAckThrough: async (chatId: string, ack: number, throughId?: string | null) => void acks.push([chatId, ack, throughId]),
    setStatus: async () => undefined,
    saveSecret: async () => undefined,
    loadSecret: async () => "token",
    saveCursor: async () => undefined,
    storeMedia: async (stream: Readable) => {
      for await (const chunk of stream) void chunk;
      return { mediaId: "m", size: 0 };
    },
  } as unknown as ChannelHost;
  return { received, acks, host };
}

const row = (selfExternalId: string | null = null) =>
  ({ id: "00000000-0000-4000-8000-000000000001", channel: "discord", name: "x", status: "connecting", statusDetail: null, enabled: true, config: {}, syncCursor: "s0", selfExternalId }) as unknown as ConnectionRow;

describe("own-account ghost from the bridge (trap 1)", () => {
  it.each([
    ["instagram", "@instagram_900:philotes.test"],
    ["messenger", "@facebook_900:philotes.test"],
    ["telegram", "@telegram_900:philotes.test"],
  ] as const)("%s: from whoami's login id", async (channel, ghost) => {
    bridge.on(`GET ${V3}/whoami`, () => ({ body: { login_flows: [], logins: [{ id: "900", name: "Ana" }] } }));
    const conn = new MatrixConnection(matrix, NETWORKS[channel], "secret-key", row(), fakeHost().host);
    expect(await conn.bridgeAccount()).toMatchObject({ loggedIn: true, selfGhost: ghost, account: "Ana" });
  });

  it("discord: from ping's id", async () => {
    bridge.on(`GET ${V1}/ping`, () => ({ body: { discord: { logged_in: true, id: "123456789012345678", username: "ana" } } }));
    const conn = new MatrixConnection(matrix, NETWORKS.discord, "secret-key", row(), fakeHost().host);
    expect(await conn.bridgeAccount()).toMatchObject({ loggedIn: true, selfGhost: "@discord_123456789012345678:philotes.test" });
  });
});

describe("Discord acks inferred from activity (trap 21)", () => {
  it("contact typing moves our messages to 3; a contact message moves them to 4 through it", async () => {
    const { host, acks, received } = fakeHost();
    const conn = new MatrixConnection(matrix, NETWORKS.discord, "secret-key", row(), host);
    const ghost = "@discord_111111111111111111:philotes.test";
    const batch: SyncResponse = {
      next_batch: "s1",
      rooms: {
        join: {
          "!dm:philotes.test": {
            state: { events: [{ type: "m.room.member", state_key: ghost, sender: ghost, content: { membership: "join", displayname: "Ana" } }] },
            timeline: { events: [{ type: "m.room.message", event_id: "$reply", sender: ghost, origin_server_ts: 1, content: { msgtype: "m.text", body: "hi" } }] },
            ephemeral: { events: [{ type: "m.typing", content: { user_ids: [ghost] } }, { type: "m.receipt", content: { $x: { "m.read": { [ghost]: {} } } } }] },
          },
        },
      },
    };
    const process = (conn as unknown as { processBatch(b: SyncResponse, first: boolean): Promise<boolean> }).processBatch.bind(conn);
    expect(await process(batch, false)).toBe(true);
    expect(received.map((m) => m.id)).toEqual(["$reply"]);
    // Discord has no read receipts: the m.receipt is ignored.
    expect(acks).toEqual([
      [ghost, 3, undefined],
      [ghost, 4, "$reply"],
    ]);
  });
});

describe("media download (trap 20)", () => {
  it("a file the homeserver no longer has: the message is stored with what the file was, and the cursor moves", async () => {
    const { host, received } = fakeHost();
    const conn = new MatrixConnection(matrix, NETWORKS.telegram, "secret-key", row(), host);
    const ghost = "@telegram_100:philotes.test";
    const batch: SyncResponse = {
      next_batch: "s2",
      rooms: {
        join: {
          "!dm:philotes.test": {
            state: { events: [{ type: "m.room.member", state_key: ghost, sender: ghost, content: { membership: "join" } }] },
            timeline: { events: [{ type: "m.room.message", event_id: "$file", sender: ghost, origin_server_ts: 1, content: { msgtype: "m.file", body: "report.pdf", url: "mxc://philotes.test/gone" } }] },
          },
        },
      },
    };
    const process = (conn as unknown as { processBatch(b: SyncResponse, first: boolean): Promise<boolean> }).processBatch.bind(conn);
    expect(await process(batch, false)).toBe(true);
    expect(received[0]).toMatchObject({ id: "$file", kind: "document", mediaId: null, body: "report.pdf" });
  });

  it("a 404 is the file's own failure; a 5xx or a broken connection is infrastructure", async () => {
    const { host } = fakeHost();
    const session = { homeserverUrl: bridge.url, token: "t", signal: new AbortController().signal };
    bridge.on("GET /_matrix/client/v1/media/download/philotes.test/gone", () => ({ status: 404, body: { errcode: "M_NOT_FOUND" } }));
    bridge.on("GET /_matrix/client/v1/media/download/philotes.test/busy", () => ({ status: 502 }));
    const gone = await downloadInto(session, host, "mxc://philotes.test/gone", { chatId: "c" }).catch((e: unknown) => e);
    expect(gone).toMatchObject({ status: 404 });
    expect(isInfraFailure(gone)).toBe(false);
    expect(isInfraFailure(await downloadInto(session, host, "mxc://philotes.test/busy", { chatId: "c" }).catch((e: unknown) => e))).toBe(true);
    const down = { ...session, homeserverUrl: "http://127.0.0.1:1" };
    expect(isInfraFailure(await downloadInto(down, host, "mxc://philotes.test/x", { chatId: "c" }).catch((e: unknown) => e))).toBe(true);
  });
});
