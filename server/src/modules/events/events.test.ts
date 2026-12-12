import { describe, expect, it } from "vitest";
import { publish } from "../../lib/events.js";
import { useTestApp } from "../../test/helpers.js";

const ctx = useTestApp();

describe("GET /events", () => {
  it("needs a session", async () => {
    const res = await ctx.app.inject({ url: "/api/v1/events" });
    expect(res.statusCode).toBe(401);
  });

  it("streams events with ids only to the owner", async () => {
    const { cookie } = await ctx.signUpOwner();
    const address = await ctx.app.listen({ port: 0, host: "127.0.0.1" });
    const abort = new AbortController();
    const res = await fetch(`${address}/api/v1/events`, { headers: { cookie }, signal: abort.signal });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/^text\/event-stream/);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("content-security-policy")).toContain("media-src 'self' blob:");
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let text = decoder.decode((await reader.read()).value);
    expect(text).toContain(": connected");
    publish({ type: "conversation", id: "01900000-0000-7000-8000-000000000000" });
    while (!text.includes("data:")) text += decoder.decode((await reader.read()).value);
    expect(text).toContain('data: {"type":"conversation","id":"01900000-0000-7000-8000-000000000000"}');
    abort.abort();
  });
});
