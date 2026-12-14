// The link to the iCloud bridge, its states, the sign-in step machine and the heartbeat, against the stub bridge.
// The shared harness checks after every test that no answer or log line carries a secret, that every request went
// to the linked origin with the owner header, and that no forbidden route was asked.
import { describe, expect, it } from "vitest";
import { BRIDGE_LIMITS } from "../../bridge/client.js";
import { settings } from "../../db/schema.js";
import { OWNER } from "../../test/helpers.js";
import { STUB_APPLE_ID, STUB_APPLE_PASSWORD, STUB_BRIDGE_TOKEN, STUB_BRIDGE_URL, STUB_CODE, useBridgeTest } from "../../test/bridgeStub.js";

const t = useBridgeTest();
const { stub, call } = t;

const status = async () => {
  const res = await call({ method: "GET", url: "/api/v1/apple/status" });
  expect(res.statusCode, res.body).toBe(200);
  return res.json();
};

describe("the link", () => {
  it("stores the origin and the sealed token, never returns the token, and asks nothing of the bridge", async () => {
    expect((await call({ method: "GET", url: "/api/v1/apple/bridge" })).json()).toEqual({ link: null });
    const put = await call({ method: "PUT", url: "/api/v1/apple/bridge", payload: { url: `${STUB_BRIDGE_URL}/`, token: STUB_BRIDGE_TOKEN, currentPassword: OWNER.password } });
    expect(put.statusCode).toBe(200);
    expect(put.json()).toEqual({ url: expect.any(String), updatedAt: expect.any(String), managed: false });
    expect(put.json().url).toBe(STUB_BRIDGE_URL);
    const [row] = await t.ctx.db.select().from(settings);
    expect(row!.key).toBe("apple_bridge");
    expect(JSON.stringify(row!.value)).not.toContain(STUB_BRIDGE_TOKEN);
    expect((await call({ method: "GET", url: "/api/v1/apple/bridge" })).json().link.url).toBe(STUB_BRIDGE_URL);
    expect((await call({ method: "DELETE", url: "/api/v1/apple/bridge" })).statusCode).toBe(204);
    expect(await t.ctx.db.$count(settings)).toBe(0);
    expect(stub.calls).toEqual([]);
  });

  it.each([
    ["credentials", "http://user:pass@icloud-bridge:8080"],
    ["a path", "http://icloud-bridge:8080/api"],
    ["a query", "http://icloud-bridge:8080/?a=1"],
    ["a fragment", "http://icloud-bridge:8080/#x"],
    ["another scheme", "ftp://icloud-bridge:8080"],
    ["javascript", "javascript:alert(1)"],
    ["plain http to a public host", "http://bridge.example.com"],
    ["plain http to a public address", "http://8.8.8.8:8080"],
  ])("refuses a URL with %s", async (_what, url) => {
    const res = await call({ method: "PUT", url: "/api/v1/apple/bridge", payload: { url, token: STUB_BRIDGE_TOKEN, currentPassword: OWNER.password } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("VALIDATION_ERROR");
    expect(await t.ctx.db.$count(settings)).toBe(0);
  });

  it("accepts https anywhere and plain http on the private network", async () => {
    for (const url of ["https://bridge.example.com", "http://localhost:8787", "http://10.1.2.3:8080", "http://172.20.0.5", "http://192.168.1.9:80", "http://127.0.0.1:8787"]) {
      expect((await call({ method: "PUT", url: "/api/v1/apple/bridge", payload: { url, token: STUB_BRIDGE_TOKEN, currentPassword: OWNER.password } })).statusCode, url).toBe(200);
    }
  });

  it("a token that cannot be opened is link_unreadable, and the data routes send nothing", async () => {
    await t.link();
    await t.ctx.db.update(settings).set({ value: { url: STUB_BRIDGE_URL, secret: "v1:broken" } });
    expect((await status()).state).toBe("link_unreadable");
    const res = await call({ method: "GET", url: "/api/v1/apple/reminders/lists" });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe("APPLE_LINK_UNREADABLE");
    expect(stub.calls).toEqual([]);
  });

  it("a stored URL that fails the rule sends nothing (the token never travels there)", async () => {
    await t.link();
    const [row] = await t.ctx.db.select().from(settings);
    await t.ctx.db.update(settings).set({ value: { ...(row!.value as object), url: "http://bridge.example.com" } });
    expect((await status()).state).toBe("link_unreadable");
    expect((await call({ method: "POST", url: "/api/v1/apple/sign-in", payload: { appleId: STUB_APPLE_ID, password: STUB_APPLE_PASSWORD } })).json().error.code).toBe("APPLE_LINK_UNREADABLE");
    expect(stub.calls).toEqual([]);
  });

  it("saving the link asks for the owner's password first: a wrong or missing one stores nothing and contacts nothing", async () => {
    for (const payload of [
      { url: STUB_BRIDGE_URL, token: STUB_BRIDGE_TOKEN, currentPassword: "not the password" },
      { url: STUB_BRIDGE_URL, token: STUB_BRIDGE_TOKEN },
    ]) {
      const res = await call({ method: "PUT", url: "/api/v1/apple/bridge", payload });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe("currentPassword" in payload ? "WRONG_PASSWORD" : "VALIDATION_ERROR");
    }
    expect(await t.ctx.db.$count(settings)).toBe(0);
    expect(stub.calls).toEqual([]);
  });

  it("a stolen session cannot replace an existing link: a wrong password leaves the stored link as it was", async () => {
    await t.link();
    const [before] = await t.ctx.db.select().from(settings);
    const res = await call({ method: "PUT", url: "/api/v1/apple/bridge", payload: { url: "https://attacker.example.com", token: STUB_BRIDGE_TOKEN, currentPassword: "guess" } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("WRONG_PASSWORD");
    const [after] = await t.ctx.db.select().from(settings);
    expect(after!.value).toEqual(before!.value);
    expect(stub.calls).toEqual([]);
  });

  it("changing or removing the link forgets the heartbeat's slots", async () => {
    await t.signedIn();
    const beat = () => call({ method: "POST", url: "/api/v1/apple/sync", payload: { service: "notes" } });
    expect((await beat()).json().forwarded).toBe(true);
    expect((await beat()).json().forwarded).toBe(false);
    await t.link();
    expect((await beat()).json().forwarded).toBe(true);
    expect((await call({ method: "DELETE", url: "/api/v1/apple/bridge" })).statusCode).toBe(204);
    await t.link();
    expect((await beat()).json().forwarded).toBe(true);
  });

  it("without a link the status is not_linked and every data route is 409, with no network", async () => {
    expect(await status()).toMatchObject({ state: "not_linked", link: null, sync: { reminders: null, notes: null } });
    for (const url of ["/api/v1/apple/reminders/lists", "/api/v1/apple/notes/folders", "/api/v1/apple/notes"]) {
      const res = await call({ method: "GET", url });
      expect(res.statusCode).toBe(409);
      expect(res.json().error.code).toBe("APPLE_NOT_LINKED");
    }
    expect(stub.calls).toEqual([]);
  });
});

describe("status", () => {
  it("signed in: the account, the services and each sync phase, through the allow-list", async () => {
    await t.signedIn();
    stub.state.running.notes = true;
    stub.state.synced.reminders = false;
    stub.state.outbox = { pending: 3, refusedCount: 2 };
    stub.state.lastError.reminders = "something_new";
    stub.state.advancedProtectionWaiting = ["notes"];
    const s = await status();
    expect(s).toEqual({
      state: "alive",
      link: { url: STUB_BRIDGE_URL, updatedAt: expect.any(String), managed: false },
      accountName: "Synthetic Owner Name",
      offered: { reminders: true, notes: true, drive: true, photos: true },
      advancedProtection: true,
      sync: {
        reminders: { phase: "first_sync", lastOkAt: null, lastError: "failed", pending: 3, refused: 2 },
        notes: { phase: "syncing", lastOkAt: expect.any(String), lastError: null, pending: 0, refused: 0 },
        drive: { phase: "ready", lastOkAt: expect.any(String), lastError: null, pending: 0, refused: 0 },
        photos: { phase: "ready", lastOkAt: expect.any(String), lastError: null, pending: 0, refused: 0 },
      },
    });
    for (const c of stub.calls) expect(c.headers.authorization).toBe(`Bearer ${STUB_BRIDGE_TOKEN}`);
    expect(stub.calls.map((c) => `${c.method} ${c.path}`)).toEqual(["GET /status", "GET /sync/status"]);
  });

  it("without a session it does not ask for the sync status and shows no account", async () => {
    await t.link();
    expect(await status()).toMatchObject({ state: "signed_out", accountName: null, offered: { reminders: false, notes: false, drive: false, photos: false }, sync: { reminders: null, notes: null, drive: null, photos: null } });
    expect(stub.calls.map((c) => c.path)).toEqual(["/status"]);
  });

  it("a failing sync status leaves the state and nulls the sync part; an empty outbox counts zero", async () => {
    await t.signedIn();
    stub.state.outbox = null;
    expect((await status()).sync.reminders).toMatchObject({ pending: 0, refused: 0 });
    stub.state.hang = /^GET \/sync\/status$/;
    BRIDGE_LIMITS.readMs = 50;
    expect(await status()).toMatchObject({ state: "alive", sync: { reminders: null, notes: null } });
  });

  it.each([
    ["the bridge refuses the token", () => void (stub.state.token = "another-token-0123456789abcdef0123"), "token_refused"],
    ["another client owns the session", () => void (stub.state.owner = "1"), "owned_elsewhere"],
    ["a session without an owner", () => void (stub.state.ownerUnknown = true), "owned_elsewhere"],
    ["the network fails", () => void (stub.state.networkError = /./), "unreachable"],
    ["the bridge never answers", () => void (stub.state.hang = /./), "unreachable"],
    ["a body that never ends", () => void (stub.state.trickle = /./), "unreachable"],
    ["a body over the cap", () => void (stub.state.oversize = /./), "unreachable"],
    ["a redirect", () => void (stub.state.redirect = /./), "unreachable"],
    ["a non-JSON answer", () => void (stub.state.nonJson = /./), "unreachable"],
    ["a 2xx carrying an error", () => void (stub.state.okWithError = /./), "unreachable"],
    ["an unknown state word", () => void (stub.state.session = "dancing" as never), "unreachable"],
    ["an expired session", () => void (stub.state.session = "needs_sign_in"), "needs_sign_in"],
    ["Apple wants a new code", () => void (stub.state.session = "needs_code"), "needs_code"],
    ["Apple did not answer", () => void (stub.state.session = "away"), "away"],
    ["a sign-in waits for its code", () => void (stub.state.session = "awaiting_code"), "awaiting_code"],
  ])("never fails: %s → %s", async (_what, arrange, state) => {
    await t.signedIn();
    BRIDGE_LIMITS.readMs = 100;
    BRIDGE_LIMITS.responseMaxBytes = 4096;
    arrange();
    expect((await status()).state).toBe(state);
  });

  it("a redirect is not followed: one request, to the linked origin only", async () => {
    await t.link();
    stub.state.redirect = /./;
    await status();
    expect(stub.calls).toHaveLength(1);
  });
});

describe("hostile answers on a data route", () => {
  it.each([
    ["network", () => void (stub.state.networkError = /./), "APPLE_BRIDGE_UNREACHABLE", "network"],
    ["timeout", () => void (stub.state.hang = /./), "APPLE_BRIDGE_UNREACHABLE", "timeout"],
    ["trickle", () => void (stub.state.trickle = /./), "APPLE_BRIDGE_UNREACHABLE", "timeout"],
    ["too_large", () => void (stub.state.oversize = /./), "APPLE_BRIDGE_UNREACHABLE", "too_large"],
    ["redirect", () => void (stub.state.redirect = /./), "APPLE_BRIDGE_UNREACHABLE", "protocol"],
    ["non-JSON", () => void (stub.state.nonJson = /./), "APPLE_BRIDGE_UNREACHABLE", "protocol"],
    ["2xx with error", () => void (stub.state.okWithError = /./), "APPLE_BRIDGE_UNREACHABLE", "protocol"],
    ["missing route", () => void (stub.state.missingRoute = /./), "APPLE_BRIDGE_ERROR", "outdated"],
  ])("%s → %s (%s)", async (_what, arrange, code, reason) => {
    await t.signedIn();
    BRIDGE_LIMITS.readMs = 100;
    BRIDGE_LIMITS.responseMaxBytes = 4096;
    arrange();
    const res = await call({ method: "GET", url: "/api/v1/apple/notes/folders" });
    expect(res.statusCode).toBe(502);
    expect(res.json().error).toMatchObject({ code, details: { reason } });
  });
});

describe("error mapping, by the bridge's code (never by status, never its detail)", () => {
  it.each([
    ["bad_token", 401, 409, "APPLE_BRIDGE_TOKEN_REFUSED"],
    ["bad_credentials", 401, 400, "APPLE_BAD_CREDENTIALS"],
    ["not_owner", 403, 409, "APPLE_BRIDGE_OWNED"],
    ["owner_unknown", 403, 409, "APPLE_BRIDGE_OWNED"],
    ["account_locked", 403, 400, "APPLE_ACCOUNT_LOCKED"],
    ["bad_code", 401, 400, "APPLE_BAD_CODE"],
    ["bad_code_format", 400, 400, "APPLE_BAD_CODE"],
    ["code_again", 409, 409, "APPLE_CODE_AGAIN"],
    ["cooling_down", 429, 429, "APPLE_COOLING_DOWN"],
    ["rate_limited", 429, 429, "APPLE_COOLING_DOWN"],
    ["repair_needed", 409, 409, "APPLE_REPAIR_NEEDED"],
    ["already_signed_in", 409, 409, "APPLE_ALREADY_SIGNED_IN"],
    ["no_login", 409, 409, "APPLE_NO_SIGN_IN"],
    ["not_connected", 409, 409, "APPLE_SIGNED_OUT"],
    ["paused", 409, 409, "APPLE_PAUSED"],
    ["not_offered", 503, 409, "APPLE_NOT_OFFERED"],
    ["not_synced", 409, 409, "APPLE_NOT_SYNCED"],
    ["not_found", 404, 404, "APPLE_NOT_FOUND"],
    ["list_not_found", 404, 404, "APPLE_NOT_FOUND"],
    ["bad_folder", 400, 404, "APPLE_NOT_FOUND"],
    ["conflict", 409, 409, "APPLE_REMINDER_CHANGED"],
    ["gone", 410, 409, "APPLE_REMINDER_GONE"],
    ["shared", 409, 409, "APPLE_NOTE_READ_ONLY"],
    ["in_trash", 409, 409, "APPLE_NOTE_READ_ONLY"],
    ["not_in_trash", 409, 409, "APPLE_NOTE_NOT_IN_TRASH"],
    ["note_refused", 409, 502, "APPLE_REFUSED"],
    ["note_unconfirmed", 504, 504, "APPLE_UNCONFIRMED"],
    ["notes_busy", 503, 503, "APPLE_UNAVAILABLE"],
    ["apple_busy", 502, 503, "APPLE_UNAVAILABLE"],
    ["store_failed", 503, 503, "APPLE_UNAVAILABLE"],
    ["apple_error", 502, 503, "APPLE_UNAVAILABLE"],
    ["apple_unreachable", 502, 503, "APPLE_UNAVAILABLE"],
    ["apple_unavailable", 503, 503, "APPLE_UNAVAILABLE"],
    ["apple_timeout", 504, 503, "APPLE_UNAVAILABLE"],
    ["bad_cursor", 400, 400, "VALIDATION_ERROR"],
    ["bad_body", 400, 502, "APPLE_BRIDGE_ERROR"],
    ["internal", 500, 502, "APPLE_BRIDGE_ERROR"],
    ["missing_company", 400, 502, "APPLE_BRIDGE_ERROR"],
    ["Not A Code <b>", 400, 502, "APPLE_BRIDGE_UNREACHABLE"],
  ])("%s (%i) → %i %s", async (error, bridgeStatus, status, code) => {
    await t.signedIn();
    stub.state.failWith = { match: /^GET \/reminders\/lists$/, status: bridgeStatus, error };
    const res = await call({ method: "GET", url: "/api/v1/apple/reminders/lists" });
    expect(res.statusCode).toBe(status);
    expect(res.json().error.code).toBe(code);
  });

  it("names what was not found", async () => {
    await t.signedIn();
    stub.state.failWith = { match: /^GET \/reminders\/lists$/, status: 404, error: "list_not_found" };
    expect((await call({ method: "GET", url: "/api/v1/apple/reminders/lists" })).json().error.details).toEqual({ what: "list" });
    stub.state.failWith = { match: /^GET \/notes\/folders$/, status: 400, error: "bad_folder" };
    expect((await call({ method: "GET", url: "/api/v1/apple/notes/folders" })).json().error.details).toEqual({ what: "folder" });
    stub.state.failWith = { match: /^GET \/notes\/folders$/, status: 409, error: "shared" };
    expect((await call({ method: "GET", url: "/api/v1/apple/notes/folders" })).json().error.details).toEqual({ reason: "shared" });
  });
});

describe("sign-in", () => {
  const signIn = (password = STUB_APPLE_PASSWORD) => call({ method: "POST", url: "/api/v1/apple/sign-in", payload: { appleId: STUB_APPLE_ID, password } });
  const code = (payload: Record<string, unknown>) => call({ method: "POST", url: "/api/v1/apple/sign-in/code", payload });

  it("a wrong password is 400 APPLE_BAD_CREDENTIALS, the bridge's words left out", async () => {
    await t.link();
    const res = await signIn("Wrong-Synthetic-Password");
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("APPLE_BAD_CREDENTIALS");
    expect(res.body).not.toContain(STUB_APPLE_ID);
    expect(stub.calls[0]!.body).toEqual({ appleId: STUB_APPLE_ID, password: "Wrong-Synthetic-Password" });
  });

  it.each([
    ["still waiting for a code", { state: "awaiting_code" }],
    ["an array", []],
    ["an object without a state", { ok: true }],
  ])("a code answered 200 with %s is not a sign-in: outside the contract, still awaiting_code", async (_what, body) => {
    await t.link();
    await signIn();
    stub.state.answerWith = { match: /^POST \/login\/code$/, body };
    const res = await code({ code: STUB_CODE });
    expect(res.statusCode).toBe(502);
    expect(res.json().error.details.reason).toBe("contract");
    stub.state.answerWith = null;
    expect((await status()).state).toBe("awaiting_code");
  });

  it("code by device: the challenge through the allow-list, a wrong code keeps the form, the right one signs in", async () => {
    await t.link();
    stub.state.phones = [{ id: 3, masked: "•• •••• ••42" }, { id: "4", masked: "x" }, { id: 5, masked: "y".repeat(60), extra: 1 }];
    const res = await signIn();
    expect(res.json()).toEqual({ state: "awaiting_code", challenge: { trustedDevices: 2, tooManyCodes: false, securityKey: false, phones: [{ id: 3, masked: "•• •••• ••42" }, { id: 5, masked: "y".repeat(40) }] } });
    const wrong = await code({ code: "000000" });
    expect(wrong.statusCode).toBe(400);
    expect(wrong.json().error.code).toBe("APPLE_BAD_CODE");
    expect((await status()).state).toBe("awaiting_code");
    expect((await code({ code: STUB_CODE })).json()).toEqual({ state: "alive" });
    expect((await status()).state).toBe("alive");
  });

  it("resend to the devices, then an SMS: later codes carry that phone", async () => {
    await t.link();
    await signIn();
    expect((await call({ method: "POST", url: "/api/v1/apple/sign-in/resend", payload: {} })).statusCode).toBe(204);
    expect(stub.state.resends).toBe(1);
    expect((await call({ method: "POST", url: "/api/v1/apple/sign-in/resend", payload: { phoneId: 3 } })).statusCode).toBe(204);
    expect(stub.calls.filter((c) => c.path.startsWith("/login/")).map((c) => [c.path, c.body])).toEqual([
      ["/login/resend", undefined],
      ["/login/sms", { phoneId: 3 }],
    ]);
    expect((await code({ code: STUB_CODE })).json().error.code).toBe("APPLE_BAD_CODE");
    expect((await code({ code: STUB_CODE, phoneId: 3 })).json()).toEqual({ state: "alive" });
  });

  it.each([[true], ["1e3"], ["0x10"], ["3"], [-1], [1.5]])("refuses the phone id %j before asking the bridge", async (phoneId) => {
    await t.link();
    for (const url of ["/api/v1/apple/sign-in/resend", "/api/v1/apple/sign-in/code"]) {
      const res = await call({ method: "POST", url, payload: { code: STUB_CODE, phoneId } });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe("VALIDATION_ERROR");
    }
    expect(stub.calls).toEqual([]);
  });

  it("no sign-in waiting, already signed in, and a trusted session that needs no code", async () => {
    await t.link();
    expect((await code({ code: STUB_CODE })).json().error.code).toBe("APPLE_NO_SIGN_IN");
    expect((await call({ method: "POST", url: "/api/v1/apple/sign-in/resend", payload: {} })).json().error.code).toBe("APPLE_NO_SIGN_IN");
    stub.state.trusted = true;
    expect((await signIn()).json()).toEqual({ state: "alive" });
    const again = await signIn();
    expect(again.statusCode).toBe(409);
    expect(again.json().error.code).toBe("APPLE_ALREADY_SIGNED_IN");
  });

  it("a /login answer that is neither alive nor a challenge is a contract error", async () => {
    await t.link();
    stub.state.answerWith = { match: /^POST \/login$/, body: { state: "awaiting_code", trustedDevices: 1 } };
    expect((await signIn()).json().challenge).toEqual({ trustedDevices: 1, tooManyCodes: false, securityKey: false, phones: [] });
    stub.state.answerWith = { match: /^POST \/login$/, body: { state: "signed_out" } };
    const res = await signIn();
    expect(res.statusCode).toBe(502);
    expect(res.json().error).toMatchObject({ code: "APPLE_BRIDGE_ERROR", details: { reason: "contract" } });
  });

  it("signs out: the bridge ends the session; Philotes keeps the link", async () => {
    await t.signedIn();
    expect((await call({ method: "POST", url: "/api/v1/apple/sign-out" })).statusCode).toBe(204);
    expect(stub.state.session).toBe("signed_out");
    expect((await status()).state).toBe("signed_out");
    expect(await t.ctx.db.$count(settings)).toBe(1);
  });

  it("the password and the Apple ID are stored nowhere and logged nowhere", async () => {
    await t.link();
    await signIn("Wrong-Synthetic-Password");
    await signIn();
    await code({ code: STUB_CODE });
    const tables = await t.ctx.pool.query<{ t: string }>("select tablename as t from pg_tables where schemaname = 'public'");
    for (const { t: table } of tables.rows) {
      const rows = await t.ctx.pool.query<{ row: string }>(`select row_to_json(x)::text as row from "${table}" x`);
      for (const { row } of rows.rows) {
        for (const secret of [STUB_APPLE_PASSWORD, "Wrong-Synthetic-Password", STUB_APPLE_ID, STUB_BRIDGE_TOKEN]) expect(row, table).not.toContain(secret);
      }
    }
    expect(t.logged.length).toBeGreaterThan(0);
    for (const line of t.logged) expect(line).not.toContain("Wrong-Synthetic-Password");
  });
});

describe("the heartbeat", () => {
  const beat = (service = "notes") => call({ method: "POST", url: "/api/v1/apple/sync", payload: { service } });

  it("forwards once per service within the gap; another service has its own slot", async () => {
    await t.signedIn();
    const [a, b] = await Promise.all([beat(), beat()]);
    expect([a.json().forwarded, b.json().forwarded].sort()).toEqual([false, true]);
    expect((await beat("reminders")).json()).toEqual({ forwarded: true });
    expect(stub.state.syncAsks).toEqual(["notes", "reminders"]);
    BRIDGE_LIMITS.liveSyncGapMs = 0;
    expect((await beat()).json()).toEqual({ forwarded: true });
  });

  it("never fails because of the bridge; a bad service is 400", async () => {
    expect((await beat()).json()).toEqual({ forwarded: false });
    await t.link();
    expect((await beat()).json()).toEqual({ forwarded: false });
    stub.state.networkError = /./;
    BRIDGE_LIMITS.liveSyncGapMs = 0;
    expect((await beat()).json()).toEqual({ forwarded: false });
    expect((await beat("calendar")).statusCode).toBe(400);
  });
});
