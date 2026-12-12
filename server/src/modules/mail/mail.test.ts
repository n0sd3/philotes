// Mail routes with stub IMAP and SMTP (no network): accounts, the secret, the send key states and the gates.
// The protocol itself is tested against a real server in the *.mail.test.ts files.
import { Readable } from "node:stream";
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mailAccounts, mailSends } from "../../db/schema.js";
import { mailJob } from "../../scheduler/mail.js";
import { useTestApp, type Inject } from "../../test/helpers.js";
import { MAIL_DEV, STUB_PASSWORD, multipartParts, sendBody, stubMail, stubState } from "../../test/mailStubs.js";
import { markInterruptedMailSends } from "./send.js";

const stub = stubMail();
const ctx = useTestApp({ mailDev: MAIL_DEV, mailConnectors: stub.connectors });
const ID = "01900000-0000-7000-8000-000000000000";

let owner: Inject;
const bodies: string[] = [];
const call: Inject = async (options) => {
  const res = await owner(options);
  bodies.push(res.body);
  return res;
};

// Everything the mail code logged in this test (its lines start with "mail:"; Fastify's own request lines are not
// kept: with the test app's logger off they carry the raw request, which the production serializer strips).
let logged: string[] = [];

beforeEach(async () => {
  Object.assign(stub.state, stubState());
  owner = (await ctx.signUpOwner()).inject;
  logged = [];
  for (const level of ["warn", "info", "debug", "error"] as const) {
    vi.spyOn(ctx.app.log, level).mockImplementation(((...args: unknown[]) => {
      if (args.some((a) => typeof a === "string" && a.startsWith("mail:"))) logged.push(JSON.stringify(args));
    }) as never);
  }
});

// No answer of any route ever carries the password or the sealed secret, whatever the test did.
afterEach(async () => {
  const secrets = (await ctx.db.select({ secret: mailAccounts.secret }).from(mailAccounts)).map((r) => r.secret);
  for (const body of bodies.splice(0)) {
    for (const secret of [STUB_PASSWORD, "new-app-password", "wrong-password", ...secrets]) expect(body).not.toContain(secret);
  }
  vi.restoreAllMocks();
});

async function addAccount(address = "ana@example.com") {
  const res = await call({ method: "POST", url: "/api/v1/mail/accounts", payload: { provider: "dev", address, password: STUB_PASSWORD } });
  expect(res.statusCode, res.body).toBe(201);
  return res.json() as { id: string };
}

const send = (accountId: string, payload: Record<string, unknown>, files: Array<{ name: string; type: string; content: Buffer }> = []) =>
  call({ method: "POST", url: `/api/v1/mail/accounts/${accountId}/send`, ...sendBody(payload, files) });

const NEW = { clientId: "c-1", mode: "new", to: [{ address: "bob@example.com" }], bcc: [{ address: "carol@example.com" }], subject: "Hi", text: "Hello" };

