import net from "node:net";
import { expect, it } from "vitest";

// Placeholder that proves the throwaway mail server is reachable; replaced by the real tests.
it("reaches the throwaway mail server", async () => {
  const host = process.env.TEST_MAIL_HOST;
  expect(host).toBeTruthy();
  const greeting = await new Promise<string>((resolve, reject) => {
    const socket = net.connect(3143, host);
    socket.once("data", (d) => { resolve(String(d)); socket.destroy(); });
    socket.once("error", reject);
  });
  expect(greeting).toContain("OK");
  const created = await fetch(`http://${host}:8080/api/user`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "dora@example.com", login: "dora@example.com", password: "x" }) });
  expect(created.status).toBe(200);
});
