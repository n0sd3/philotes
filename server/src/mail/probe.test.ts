// STARTTLS is required, never opportunistic: against a server that does not offer it, neither IMAP nor SMTP sends
// the password. Local servers that speak just enough of each protocol.
import net from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { probeImap, probeSmtp } from "./probe.js";
import { MAIL_LIMITS, defaultConnectors } from "./providers.js";

const servers: net.Server[] = [];
const saved = { ...MAIL_LIMITS };
afterEach(async () => {
  Object.assign(MAIL_LIMITS, saved);
  await Promise.all(servers.splice(0).map((s) => new Promise((r) => s.close(r))));
});

/** A server that greets, answers each line with `reply`, and records every line it receives. */
async function fakeServer(greeting: string, reply: (line: string) => string | null) {
  const lines: string[] = [];
  const server = net.createServer((socket) => {
    socket.on("error", () => undefined);
    socket.write(greeting);
    let buffer = "";
    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      let at: number;
      while ((at = buffer.indexOf("\r\n")) >= 0) {
        const line = buffer.slice(0, at);
        buffer = buffer.slice(at + 2);
        lines.push(line);
        const answer = reply(line);
        // A goodbye closes the connection, as a real server does.
        if (answer && /^(221|\* BYE)/.test(answer)) socket.end(answer);
        else if (answer) socket.write(answer);
      }
    });
  });
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { port: (server.address() as net.AddressInfo).port, lines };
}

describe("STARTTLS is required", () => {
  it("IMAP never logs in when the server does not offer STARTTLS", async () => {
    const imap = await fakeServer("* OK [CAPABILITY IMAP4rev1 AUTH=PLAIN] ready\r\n", (line) => {
      const [tag, command] = line.split(" ");
      if (command?.toUpperCase() === "CAPABILITY") return `* CAPABILITY IMAP4rev1 AUTH=PLAIN\r\n${tag} OK done\r\n`;
      if (command?.toUpperCase() === "LOGOUT") return `* BYE\r\n${tag} OK bye\r\n`;
      return `${tag} OK done\r\n`;
    });
    const result = await probeImap(defaultConnectors, "icloud", { host: "127.0.0.1", port: imap.port, security: "starttls" }, ["ana"], "secret-password");
    expect(result.ok).toBe(false);
    expect(imap.lines.join("\n")).not.toMatch(/LOGIN|AUTHENTICATE|secret-password/i);
  });

  it("SMTP never authenticates when the server does not offer STARTTLS", async () => {
    // Without STARTTLS on offer the probe may only end at its timeout: a short one keeps the test quick.
    MAIL_LIMITS.probePhaseMs = 1500;
    MAIL_LIMITS.probeMs = 3000;
    const smtp = await fakeServer("220 test ready\r\n", (line) => {
      if (/^EHLO/i.test(line)) return "250-test\r\n250 AUTH PLAIN LOGIN\r\n";
      if (/^QUIT/i.test(line)) return "221 bye\r\n";
      return "250 ok\r\n";
    });
    const result = await probeSmtp(defaultConnectors, "icloud", { host: "127.0.0.1", port: smtp.port, security: "starttls" }, "ana@icloud.com", "secret-password");
    expect(result.ok).toBe(false);
    expect(smtp.lines.join("\n")).not.toMatch(/AUTH|c2VjcmV0/i);
  });
});

describe("IMAP user candidates", () => {
  type Behaviour = Record<string, "ok" | "auth" | "tls">;
  const stubConnectors = (behaviour: Behaviour, tried: string[]) => ({
    ...defaultConnectors,
    createImapClient: (options: { auth?: { user: string } }) => {
      const user = options.auth!.user;
      return {
        on: () => undefined,
        close: () => undefined,
        connect: async () => {
          tried.push(user);
          if (behaviour[user] === "auth") throw Object.assign(new Error("no"), { authenticationFailed: true });
          if (behaviour[user] === "tls") throw Object.assign(new Error("cert"), { code: "DEPTH_ZERO_SELF_SIGNED_CERT" });
        },
      };
    },
  });
  const ICLOUD = { host: "imap.mail.me.com", port: 993, security: "tls" as const };

  it("tries the next candidate only after an authentication refusal, and reports the one that worked", async () => {
    const tried: string[] = [];
    const result = await probeImap(stubConnectors({ ana: "auth", "ana@icloud.com": "ok" }, tried) as never, "icloud", ICLOUD, ["ana", "ana@icloud.com"], "pw");
    expect(result).toMatchObject({ ok: true, user: "ana@icloud.com" });
    expect(tried).toEqual(["ana", "ana@icloud.com"]);
  });

  it("stops at any other failure", async () => {
    const tried: string[] = [];
    const result = await probeImap(stubConnectors({ ana: "tls", "ana@icloud.com": "ok" }, tried) as never, "icloud", ICLOUD, ["ana", "ana@icloud.com"], "pw");
    expect(result).toMatchObject({ ok: false, code: "TLS_FAILED", user: null });
    expect(tried).toEqual(["ana"]);
  });
});

describe("IMAP probe deadline", () => {
  it("is one budget for all user candidates, not one per candidate", async () => {
    const saved = MAIL_LIMITS.probeMs;
    MAIL_LIMITS.probeMs = 200;
    try {
      const connectors = {
        ...defaultConnectors,
        createImapClient: (options: { auth?: { user: string } }) => ({
          on: () => undefined,
          close: () => undefined,
          connect: async () => {
            // The first candidate is refused after 120 ms; the second never answers.
            if (options.auth!.user === "ana") {
              await new Promise((resolve) => setTimeout(resolve, 120));
              throw Object.assign(new Error("no"), { authenticationFailed: true });
            }
            await new Promise(() => undefined);
          },
        }),
      };
      const started = Date.now();
      const result = await probeImap(connectors as never, "icloud", { host: "imap.mail.me.com", port: 993, security: "tls" }, ["ana", "ana@icloud.com"], "pw");
      expect(result.ok).toBe(false);
      expect(Date.now() - started).toBeLessThan(280);
    } finally {
      MAIL_LIMITS.probeMs = saved;
    }
  });
});