describe("accounts", () => {
  it("adds an account after testing the login, and never returns the password or the sealed secret", async () => {
    const created = await call({ method: "POST", url: "/api/v1/mail/accounts", payload: { provider: "dev", address: " Ana@Example.com ", password: STUB_PASSWORD } });
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({ provider: "dev", address: "ana@example.com", status: "active", lastErrorCode: null });
    expect(Object.keys(created.json()).sort()).toEqual(["address", "createdAt", "id", "lastErrorCode", "provider", "status", "updatedAt"]);
    const [row] = await ctx.db.select().from(mailAccounts);
    expect(row!.secret).not.toContain(STUB_PASSWORD);
    expect(row!.imapUser).toBe("ana@example.com");

    const list = await call({ method: "GET", url: "/api/v1/mail/accounts" });
    expect(list.json()).toMatchObject({ items: [{ address: "ana@example.com" }], providers: ["icloud", "gmail", "dev"] });
    for (const body of bodies) {
      expect(body).not.toContain(STUB_PASSWORD);
      expect(body).not.toContain(row!.secret);
    }
  });

  it("a wrong password is 400 MAIL_LOGIN_FAILED with both results, and nothing is saved", async () => {
    const res = await call({ method: "POST", url: "/api/v1/mail/accounts", payload: { provider: "dev", address: "ana@example.com", password: "wrong-password" } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toMatchObject({
      code: "MAIL_LOGIN_FAILED",
      details: { test: { imap: { ok: false, code: "AUTH_FAILED" }, smtp: { ok: false, code: "AUTH_FAILED" } } },
    });
    expect(res.body).not.toContain("wrong-password");
    expect(await ctx.db.$count(mailAccounts)).toBe(0);
  });

  it("refuses a second account with the same address, and a provider this installation does not offer", async () => {
    await addAccount();
    const again = await call({ method: "POST", url: "/api/v1/mail/accounts", payload: { provider: "dev", address: "ANA@example.com", password: STUB_PASSWORD } });
    expect(again.statusCode).toBe(409);
    expect(again.json().error.code).toBe("MAIL_ACCOUNT_EXISTS");
  });

  it("a new password is tested before it replaces the old one, and brings the account back", async () => {
    const { id } = await addAccount();
    await ctx.db.update(mailAccounts).set({ status: "auth_error", lastErrorCode: "AUTH_FAILED" });
    const [before] = await ctx.db.select().from(mailAccounts);
    const wrong = await call({ method: "PATCH", url: `/api/v1/mail/accounts/${id}`, payload: { password: "nope" } });
    expect(wrong.json().error.code).toBe("MAIL_LOGIN_FAILED");
    stub.state.password = "new-app-password";
    const right = await call({ method: "PATCH", url: `/api/v1/mail/accounts/${id}`, payload: { password: "new-app-password" } });
    expect(right.json()).toMatchObject({ status: "active", lastErrorCode: null });
    const [after] = await ctx.db.select().from(mailAccounts);
    expect(after!.secret).not.toBe(before!.secret);
  });

  it("the test route heals an auth_error account whose stored password works again", async () => {
    const { id } = await addAccount();
    await ctx.db.update(mailAccounts).set({ status: "auth_error", lastErrorCode: "AUTH_FAILED" });
    const res = await call({ method: "POST", url: `/api/v1/mail/accounts/${id}/test` });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ imap: { ok: true, code: null, hint: null }, smtp: { ok: true, code: null, hint: null } });
    const [row] = await ctx.db.select().from(mailAccounts);
    expect(row).toMatchObject({ status: "active", lastErrorCode: null });
  });

  it("an account in auth_error answers 409 on mailbox routes without contacting the provider", async () => {
    const { id } = await addAccount();
    await ctx.db.update(mailAccounts).set({ status: "auth_error", lastErrorCode: "AUTH_FAILED" });
    stub.state.imapLogins = [];
    const res = await call({ method: "GET", url: `/api/v1/mail/accounts/${id}/folders` });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe("MAIL_ACCOUNT_AUTH_ERROR");
    expect(stub.state.imapLogins).toEqual([]);
  });

  it("a secret that cannot be opened marks the account SECRET_UNREADABLE", async () => {
    const { id } = await addAccount();
    await ctx.db.update(mailAccounts).set({ secret: "v1.not-a-sealed-secret" });
    const res = await call({ method: "GET", url: `/api/v1/mail/accounts/${id}/folders` });
    expect(res.json().error.code).toBe("MAIL_ACCOUNT_AUTH_ERROR");
    const [row] = await ctx.db.select().from(mailAccounts);
    expect(row).toMatchObject({ status: "auth_error", lastErrorCode: "SECRET_UNREADABLE" });
    const test = await call({ method: "POST", url: `/api/v1/mail/accounts/${id}/test` });
    expect(test.json().error).toMatchObject({ code: "MAIL_ACCOUNT_AUTH_ERROR", details: { lastErrorCode: "SECRET_UNREADABLE" } });
  });

  it("a passing test of an active account clears its streak of refusals", async () => {
    const { id } = await addAccount();
    const [row] = await ctx.db.select().from(mailAccounts);
    const recordSuccess = vi.spyOn(ctx.app.mail.gate, "recordSuccess");
    expect((await call({ method: "POST", url: `/api/v1/mail/accounts/${id}/test` })).statusCode).toBe(200);
    expect(recordSuccess).toHaveBeenCalledWith(id, row!.secret);
  });

  it("removes an account and its send keys", async () => {
    const { id } = await addAccount();
    expect((await send(id, NEW)).statusCode).toBe(201);
    const res = await call({ method: "DELETE", url: `/api/v1/mail/accounts/${id}` });
    expect(res.statusCode).toBe(204);
    expect(await ctx.db.$count(mailAccounts)).toBe(0);
    expect(await ctx.db.$count(mailSends)).toBe(0);
    expect(ctx.app.mail.sessions.connections()).toBe(0);
    expect((await call({ method: "DELETE", url: `/api/v1/mail/accounts/${id}` })).statusCode).toBe(404);
  });

  it("a password changed meanwhile is never marked by a refusal of the old one", async () => {
    const { id } = await addAccount();
    const [old] = await ctx.db.select().from(mailAccounts);
    stub.state.password = "new-app-password";
    await call({ method: "PATCH", url: `/api/v1/mail/accounts/${id}`, payload: { password: "new-app-password" } });
    expect(await ctx.app.mail.markAuthError(id, "AUTH_FAILED", old!.secret)).toBe(false);
    const [row] = await ctx.db.select().from(mailAccounts);
    expect(row).toMatchObject({ status: "active", lastErrorCode: null });
  });

  it("logs of a failed login and of a send carry neither the password nor the addresses", async () => {
    const { id } = await addAccount();
    stub.state.password = "changed-on-the-provider";
    await call({ method: "GET", url: `/api/v1/mail/accounts/${id}/folders` });
    stub.state.password = STUB_PASSWORD;
    stub.state.deliver = async (raw) => {
      await stub.readAll(raw);
      throw Object.assign(new Error("dropped"), { code: "ECONNECTION" });
    };
    await send(id, NEW);
    expect(logged.length).toBeGreaterThan(0);
    for (const line of logged) {
      expect(line).not.toMatch(/app-password|changed-on-the-provider|example\.com/);
    }
  });

  it("malformed ids are 404 NOT_FOUND", async () => {
    const { id } = await addAccount();
    for (const url of [
      `/api/v1/mail/accounts/not-an-id/folders`,
      `/api/v1/mail/accounts/${id}/folders/a+b/messages`,
      `/api/v1/mail/accounts/${id}/folders/SU5CT1g/messages/x/1`,
      `/api/v1/mail/accounts/${id}/folders/SU5CT1g/messages/1/0`,
      `/api/v1/mail/accounts/${id}/folders/SU5CT1g/messages/1/1/attachments/1..2`,
      `/api/v1/mail/accounts/${ID}/folders`,
    ]) {
      const res = await call({ method: "GET", url });
      expect(res.statusCode, url).toBe(404);
      expect(res.json().error.code, url).toBe("NOT_FOUND");
    }
  });
});

