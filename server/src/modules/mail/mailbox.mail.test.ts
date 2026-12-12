// Folders, lists, reading, attachments and actions against the throwaway mail server. Each test has its own mailbox.
import type { AppEvent } from "@philotes/shared";
import type { ImapFlow } from "imapflow";
import { describe, expect, it } from "vitest";
import { subscribe } from "../../lib/events.js";
import { defaultConnectors, type MailConnectors } from "../../mail/providers.js";
import { mailJob } from "../../scheduler/mail.js";
import { type Inject, useTestApp } from "../../test/helpers.js";
import { GREENMAIL, MAIL_PASSWORD, appendMessage, createMailbox, deliver, withImap } from "../../test/mail.js";

// Every IMAP client the app opens, so a test can drop one under the app's feet.
const opened: ImapFlow[] = [];
const connectors: MailConnectors = {
  ...defaultConnectors,
  createImapClient: (options) => {
    const client = defaultConnectors.createImapClient(options);
    opened.push(client);
    return client;
  },
};
const ctx = useTestApp({ mailDev: GREENMAIL, mailConnectors: connectors });

const folderId = (path: string) => Buffer.from(path, "utf8").toString("base64url");
const INBOX = folderId("INBOX");
const PNG = Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010806000000", "hex");

async function setup(prefix: string, folders: string[] = []) {
  const address = await createMailbox(prefix);
  if (folders.length) await withImap(address, async (client) => void (await Promise.all(folders.map((f) => client.mailboxCreate(f)))));
  const owner: Inject = (await ctx.signUpOwner()).inject;
  const res = await owner({ method: "POST", url: "/api/v1/mail/accounts", payload: { provider: "dev", address, password: MAIL_PASSWORD } });
  expect(res.statusCode, res.body).toBe(201);
  const id = res.json().id as string;
  return { address, owner, id, base: `/api/v1/mail/accounts/${id}` };
}

async function page(owner: Inject, base: string, folder = INBOX, query = "") {
  const res = await owner({ method: "GET", url: `${base}/folders/${folder}/messages${query}` });
  expect(res.statusCode, res.body).toBe(200);
  return res.json() as { uidValidity: string; total: number | null; nextBefore: number | null; items: Array<{ uid: number; subject: string; seen: boolean; flagged: boolean }> };
}

describe("accounts against a real server", () => {
  it("adding tests the login; a wrong password is refused and condemns nothing", async () => {
    const address = await createMailbox("wrong");
    const owner = (await ctx.signUpOwner()).inject;
    const wrong = await owner({ method: "POST", url: "/api/v1/mail/accounts", payload: { provider: "dev", address, password: "not-the-password" } });
    expect(wrong.statusCode).toBe(400);
    expect(wrong.json().error).toMatchObject({ code: "MAIL_LOGIN_FAILED", details: { test: { imap: { ok: false, code: "AUTH_FAILED" }, smtp: { ok: false, code: "AUTH_FAILED" } } } });
    const right = await owner({ method: "POST", url: "/api/v1/mail/accounts", payload: { provider: "dev", address, password: MAIL_PASSWORD } });
    expect(right.statusCode).toBe(201);
    expect(right.json()).toMatchObject({ status: "active", address });
  });
});

