// Sending, the sent copy, threading and the person's e-mail against the throwaway mail server.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MAIL_LIMITS } from "../../mail/providers.js";
import { type Inject, useTestApp } from "../../test/helpers.js";
import { GREENMAIL, MAIL_PASSWORD, appendMessage, createMailbox, rawMessages, waitFor, withImap } from "../../test/mail.js";
import { sendBody } from "../../test/mailStubs.js";

const ctx = useTestApp({ mailDev: GREENMAIL });
const folderId = (path: string) => Buffer.from(path, "utf8").toString("base64url");
const INBOX = folderId("INBOX");

const savedDelay = MAIL_LIMITS.sentProbeDelayMs;
beforeAll(() => {
  MAIL_LIMITS.sentProbeDelayMs = 100;
});
afterAll(() => {
  MAIL_LIMITS.sentProbeDelayMs = savedDelay;
});

async function setup(prefix: string, folders: string[] = ["Sent"]) {
  const address = await createMailbox(prefix);
  await withImap(address, async (client) => {
    for (const folder of folders) await client.mailboxCreate(folder);
  });
  const owner: Inject = (await ctx.signUpOwner()).inject;
  const res = await owner({ method: "POST", url: "/api/v1/mail/accounts", payload: { provider: "dev", address, password: MAIL_PASSWORD } });
  expect(res.statusCode, res.body).toBe(201);
  const id = res.json().id as string;
  const send = (payload: Record<string, unknown>, files: Array<{ name: string; type: string; content: Buffer }> = []) =>
    owner({ method: "POST", url: `/api/v1/mail/accounts/${id}/send`, ...sendBody(payload, files) });
  return { address, owner, id, base: `/api/v1/mail/accounts/${id}`, send };
}

const arrived = (address: string, count = 1, folder = "INBOX") => waitFor(() => rawMessages(address, folder), (found) => found.length >= count);