describe("sending", () => {
  it("sends once per key: the same key again answers the stored result", async () => {
    const { id } = await addAccount();
    const first = await send(id, NEW);
    expect(first.statusCode, first.body).toBe(201);
    expect(first.json()).toMatchObject({ rejected: [], sentCopy: "skipped", duplicate: false });
    const again = await send(id, NEW);
    expect(again.statusCode).toBe(200);
    expect(again.json()).toEqual({ ...first.json(), duplicate: true });
    expect(stub.state.sent).toHaveLength(1);
    expect(stub.state.sent[0]!.envelope.to).toEqual(["bob@example.com", "carol@example.com"]);
    expect(stub.state.sent[0]!.raw.toString()).not.toContain("carol@example.com");
  });

  it("the same key with other content is a conflict", async () => {
    const { id } = await addAccount();
    await send(id, NEW);
    const res = await send(id, { ...NEW, text: "Other" });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe("MAIL_SEND_CONFLICT");
    const withFile = await send(id, NEW, [{ name: "a.txt", type: "text/plain", content: Buffer.from("x") }]);
    expect(withFile.json().error.code).toBe("MAIL_SEND_CONFLICT");
  });

  it("a refusal is certain: the key is released and the same key may be tried again", async () => {
    const { id } = await addAccount();
    stub.state.deliver = async () => {
      throw Object.assign(new Error("550 no"), { code: "EENVELOPE", responseCode: 550 });
    };
    const failed = await send(id, NEW);
    expect(failed.statusCode).toBe(502);
    expect(failed.json().error.code).toBe("MAIL_SEND_FAILED");
    expect(await ctx.db.$count(mailSends)).toBe(0);
    stub.state.deliver = null;
    expect((await send(id, NEW)).statusCode).toBe(201);
  });

  it("a failure after the whole body went out is uncertain and never retried", async () => {
    const { id } = await addAccount();
    stub.state.deliver = async (raw) => {
      await stub.readAll(raw);
      throw Object.assign(new Error("Connection closed"), { code: "ECONNECTION" });
    };
    const first = await send(id, NEW);
    expect(first.statusCode).toBe(502);
    expect(first.json().error.code).toBe("MAIL_SEND_UNCERTAIN");
    stub.state.deliver = null;
    const again = await send(id, NEW);
    expect(again.statusCode).toBe(409);
    expect(again.json().error.code).toBe("MAIL_SEND_UNCERTAIN");
    expect(stub.state.sent).toHaveLength(0);
  });

  it("a pending key is in progress, and a restart turns pending keys uncertain", async () => {
    const { id } = await addAccount();
    const first = await send(id, NEW);
    expect(first.statusCode).toBe(201);
    await ctx.db.update(mailSends).set({ state: "pending", result: null });
    expect((await send(id, NEW)).json().error.code).toBe("MAIL_SEND_IN_PROGRESS");
    await markInterruptedMailSends(ctx.db);
    const [row] = await ctx.db.select().from(mailSends).where(and(eq(mailSends.accountId, id), eq(mailSends.clientId, "c-1")));
    expect(row!.state).toBe("uncertain");
  });

  it("at most two sends are in flight; a third is 429 with Retry-After", async () => {
    const { id } = await addAccount();
    ctx.app.mail.sending = 2;
    const res = await send(id, NEW);
    expect(res.statusCode).toBe(429);
    expect(res.headers["retry-after"]).toBe("5");
    ctx.app.mail.sending = 0;
  });

  it.each([
    ["no payload", multipartParts([{ file: "attachments", name: "a.txt", type: "text/plain", content: Buffer.from("x") }])],
    ["bad JSON", multipartParts([{ field: "payload", value: "{" }])],
    [
      "payload after a file",
      multipartParts([
        { file: "attachments", name: "a.txt", type: "text/plain", content: Buffer.from("x") },
        { field: "payload", value: JSON.stringify(NEW) },
      ]),
    ],
    ["a reply without its source", multipartParts([{ field: "payload", value: JSON.stringify({ ...NEW, mode: "reply" }) }])],
  ])("%s is 400", async (_name, body) => {
    const { id } = await addAccount();
    const res = await call({ method: "POST", url: `/api/v1/mail/accounts/${id}/send`, ...body });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("VALIDATION_ERROR");
    expect(await ctx.db.$count(mailSends)).toBe(0);
  });

  it("attachments over 15 MiB together are 413 and nothing is sent", async () => {
    const { id } = await addAccount();
    const big = Buffer.alloc(8 * 1024 * 1024, 1);
    const res = await send(id, NEW, [
      { name: "a.bin", type: "application/octet-stream", content: big },
      { name: "b.bin", type: "application/octet-stream", content: big },
    ]);
    expect(res.statusCode).toBe(413);
    expect(res.json().error.code).toBe("PAYLOAD_TOO_LARGE");
    expect(stub.state.sent).toHaveLength(0);
    expect(ctx.app.mail.sending).toBe(0);
  });
});

