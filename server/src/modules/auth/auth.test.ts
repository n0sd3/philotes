import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { buildApp } from "../../app.js";
import { account } from "../../db/schema.js";
import { API_HEADERS, authedInject, OWNER, sessionCookie, TEST_APP_OPTIONS, useTestApp } from "../../test/helpers.js";
import { currentCost, hashPassword, STRONG_COST, verifyPassword } from "./password.js";

const ctx = useTestApp();

const login = (password = OWNER.password, email = OWNER.email) =>
  ctx.app.inject({ method: "POST", url: "/api/v1/auth/login", headers: API_HEADERS, payload: { email, password } });

describe("setup", () => {
  it("reports that setup is needed until the owner exists", async () => {
    const before = await ctx.app.inject({ url: "/api/v1/setup/status" });
    expect(before.json()).toEqual({ needsSetup: true });
    await ctx.signUpOwner();
    const after = await ctx.app.inject({ url: "/api/v1/setup/status" });
    expect(after.json()).toEqual({ needsSetup: false });
  });

  it("creates the owner, signs in and answers 409 forever after", async () => {
    const owner = await ctx.signUpOwner();
    const me = await owner.inject({ url: "/api/v1/auth/me" });
    expect(me.statusCode).toBe(200);
    expect(me.json()).toMatchObject({ displayName: OWNER.displayName, email: OWNER.email, locale: "pt-BR", theme: "system" });
    expect(me.json()).not.toHaveProperty("passwordHash");

    const again = await ctx.app.inject({ method: "POST", url: "/api/v1/setup", headers: API_HEADERS, payload: OWNER });
    expect(again.statusCode).toBe(409);
    expect(again.json().error.code).toBe("ALREADY_SET_UP");
  });

  it("stores the browser's time zone and language, ignoring an unknown zone", async () => {
    const setUp = (extra: object) =>
      ctx.app.inject({ method: "POST", url: "/api/v1/setup", headers: API_HEADERS, payload: { ...OWNER, ...extra } });
    const created = await setUp({ timezone: "America/Sao_Paulo", locale: "en" });
    expect(created.json()).toMatchObject({ timezone: "America/Sao_Paulo", locale: "en" });

    await ctx.db.delete(account);
    const fallback = await setUp({ timezone: "Mars/Olympus" });
    expect(fallback.json()).toMatchObject({ timezone: "UTC", locale: "pt-BR" });
  });

  it("rejects a short password with the validation envelope", async () => {
    const res = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/setup",
      headers: API_HEADERS,
      payload: { ...OWNER, password: "short" },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("VALIDATION_ERROR");
    expect(res.json().error.details.issues[0].path).toBe("password");
  });

  it("sets an httpOnly SameSite=Strict session cookie", async () => {
    const res = await ctx.app.inject({ method: "POST", url: "/api/v1/setup", headers: API_HEADERS, payload: OWNER });
    const cookie = res.cookies.find((c) => c.name === "philotes_session");
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: "Strict", path: "/" });
  });
});