describe("folders and lists", () => {
  it("lists folders with their roles by name, inbox first", async () => {
    const { owner, base } = await setup("folders", ["Sent Messages", "Deleted Messages", "Spam", "Drafts", "Archive", "Projects"]);
    const res = await owner({ method: "GET", url: `${base}/folders` });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().items.map((f: { path: string; role: string }) => [f.path, f.role])).toEqual([
      ["INBOX", "inbox"],
      ["Drafts", "drafts"],
      ["Sent Messages", "sent"],
      ["Spam", "junk"],
      ["Deleted Messages", "trash"],
      ["Archive", "archive"],
      ["Projects", "other"],
    ]);
    expect(res.json().items[0]).toMatchObject({ id: INBOX, messages: 0, unseen: 0 });
  });

  it("pages from the newest", async () => {
    const { address, owner, base } = await setup("paging");
    for (let i = 1; i <= 30; i++) await appendMessage(address, "INBOX", { from: "bob@example.com", to: address, subject: `m${i}`, text: "x" });
    const first = await page(owner, base, INBOX, "?limit=25");
    expect(first.total).toBe(30);
    expect(first.items).toHaveLength(25);
    expect(first.items[0]!.subject).toBe("m30");
    expect(first.items.at(-1)!.subject).toBe("m6");
    expect(first.nextBefore).toBe(6);
    const second = await page(owner, base, INBOX, `?limit=25&before=${first.nextBefore}`);
    expect(second.items.map((i) => i.subject)).toEqual(["m5", "m4", "m3", "m2", "m1"]);
    expect(second.nextBefore).toBeNull();
  });

  it("searches the folder", async () => {
    const { address, owner, base } = await setup("search");
    for (const subject of ["apple pie", "banana bread", "apple tart"]) await appendMessage(address, "INBOX", { from: "bob@example.com", to: address, subject, text: subject });
    const found = await page(owner, base, INBOX, "?q=apple");
    expect(found.items.map((i) => i.subject)).toEqual(["apple tart", "apple pie"]);
    expect(found.total).toBe(2);
    expect(found.nextBefore).toBeNull();
    expect((await page(owner, base, INBOX, "?q=nothing-matches")).items).toEqual([]);
  });

  it("a folder that is not there is an error, never an empty list", async () => {
    const { owner, base } = await setup("missing");
    const res = await owner({ method: "GET", url: `${base}/folders/${folderId("Nowhere")}/messages` });
    expect(res.statusCode).toBe(404);
    expect(res.json().error).toMatchObject({ code: "MAIL_NOT_FOUND", details: { what: "folder" } });
    const search = await owner({ method: "GET", url: `${base}/folders/${folderId("Nowhere")}/messages?q=x` });
    expect(search.statusCode).toBe(404);
  });

  it("a dropped connection is reopened on the next request", async () => {
    const { owner, base } = await setup("dropped");
    expect((await owner({ method: "GET", url: `${base}/folders` })).statusCode).toBe(200);
    const before = ctx.app.mail.sessions.opened;
    opened.at(-1)!.close();
    const again = await owner({ method: "GET", url: `${base}/folders` });
    expect(again.statusCode, again.body).toBe(200);
    expect(ctx.app.mail.sessions.opened).toBe(before + 1);
  });
});