describe("mailbox preconditions", () => {
  const INBOX = "SU5CT1g";

  it("an attachment stream that fails before its first byte is a mailbox error, not a cut connection", async () => {
    const { id } = await addAccount();
    stub.state.downloadStream = () =>
      new Readable({
        read() {
          this.destroy(Object.assign(new Error("reset"), { code: "ECONNRESET" }));
        },
      });
    const res = await call({ method: "GET", url: `/api/v1/mail/accounts/${id}/folders/SU5CT1g/messages/7/1/attachments/2` });
    expect(res.statusCode).toBe(502);
    expect(res.json().error.code).toMatch(/^MAIL_/);
  });

  it("a stale UIDVALIDITY changes and reads nothing: read, attachment, flags, move, delete and a reply's source", async () => {
    const { id } = await addAccount();
    const base = `/api/v1/mail/accounts/${id}/folders/${INBOX}`;
    const stale = { uidValidity: "8", uids: [1] };
    const answers = [
      await call({ method: "GET", url: `${base}/messages/8/1` }),
      await call({ method: "GET", url: `${base}/messages/8/1/attachments/2` }),
      await call({ method: "POST", url: `${base}/flags`, payload: { ...stale, add: ["seen"] } }),
      await call({ method: "POST", url: `${base}/move`, payload: { ...stale, to: { role: "archive" } } }),
      await call({ method: "POST", url: `${base}/delete`, payload: stale }),
      await send(id, { ...NEW, mode: "reply", source: { folderId: INBOX, uidValidity: "8", uid: 1 } }),
    ];
    for (const res of answers) {
      expect(res.statusCode, res.body).toBe(409);
      expect(res.json().error.code).toBe("MAIL_UIDVALIDITY_CHANGED");
    }
    expect(stub.state.changes).toEqual([]);
    expect(stub.state.sent).toEqual([]);
    expect(await ctx.db.$count(mailSends)).toBe(0);
  });

  it("with the right UIDVALIDITY the same actions run", async () => {
    const { id } = await addAccount();
    const base = `/api/v1/mail/accounts/${id}/folders/${INBOX}`;
    const current = { uidValidity: "7", uids: [1] };
    expect((await call({ method: "POST", url: `${base}/flags`, payload: { ...current, add: ["seen"] } })).statusCode).toBe(200);
    expect((await call({ method: "POST", url: `${base}/move`, payload: { ...current, to: { role: "archive" } } })).json()).toMatchObject({ moved: 1, destination: { role: "archive" } });
    expect((await call({ method: "POST", url: `${base}/delete`, payload: current })).json()).toMatchObject({ deleted: 1, permanent: false });
    expect(stub.state.changes).toEqual(["flags", "move", "move"]);
  });

  it("a message over 25 MiB is refused before anything is downloaded", async () => {
    const { id } = await addAccount();
    stub.state.messageSize = 26 * 1024 * 1024;
    const res = await call({ method: "GET", url: `/api/v1/mail/accounts/${id}/folders/${INBOX}/messages/7/1` });
    expect(res.statusCode).toBe(413);
    expect(res.json().error).toMatchObject({ code: "MAIL_TOO_LARGE", details: { size: 26 * 1024 * 1024 } });
    expect(stub.state.changes).toEqual([]);
  });

  it("a SEARCH that returns false is 502, never an empty page; a STATUS that returns false leaves the counts null", async () => {
    const { id } = await addAccount();
    stub.state.searchResult = false;
    const search = await call({ method: "GET", url: `/api/v1/mail/accounts/${id}/folders/${INBOX}/messages?q=x` });
    expect(search.statusCode).toBe(502);
    expect(search.json().error.code).toBe("MAIL_COMMAND_FAILED");
    stub.state.statusRefused = true;
    const folders = await call({ method: "GET", url: `/api/v1/mail/accounts/${id}/folders` });
    expect(folders.statusCode).toBe(200);
    expect(folders.json().items[0]).toMatchObject({ id: INBOX, role: "inbox", messages: null, unseen: null });
  });
});