describe("authentication guard", () => {
  it("answers 401 without a session and keeps health public", async () => {
    await ctx.signUpOwner();
    const me = await ctx.app.inject({ url: "/api/v1/auth/me" });
    expect(me.statusCode).toBe(401);
    expect(me.json().error.code).toBe("UNAUTHENTICATED");
    const forged = await ctx.app.inject({ url: "/api/v1/groups", cookies: { philotes_session: "forged" } });
    expect(forged.statusCode).toBe(401);
    expect((await ctx.app.inject({ url: "/api/v1/health" })).statusCode).toBe(200);
  });

  it("rejects state-changing requests without the X-Philotes-Request header", async () => {
    const owner = await ctx.signUpOwner();
    const res = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/groups",
      cookies: { philotes_session: owner.cookie.split("=")[1]! },
      payload: { name: "Family" },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe("CSRF_HEADER_MISSING");
  });

  it("rejects setup and login without the X-Philotes-Request header", async () => {
    for (const url of ["/api/v1/setup", "/api/v1/auth/login"]) {
      const res = await ctx.app.inject({ method: "POST", url, payload: OWNER });
      expect(res.statusCode).toBe(403);
      expect(res.json().error.code).toBe("CSRF_HEADER_MISSING");
    }
  });

  it("answers 401 on every registered /api route without a session, except the public ones", async () => {
    await ctx.signUpOwner();
    await ctx.app.ready();
    const PUBLIC_ROUTES = ["GET /api/v1/health", "GET /api/v1/setup/status", "POST /api/v1/setup", "POST /api/v1/auth/login"];
    // printRoutes draws a tree: a child line holds only its suffix (`└── /:id`), indented 4 characters per level.
    const routes: { method: string; path: string }[] = [];
    const parents: string[] = [];
    for (const line of ctx.app.printRoutes({ commonPrefix: false }).split("\n")) {
      const node = /^([│ ]*)[├└]── (\S+)(?: \(([A-Z, ]+)\))?/.exec(line);
      if (!node) continue;
      parents.length = node[1]!.length / 4;
      parents.push(node[2]!);
      const path = parents.join("").replace(/:\w+/g, "01900000-0000-7000-8000-000000000000");
      for (const method of node[3]?.split(", ") ?? []) {
        if (path.startsWith("/api/") && method !== "HEAD" && method !== "OPTIONS") routes.push({ method, path });
      }
    }
    // The walk must see the modules, nested paths included, otherwise it would pass on a partial list.
    const ID = "01900000-0000-7000-8000-000000000000";
    expect(routes.length).toBeGreaterThan(60);
    expect(routes).toContainEqual({ method: "GET", path: "/api/v1/groups" });
    expect(routes).toContainEqual({ method: "PUT", path: `/api/v1/groups/${ID}/members/${ID}` });
    expect(routes).toContainEqual({ method: "POST", path: `/api/v1/trash/people/${ID}/restore` });
    expect(routes).toContainEqual({ method: "GET", path: "/api/v1/transfer/export/json" });
    expect(routes).toContainEqual({ method: "PUT", path: `/api/v1/conversations/${ID}/messages/${ID}/reaction` });
    expect(routes).toContainEqual({ method: "POST", path: `/api/v1/conversations/${ID}/messages/media` });
    expect(routes).toContainEqual({ method: "GET", path: `/api/v1/media/${ID}` });
    expect(routes).toContainEqual({ method: "GET", path: "/api/v1/events" });
    expect(routes).toContainEqual({ method: "POST", path: `/api/v1/mail/accounts/${ID}/send` });
    expect(routes).toContainEqual({ method: "GET", path: `/api/v1/mail/accounts/${ID}/folders/${ID}/messages/${ID}/${ID}/attachments/${ID}` });
    expect(routes).toContainEqual({ method: "POST", path: `/api/v1/mail/accounts/${ID}/folders/${ID}/delete` });
    expect(routes).toContainEqual({ method: "GET", path: `/api/v1/people/${ID}/email` });
    expect(routes).toContainEqual({ method: "GET", path: "/api/v1/mail/unread" });
    for (const route of [
      "GET /icloud/accounts",
      "POST /icloud/accounts",
      `PATCH /icloud/accounts/${ID}`,
      `POST /icloud/accounts/${ID}/test`,
      `DELETE /icloud/accounts/${ID}`,
      "GET /icloud/calendars",
      `PATCH /icloud/calendars/${ID}`,
      "GET /icloud/events",
      `GET /icloud/calendars/${ID}/events/${ID}`,
      `POST /icloud/calendars/${ID}/events`,
      `PATCH /icloud/calendars/${ID}/events/${ID}`,
      `DELETE /icloud/calendars/${ID}/events/${ID}`,
      `POST /icloud/accounts/${ID}/contacts/preview`,
      `POST /icloud/accounts/${ID}/contacts/import`,
      "GET /apple/bridge",
      "PUT /apple/bridge",
      "DELETE /apple/bridge",
      "GET /apple/status",
      "POST /apple/sign-in",
      "POST /apple/sign-in/code",
      "POST /apple/sign-in/resend",
      "POST /apple/sign-out",
      "POST /apple/sync",
      "GET /apple/reminders/lists",
      "GET /apple/reminders",
      `GET /apple/reminders/${ID}`,
      "POST /apple/reminders",
      `PATCH /apple/reminders/${ID}`,
      `DELETE /apple/reminders/${ID}`,
      "GET /apple/notes/folders",
      "GET /apple/notes",
      `GET /apple/notes/${ID}`,
      "POST /apple/notes",
      `POST /apple/notes/${ID}/move`,
      `POST /apple/notes/${ID}/trash`,
      `POST /apple/notes/${ID}/restore`,
      "GET /apple/photos/counts",
      "GET /apple/photos",
      `GET /apple/photos/albums/${ID}`,
      `GET /apple/photos/${ID}/thumb`,
      `GET /apple/photos/${ID}/full`,
      `GET /apple/photos/${ID}/original`,
      "GET /apple/drive/items",
      "GET /apple/drive/recents",
      "GET /apple/drive/trash",
      "GET /apple/drive/storage",
      `GET /apple/drive/items/${ID}/download`,
      "POST /apple/drive/folders",
      `POST /apple/drive/items/${ID}/rename`,
      `POST /apple/drive/items/${ID}/move`,
      `POST /apple/drive/items/${ID}/trash`,
      `POST /apple/drive/trash/${ID}/restore`,
      "POST /apple/drive/upload",
      "GET /components",
      `POST /components/${ID}/install`,
      `POST /components/${ID}/cancel`,
      `DELETE /components/${ID}`,
      "GET /ai/settings",
      "PUT /ai/settings",
      "POST /ai/test",
      `POST /ai/transcribe/${ID}/${ID}`,
      `POST /ai/describe/${ID}/${ID}`,
    ]) {
      const [method, path] = route.split(" ") as [string, string];
      expect(routes).toContainEqual({ method, path: `/api/v1${path}` });
    }
    const open: string[] = [];
    for (const { method, path } of routes) {
      if (PUBLIC_ROUTES.includes(`${method} ${path}`)) continue;
      const res = await ctx.app.inject({ method: method as "GET", url: path, headers: API_HEADERS });
      if (res.statusCode !== 401) open.push(`${method} ${path} -> ${res.statusCode}`);
    }
    expect(open).toEqual([]);

    // With a valid session, every write still needs the request header (uploads and pairing included).
    const owner = await login();
    const cookies = { philotes_session: sessionCookie(owner).split("=")[1]! };
    const unguarded: string[] = [];
    for (const { method, path } of routes) {
      if (method === "GET") continue;
      const res = await ctx.app.inject({ method: method as "POST", url: path, cookies });
      if (res.statusCode !== 403 || res.json().error.code !== "CSRF_HEADER_MISSING") unguarded.push(`${method} ${path} -> ${res.statusCode}`);
    }
    expect(unguarded).toEqual([]);
  });

  it("guards the route that matched, however the path was written", async () => {
    // The router decodes "%61" to "a": the gates must not be fooled by the text of the URL.
    await ctx.signUpOwner();
    for (const url of ["/%61pi/v1/people", "/api/v1/%70eople", "/%61pi/v1/transfer/export/json"]) {
      const read = await ctx.app.inject({ url });
      expect(read.statusCode, url).toBe(401);
      expect(read.headers["cache-control"], url).toBe("no-store");
    }
    const write = await ctx.app.inject({ method: "POST", url: "/%61pi/v1/people", payload: { firstName: "Ana" } });
    expect(write.statusCode).toBe(403);
    expect(write.json().error.code).toBe("CSRF_HEADER_MISSING");
    const withHeader = await ctx.app.inject({ method: "POST", url: "/%61pi/v1/people", headers: API_HEADERS, payload: { firstName: "Ana" } });
    expect(withHeader.statusCode).toBe(401);
  });

  it("answers unknown API routes with the NOT_FOUND envelope", async () => {
    const owner = await ctx.signUpOwner();
    const res = await owner.inject({ url: "/api/v1/nothing-here" });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe("NOT_FOUND");
  });
});