describe("sending", () => {
  it("sends a new message with an attachment and Bcc; Bcc receives it and no header carries it; one sent copy", async () => {
    const { address, send } = await setup("sender");
    const to = await createMailbox("to");
    const hidden = await createMailbox("hidden");
    const file = Buffer.from("PDF-ish bytes ".repeat(1000));
    const res = await send(
      { clientId: "new-1", mode: "new", to: [{ name: "To Person", address: to }], bcc: [{ address: hidden }], subject: "Hello", text: "Body, ação." },
      [{ name: "notes.pdf", type: "application/pdf", content: file }],
    );
    expect(res.statusCode, res.body).toBe(201);
    expect(res.json()).toMatchObject({ rejected: [], sentCopy: "appended", duplicate: false });

    const [received] = await arrived(to);
    expect(received).toContain(`Message-ID: ${res.json().messageId}`);
    expect(received).toMatch(/^Subject: Hello$/m);
    expect(received).toContain("notes.pdf");
    expect(received).not.toContain(hidden);
    expect(received).not.toMatch(/^bcc:/im);
    expect(await arrived(hidden)).toHaveLength(1);

    const sent = await rawMessages(address, "Sent");
    expect(sent).toHaveLength(1);
    expect(sent[0]).not.toContain(hidden);
  });

  it("sends once per key, and refuses the same key with other content", async () => {
    const { send } = await setup("once");
    const to = await createMailbox("once-to");
    const payload = { clientId: "k-1", mode: "new", to: [{ address: to }], subject: "Once", text: "x" };
    const first = await send(payload);
    expect(first.statusCode).toBe(201);
    const again = await send(payload);
    expect(again.statusCode).toBe(200);
    expect(again.json()).toEqual({ ...first.json(), duplicate: true });
    const other = await send({ ...payload, text: "y" });
    expect(other.json().error.code).toBe("MAIL_SEND_CONFLICT");
    await arrived(to);
    // Give a second delivery time to show up if there were one.
    await new Promise((r) => setTimeout(r, 1000));
    expect(await rawMessages(to)).toHaveLength(1);
  });

  it("a reply threads from the origin and marks it answered; a forward marks it forwarded", async () => {
    const { address, owner, base, send } = await setup("reply");
    const friend = await createMailbox("friend");
    await appendMessage(address, "INBOX", {
      from: friend,
      to: address,
      subject: "Plans",
      text: "Dinner?",
      messageId: "<origin-1@example.com>",
      references: ["<root-1@example.com>"],
      inReplyTo: "<root-1@example.com>",
    });
    const list = (await owner({ method: "GET", url: `${base}/folders/${INBOX}/messages` })).json();
    const source = { folderId: INBOX, uidValidity: list.uidValidity, uid: list.items[0].uid };

    const reply = await send({ clientId: "r-1", mode: "reply", to: [{ address: friend }], text: "Yes", source });
    expect(reply.statusCode, reply.body).toBe(201);
    const [received] = await arrived(friend);
    expect(received).toMatch(/^Subject: Re: Plans$/m);
    expect(received).toMatch(/^In-Reply-To: <origin-1@example\.com>$/m);
    expect(received).toMatch(/^References: <root-1@example\.com> <origin-1@example\.com>$/m);

    const forward = await send({ clientId: "f-1", mode: "forward", to: [{ address: friend }], text: "See below", source });
    expect(forward.statusCode, forward.body).toBe(201);
    const after = (await owner({ method: "GET", url: `${base}/folders/${INBOX}/messages` })).json();
    expect(after.items[0]).toMatchObject({ answered: true, forwarded: true });
    const forwarded = (await arrived(friend, 2))[1]!;
    expect(forwarded).toMatch(/^Subject: Fwd: Plans$/m);
    expect(forwarded).not.toMatch(/^In-Reply-To:/m);

    const stale = await send({ clientId: "r-2", mode: "reply", to: [{ address: friend }], text: "Yes", source: { ...source, uidValidity: String(Number(source.uidValidity) + 1) } });
    expect(stale.json().error.code).toBe("MAIL_UIDVALIDITY_CHANGED");
  });

  it("finds a person's e-mail from and to their address", async () => {
    const { address, owner, send } = await setup("person");
    const pal = await createMailbox("pal");
    await appendMessage(address, "INBOX", { from: pal, to: address, subject: "From pal", text: "x" });
    await appendMessage(address, "INBOX", { from: "someone@example.com", to: address, subject: "Unrelated", text: "x" });
    expect((await send({ clientId: "p-1", mode: "new", to: [{ address: pal }], subject: "To pal", text: "x" })).statusCode).toBe(201);
    const person = await owner({ method: "POST", url: "/api/v1/people", payload: { displayName: "Pal", contactPoints: [{ kind: "email", value: ` ${pal.toUpperCase()} ` }] } });
    expect(person.statusCode, person.body).toBe(201);
    const res = await owner({ method: "GET", url: `/api/v1/people/${person.json().id}/email` });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().failures).toEqual([]);
    expect(res.json().items.map((i: { subject: string; direction: string; folderRole: string }) => [i.subject, i.direction, i.folderRole]).sort()).toEqual([
      ["From pal", "in", "inbox"],
      ["To pal", "out", "sent"],
    ]);

    // The message's people: the sender is linked to the person.
    const list = (await owner({ method: "GET", url: `/api/v1/mail/accounts/${res.json().items[0].accountId}/folders/${INBOX}/messages` })).json();
    const fromPal = list.items.find((i: { subject: string }) => i.subject === "From pal");
    const message = await owner({ method: "GET", url: `/api/v1/mail/accounts/${res.json().items[0].accountId}/folders/${INBOX}/messages/${list.uidValidity}/${fromPal.uid}` });
    expect(message.json().people).toEqual([{ address: pal, personId: person.json().id, displayName: "Pal" }]);
  });
});