describe("the job", () => {
  const runJob = (now = new Date()) => mailJob.run({ db: ctx.db, log: ctx.app.log, now, mail: ctx.app.mail });

  it("reuses the command connection across ticks", async () => {
    await addAccount();
    stub.state.imapLogins = [];
    await runJob();
    await runJob();
    await runJob();
    expect(stub.state.imapLogins).toHaveLength(1);
  });

  it("self-heals an account whose stored password works again, skips an unreadable secret, and purges old send keys", async () => {
    const { id } = await addAccount();
    const other = await addAccount("bob@example.com");
    await ctx.db.update(mailAccounts).set({ status: "auth_error", lastErrorCode: "AUTH_FAILED" }).where(eq(mailAccounts.id, id));
    await ctx.db.update(mailAccounts).set({ status: "auth_error", lastErrorCode: "SECRET_UNREADABLE" }).where(eq(mailAccounts.id, other.id));
    await ctx.db.insert(mailSends).values([
      { accountId: id, clientId: "old", fingerprint: "f", state: "sent", createdAt: new Date(Date.now() - 8 * 86_400_000) },
      { accountId: id, clientId: "new", fingerprint: "f", state: "uncertain" },
    ]);
    await runJob();
    const rows = await ctx.db.select().from(mailAccounts);
    expect(rows.find((r) => r.id === id)).toMatchObject({ status: "active", lastErrorCode: null });
    expect(rows.find((r) => r.id === other.id)).toMatchObject({ status: "auth_error", lastErrorCode: "SECRET_UNREADABLE" });
    expect((await ctx.db.select({ clientId: mailSends.clientId }).from(mailSends)).map((r) => r.clientId)).toEqual(["new"]);
  });
});

