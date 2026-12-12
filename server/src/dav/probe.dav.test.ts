import { expect, it } from "vitest";

// Placeholder that proves the throwaway DAV server is reachable; replaced by the real tests.
it("reaches the throwaway DAV server", async () => {
  const url = process.env.TEST_DAV_URL;
  expect(url).toBeTruthy();
  const auth = "Basic " + Buffer.from(`ana@example.com:${process.env.TEST_DAV_PASSWORD}`).toString("base64");
  const made = await fetch(`${url}/ana@example.com/probe/`, { method: "MKCALENDAR", headers: { authorization: auth } });
  expect(made.status).toBe(201);
  expect((await fetch(`${url}/`, { method: "PROPFIND" })).status).toBe(401);
});
