import { afterEach, describe, expect, it } from "vitest";
import { MAIL_LIMITS } from "../../mail/providers.js";
import type { MailClient } from "../../mail/sessions.js";
import { copyToSent, flagOrigin, sendFingerprint } from "./send.js";

const saved = MAIL_LIMITS.sentProbeDelayMs;
afterEach(() => {
  MAIL_LIMITS.sentProbeDelayMs = saved;
});

function client(searches: unknown[], folders = [{ path: "INBOX" }, { path: "Sent" }]) {
  const appended: string[] = [];
  let calls = 0;
  const stub = {
    list: async () => folders.map((f) => ({ ...f, name: f.path, delimiter: "/", flags: new Set<string>() })),
    mailboxOpen: async () => ({ uidValidity: 1n, exists: 0 }),
    search: async () => searches[Math.min(calls++, searches.length - 1)],
    append: async (path: string) => {
      appended.push(path);
      return { destination: path };
    },
  };
  return { client: stub as unknown as MailClient, appended, calls: () => calls };
}

describe("sent copy", () => {
  it("a copy the server already kept is not appended again", async () => {
    MAIL_LIMITS.sentProbeDelayMs = 1;
    const stub = client([[], [7]]);
    expect(await copyToSent(stub.client, "<id@example.com>", Buffer.from("raw"))).toBe("provider");
    expect(stub.appended).toEqual([]);
  });

  it("appends exactly once when every probe found nothing", async () => {
    MAIL_LIMITS.sentProbeDelayMs = 1;
    const stub = client([[]]);
    expect(await copyToSent(stub.client, "<id@example.com>", Buffer.from("raw"))).toBe("appended");
    expect(stub.calls()).toBe(MAIL_LIMITS.sentProbeTries);
    expect(stub.appended).toEqual(["Sent"]);
  });

  it("an unknown answer never appends", async () => {
    const stub = client([false]);
    expect(await copyToSent(stub.client, "<id@example.com>", Buffer.from("raw"))).toBe("failed");
    expect(stub.appended).toEqual([]);
  });

  it("no Sent folder skips the copy", async () => {
    const stub = client([[]], [{ path: "INBOX" }]);
    expect(await copyToSent(stub.client, "<id@example.com>", Buffer.from("raw"))).toBe("skipped");
  });
});

describe("send fingerprint", () => {
  const input = { clientId: "c", mode: "new" as const, to: [{ name: "", address: "ana@example.com" }], cc: [], bcc: [], subject: "s", text: "t" };
  const file = { filename: "a.txt", contentType: "text/plain", content: Buffer.from("x") };

  it("is the same for the same content and differs for any change", () => {
    const base = sendFingerprint(input, [file]);
    expect(sendFingerprint({ ...input }, [{ ...file }])).toBe(base);
    expect(sendFingerprint({ ...input, clientId: "other" }, [file])).toBe(base);
    for (const changed of [
      sendFingerprint({ ...input, text: "u" }, [file]),
      sendFingerprint({ ...input, bcc: [{ name: "", address: "bob@example.com" }] }, [file]),
      sendFingerprint(input, [{ ...file, content: Buffer.from("y") }]),
      sendFingerprint(input, []),
    ]) {
      expect(changed).not.toBe(base);
    }
  });
});

describe("flagOrigin", () => {
  const origin = { path: "INBOX", uidValidity: "7", uid: 1 } as never;
  const flagging = (result: unknown, uidValidity = 7n) =>
    ({ mailboxOpen: async () => ({ uidValidity }), messageFlagsAdd: async () => result }) as unknown as MailClient;

  it("a STORE the server refuses is an error the caller logs, not a silent success", async () => {
    await expect(flagOrigin(flagging(false), origin, "\\Answered")).rejects.toMatchObject({ code: "MAIL_COMMAND_FAILED" });
    await expect(flagOrigin(flagging(true), origin, "\\Answered")).resolves.toBeUndefined();
  });

  it("another UIDVALIDITY flags nothing", async () => {
    await expect(flagOrigin(flagging(false, 8n), origin, "\\Answered")).resolves.toBeUndefined();
  });
});