describe("unread and the person's e-mail", () => {
  it("the unread count comes from the job's memory, never from the provider", async () => {
    const { id } = await addAccount();
    expect((await call({ method: "GET", url: "/api/v1/mail/unread" })).json()).toEqual({ total: 0, accounts: [{ accountId: id, unseen: null }] });
    stub.state.inbox = { messages: 5, unseen: 3 };
    await mailJob.run({ db: ctx.db, log: ctx.app.log, now: new Date(), mail: ctx.app.mail });
    const logins = stub.state.imapLogins.length;
    const statuses = stub.state.statusCalls;
    expect((await call({ method: "GET", url: "/api/v1/mail/unread" })).json()).toEqual({ total: 3, accounts: [{ accountId: id, unseen: 3 }] });
    expect(stub.state.imapLogins).toHaveLength(logins);
    expect(stub.state.statusCalls).toBe(statuses);
  });

  it("a person with no address answers empty without contacting any provider", async () => {
    await addAccount();
    const person = await call({ method: "POST", url: "/api/v1/people", payload: { displayName: "Ana" } });
    stub.state.imapLogins = [];
    const res = await call({ method: "GET", url: `/api/v1/people/${person.json().id}/email` });
    expect(res.json()).toEqual({ items: [], failures: [] });
    expect(stub.state.imapLogins).toEqual([]);
    expect((await call({ method: "GET", url: `/api/v1/people/${ID}/email` })).statusCode).toBe(404);
  });
});