describe("reading", () => {
  it("reads plain text, HTML (sanitised) and the inline image; the attachment streams byte for byte", async () => {
    const { address, owner, base } = await setup("read");
    const pdf = Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(200_000, 7)]);
    await appendMessage(address, "INBOX", { from: "Ana <ana@example.com>", to: address, subject: "Plain", text: "Just text, ação." });
    await appendMessage(address, "INBOX", {
      from: "bob@example.com",
      to: address,
      subject: "Rich",
      html: `<p onclick="x()">Hello <b>there</b></p><script>alert(1)</script><img src="https://tracker.example/p.gif"><img src="cid:logo@example">`,
      attachments: [
        { filename: "logo.png", content: PNG, contentType: "image/png", cid: "logo@example" },
        { filename: "report.pdf", content: pdf, contentType: "application/pdf" },
        { filename: "page.html", content: "<script>x</script>", contentType: "text/html" },
      ],
    });
    const list = await page(owner, base);
    const [rich, plain] = list.items;

    const plainMessage = await owner({ method: "GET", url: `${base}/folders/${INBOX}/messages/${list.uidValidity}/${plain!.uid}` });
    expect(plainMessage.statusCode, plainMessage.body).toBe(200);
    expect(plainMessage.json()).toMatchObject({ subject: "Plain", html: "", attachments: [], from: { name: "Ana", address: "ana@example.com" } });
    expect(plainMessage.json().text.trimEnd()).toBe("Just text, ação.");

    const message = await owner({ method: "GET", url: `${base}/folders/${INBOX}/messages/${list.uidValidity}/${rich!.uid}` });
    expect(message.statusCode, message.body).toBe(200);
    const body = message.json();
    expect(body.html).not.toMatch(/script|onclick|\ssrc="https?:/);
    expect(body.html).toContain(`data-remote-src="https://tracker.example/p.gif"`);
    expect(body.html).toContain("data:image/png;base64,");
    expect(body.remoteImageCount).toBe(1);
    expect(body.text).toContain("Hello there");
    expect(body.attachments.map((a: { filename: string; inline: boolean; embedded: boolean }) => [a.filename, a.inline, a.embedded])).toEqual([
      ["logo.png", true, true],
      ["report.pdf", false, false],
      ["page.html", false, false],
    ]);
    // Reading does not mark the message read.
    expect((await page(owner, base)).items[0]!.seen).toBe(false);

    const report = body.attachments[1];
    const file = await owner({ method: "GET", url: `${base}/folders/${INBOX}/messages/${list.uidValidity}/${rich!.uid}/attachments/${report.part}` });
    expect(file.statusCode).toBe(200);
    expect(file.headers["content-type"]).toBe("application/pdf");
    expect(file.headers["content-disposition"]).toMatch(/^attachment; filename="report\.pdf"/);
    expect(file.headers["x-content-type-options"]).toBe("nosniff");
    expect(file.rawPayload.equals(pdf)).toBe(true);

    const html = await owner({ method: "GET", url: `${base}/folders/${INBOX}/messages/${list.uidValidity}/${rich!.uid}/attachments/${body.attachments[2].part}` });
    expect(html.headers["content-type"]).toBe("application/octet-stream");

    const notAPart = await owner({ method: "GET", url: `${base}/folders/${INBOX}/messages/${list.uidValidity}/${rich!.uid}/attachments/1` });
    expect(notAPart.json().error).toMatchObject({ code: "MAIL_NOT_FOUND", details: { what: "attachment" } });
    const stale = await owner({ method: "GET", url: `${base}/folders/${INBOX}/messages/${Number(list.uidValidity) + 1}/${rich!.uid}` });
    expect(stale.json().error.code).toBe("MAIL_UIDVALIDITY_CHANGED");
    const gone = await owner({ method: "GET", url: `${base}/folders/${INBOX}/messages/${list.uidValidity}/99999` });
    expect(gone.json().error).toMatchObject({ code: "MAIL_NOT_FOUND", details: { what: "message" } });
  });

  it("reads a message over 512 KiB partially: text, HTML and inline image without the heavy attachment", async () => {
    const { address, owner, base } = await setup("big");
    await appendMessage(address, "INBOX", {
      from: "bob@example.com",
      to: address,
      subject: "Heavy",
      text: "The plain part.",
      html: `<p>The <i>HTML</i> part.</p><img src="cid:pic@example">`,
      attachments: [
        { filename: "pic.png", content: PNG, contentType: "image/png", cid: "pic@example" },
        { filename: "video.bin", content: Buffer.alloc(1024 * 1024, 3), contentType: "application/octet-stream" },
      ],
    });
    const list = await page(owner, base);
    const res = await owner({ method: "GET", url: `${base}/folders/${INBOX}/messages/${list.uidValidity}/${list.items[0]!.uid}` });
    expect(res.statusCode, res.body).toBe(200);
    const body = res.json();
    expect(body.size).toBeGreaterThan(512 * 1024);
    expect(body.text.trim()).toBe("The plain part.");
    expect(body.html).toContain("<p>The <i>HTML</i> part.</p>");
    expect(body.html).toContain("data:image/png;base64,");
    expect(body.truncated).toBe(false);
    expect(body.attachments.map((a: { filename: string; embedded: boolean }) => [a.filename, a.embedded])).toEqual([
      ["pic.png", true],
      ["video.bin", false],
    ]);
  });
});