describe("login and logout", () => {
  it("signs in with the right password, case-insensitive e-mail", async () => {
    await ctx.signUpOwner();
    const res = await login(OWNER.password, OWNER.email.toUpperCase());
    expect(res.statusCode).toBe(200);
    const me = await authedInject(ctx.app, sessionCookie(res))({ url: "/api/v1/auth/me" });
    expect(me.statusCode).toBe(200);
  });

  it("answers 401 INVALID_CREDENTIALS for a wrong password or unknown e-mail", async () => {
    await ctx.signUpOwner();
    expect((await login("wrong password")).json().error.code).toBe("INVALID_CREDENTIALS");
    expect((await login(OWNER.password, "nobody@example.test")).statusCode).toBe(401);
  });

  it("limits login to 5 attempts per IP", async () => {
    await ctx.signUpOwner();
    for (let i = 0; i < 5; i++) expect((await login("wrong password")).statusCode).toBe(401);
    const blocked = await login();
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json().error.code).toBe("RATE_LIMITED");
    expect(Number(blocked.headers["retry-after"])).toBeGreaterThan(0);
    const otherIp = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: API_HEADERS,
      remoteAddress: "10.0.0.2",
      payload: { email: OWNER.email, password: OWNER.password },
    });
    expect(otherIp.statusCode).toBe(200);
  });

  it("behind a proxy, a forged X-Forwarded-For does not escape the limit", async () => {
    await ctx.signUpOwner();
    const app = await buildApp({ db: ctx.db, trustProxy: true, ...TEST_APP_OPTIONS, dataDir: ctx.dataDir });
    try {
      const attempt = (forwardedFor: string) =>
        app.inject({
          method: "POST",
          url: "/api/v1/auth/login",
          headers: { ...API_HEADERS, "x-forwarded-for": `${forwardedFor}, 203.0.113.9` },
          payload: { email: OWNER.email, password: "wrong password" },
        });
      for (let i = 0; i < 5; i++) expect((await attempt(`198.51.100.${i}`)).statusCode).toBe(401);
      expect((await attempt("198.51.100.99")).statusCode).toBe(429);
    } finally {
      await app.close();
    }
  });

  it("accepts a password stored with weaker parameters and upgrades the hash", async () => {
    await ctx.signUpOwner();
    const weak = await hashPassword(OWNER.password, { N: 16, r: 8, p: 1 });
    await ctx.db.update(account).set({ passwordHash: weak });
    expect((await login()).statusCode).toBe(200);
    const [row] = await ctx.db.select().from(account).where(eq(account.email, OWNER.email));
    expect(row!.passwordHash).not.toBe(weak);
    expect(row!.passwordHash.startsWith(`scrypt$${currentCost().N}$8$1$`)).toBe(true);
    expect(await verifyPassword(OWNER.password, row!.passwordHash)).toBe(true);
    expect((await login("wrong password")).statusCode).toBe(401);
  });

  it("hashes with N=2^17, r=8, p=1 and rejects a wrong password or a malformed hash", async () => {
    expect(STRONG_COST).toEqual({ N: 131072, r: 8, p: 1 });
    const hash = await hashPassword("a long enough password", STRONG_COST);
    expect(hash.startsWith("scrypt$131072$8$1$")).toBe(true);
    expect(await verifyPassword("a long enough password", hash)).toBe(true);
    expect(await verifyPassword("another password", hash)).toBe(false);
    expect(await verifyPassword("anything", "garbage")).toBe(false);
  });

  it("logs out and the session stops working", async () => {
    const owner = await ctx.signUpOwner();
    expect((await owner.inject({ method: "POST", url: "/api/v1/auth/logout" })).statusCode).toBe(204);
    expect((await owner.inject({ url: "/api/v1/auth/me" })).statusCode).toBe(401);
  });
});

