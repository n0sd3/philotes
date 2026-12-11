import { describe, expect, it } from "vitest";
import { useTestApp } from "../../test/helpers.js";

const ctx = useTestApp();

describe("settings", () => {
  it("requires a session", async () => {
    await ctx.signUpOwner();
    expect((await ctx.app.inject({ url: "/api/v1/settings" })).statusCode).toBe(401);
  });

  it("reads and updates profile and preferences", async () => {
    const owner = await ctx.signUpOwner();
    const res = await owner.inject({
      method: "PATCH",
      url: "/api/v1/settings",
      payload: { displayName: "New Name", email: " New@Example.TEST ", locale: "en", timezone: "America/Sao_Paulo", theme: "dark" },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      displayName: "New Name",
      email: "new@example.test",
      locale: "en",
      timezone: "America/Sao_Paulo",
      theme: "dark",
    });
    expect((await owner.inject({ url: "/api/v1/settings" })).json().theme).toBe("dark");
  });

  it("rejects unknown time zones, locales and themes", async () => {
    const owner = await ctx.signUpOwner();
    for (const payload of [{ timezone: "Mars/Olympus" }, { locale: "xx" }, { theme: "neon" }]) {
      const res = await owner.inject({ method: "PATCH", url: "/api/v1/settings", payload });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe("VALIDATION_ERROR");
    }
  });
});