describe("actions", () => {
  it("sets and clears flags", async () => {
    const { address, owner, base } = await setup("flags");
    await appendMessage(address, "INBOX", { from: "bob@example.com", to: address, subject: "f", text: "x" });
    const { uidValidity, items } = await page(owner, base);
    const set = await owner({ method: "POST", url: `${base}/folders/${INBOX}/flags`, payload: { uidValidity, uids: [items[0]!.uid], add: ["seen", "flagged"] } });
    expect(set.json()).toEqual({ updated: 1, counts: [{ folderId: INBOX, messages: 1, unseen: 0 }] });
    expect((await page(owner, base)).items[0]).toMatchObject({ seen: true, flagged: true });
    await owner({ method: "POST", url: `${base}/folders/${INBOX}/flags`, payload: { uidValidity, uids: [items[0]!.uid], remove: ["flagged"] } });
    expect((await page(owner, base)).items[0]).toMatchObject({ seen: true, flagged: false });
    const stale = await owner({ method: "POST", url: `${base}/folders/${INBOX}/flags`, payload: { uidValidity: String(BigInt(uidValidity) + 1n), uids: [items[0]!.uid], add: ["seen"] } });
    expect(stale.json().error.code).toBe("MAIL_UIDVALIDITY_CHANGED");
  });

  it("archives, deletes to the trash and deletes for good", async () => {
    const { address, owner, base } = await setup("move", ["Archive", "Trash"]);
    for (const subject of ["keep", "archive me", "delete me"]) await appendMessage(address, "INBOX", { from: "bob@example.com", to: address, subject, text: "x" });
    const { uidValidity, items } = await page(owner, base);
    const uidOf = (subject: string) => items.find((i) => i.subject === subject)!.uid;

    const archived = await owner({ method: "POST", url: `${base}/folders/${INBOX}/move`, payload: { uidValidity, uids: [uidOf("archive me")], to: { role: "archive" } } });
    expect(archived.statusCode, archived.body).toBe(200);
    expect(archived.json()).toMatchObject({ moved: 1, destination: { folderId: folderId("Archive"), role: "archive" } });
    expect((await page(owner, base, folderId("Archive"))).items.map((i) => i.subject)).toEqual(["archive me"]);

    const deleted = await owner({ method: "POST", url: `${base}/folders/${INBOX}/delete`, payload: { uidValidity, uids: [uidOf("delete me")] } });
    expect(deleted.json()).toMatchObject({ deleted: 1, permanent: false });
    expect((await page(owner, base)).items.map((i) => i.subject)).toEqual(["keep"]);
    const trash = await page(owner, base, folderId("Trash"));
    expect(trash.items.map((i) => i.subject)).toEqual(["delete me"]);

    const forGood = await owner({ method: "POST", url: `${base}/folders/${folderId("Trash")}/delete`, payload: { uidValidity: trash.uidValidity, uids: [trash.items[0]!.uid] } });
    expect(forGood.json()).toMatchObject({ deleted: 1, permanent: true });
    expect((await page(owner, base, folderId("Trash"))).items).toEqual([]);

    const same = await owner({ method: "POST", url: `${base}/folders/${INBOX}/move`, payload: { uidValidity, uids: [uidOf("keep")], to: { folderId: INBOX } } });
    expect(same.json().error.code).toBe("VALIDATION_ERROR");
  });

  it("an action whose folder role is missing is refused and nothing moves", async () => {
    const { address, owner, base } = await setup("norole");
    await appendMessage(address, "INBOX", { from: "bob@example.com", to: address, subject: "stay", text: "x" });
    const { uidValidity, items } = await page(owner, base);
    const res = await owner({ method: "POST", url: `${base}/folders/${INBOX}/delete`, payload: { uidValidity, uids: [items[0]!.uid] } });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toMatchObject({ code: "MAIL_FOLDER_ROLE_MISSING", details: { role: "trash" } });
    expect((await page(owner, base)).items).toHaveLength(1);
  });
});

describe("the new-mail job", () => {
  it("publishes once when a message arrives, and not again while nothing changes", async () => {
    const { address, id } = await setup("job");
    const events: AppEvent[] = [];
    const stop = subscribe((event) => events.push(event));
    try {
      const run = () => mailJob.run({ db: ctx.db, log: ctx.app.log, now: new Date(), mail: ctx.app.mail });
      await run();
      events.length = 0;
      await deliver({ from: "bob@example.com", to: address, subject: "new", text: "x" });
      await run();
      expect(events.filter((e) => e.type === "mail" && e.accountId === id)).toHaveLength(1);
      events.length = 0;
      await run();
      expect(events).toEqual([]);
      expect(ctx.app.mail.unread.get(id)).toBe(1);
    } finally {
      stop();
    }
  });
});