describe("password and sessions", () => {
  it("changes the password and signs out the other sessions", async () => {
    const owner = await ctx.signUpOwner();
    const other = authedInject(ctx.app, sessionCookie(await login()));

    const wrong = await owner.inject({
      method: "POST",
      url: "/api/v1/auth/password",
      payload: { currentPassword: "not it at all", newPassword: "a brand new password" },
    });
    expect(wrong.json().error.code).toBe("WRONG_PASSWORD");

    const ok = await owner.inject({
      method: "POST",
      url: "/api/v1/auth/password",
      payload: { currentPassword: OWNER.password, newPassword: "a brand new password" },
    });
    expect(ok.statusCode).toBe(204);
    expect((await owner.inject({ url: "/api/v1/auth/me" })).statusCode).toBe(200);
    expect((await other({ url: "/api/v1/auth/me" })).statusCode).toBe(401);
    expect((await login()).statusCode).toBe(401);
    expect((await login("a brand new password")).statusCode).toBe(200);
  });

  it("lists sessions and revokes one", async () => {
    const owner = await ctx.signUpOwner();
    const other = authedInject(ctx.app, sessionCookie(await login()));
    const list = await owner.inject({ url: "/api/v1/auth/sessions" });
    expect(list.json().total).toBe(2);
    const otherSession = list.json().items.find((s: { current: boolean }) => !s.current);

    const revoke = await owner.inject({ method: "DELETE", url: `/api/v1/auth/sessions/${otherSession.id}` });
    expect(revoke.statusCode).toBe(204);
    expect((await other({ url: "/api/v1/auth/me" })).statusCode).toBe(401);
    const again = await owner.inject({ method: "DELETE", url: `/api/v1/auth/sessions/${otherSession.id}` });
    expect(again.statusCode).toBe(404);
  });
});

// Last on purpose: it uses up the confirmation budget of this app instance.
describe("password confirmation limit", () => {
  it("stops confirming the password after five wrong ones, even for the right one", async () => {
    const owner = await ctx.signUpOwner();
    const attempt = (currentPassword: string) => owner.inject({ method: "POST", url: "/api/v1/auth/password", payload: { currentPassword, newPassword: "a brand new password" } });
    for (let i = 0; i < 5; i += 1) expect((await attempt(`wrong guess ${i}`)).json().error.code).toBe("WRONG_PASSWORD");
    const sixth = await attempt(OWNER.password);
    expect(sixth.statusCode).toBe(429);
    expect(sixth.json().error.code).toBe("RATE_LIMITED");
    // Nothing changed: the old password still signs in.
    expect((await login()).statusCode).toBe(200);
  });
});
