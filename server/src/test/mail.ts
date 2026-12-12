// Helpers of the tests against the throwaway mail server (`tools/check.sh test-mail`). Importing this file without
// TEST_MAIL_HOST fails the test file: a mail test never passes by skipping.
import { randomBytes } from "node:crypto";
import { ImapFlow } from "imapflow";
import MailComposer from "nodemailer/lib/mail-composer";
import { createTransport } from "nodemailer";
import type { MailDevEndpoints } from "../mail/providers.js";

const host = process.env.TEST_MAIL_HOST;
if (!host) throw new Error("TEST_MAIL_HOST is not set; run the mail tests through tools/check.sh test-mail");
export const MAIL_HOST = host;
export const MAIL_PASSWORD = process.env.TEST_MAIL_PASSWORD || "philotes-dev-only";

/** The throwaway server as the dev provider sees it: plain IMAP and SMTP (it offers STARTTLS with a self-signed certificate). */
export const GREENMAIL: MailDevEndpoints = {
  imap: { host, port: 3143, security: "plain" },
  smtp: { host, port: 3025, security: "plain" },
};

/** A new mailbox of its own for one test, through the server's HTTP API; its first login is retried until it exists. */
export async function createMailbox(prefix: string): Promise<string> {
  const address = `${prefix}-${randomBytes(4).toString("hex")}@example.com`;
  const res = await fetch(`http://${host}:8080/api/user`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: address, login: address, password: MAIL_PASSWORD }),
  });
  if (res.status !== 200) throw new Error(`could not create the mailbox: ${res.status}`);
  const client = await openImap(address);
  await client.logout();
  return address;
}

/** A direct IMAP connection for preparing and checking a mailbox (not the code under test). */
export async function openImap(address: string): Promise<ImapFlow> {
  const deadline = Date.now() + 30_000;
  for (;;) {
    const client = new ImapFlow({ host, port: 3143, secure: false, doSTARTTLS: false, auth: { user: address, pass: MAIL_PASSWORD }, logger: false });
    client.on("error", () => undefined);
    try {
      await client.connect();
      return client;
    } catch (error) {
      if (Date.now() > deadline) throw error;
      await new Promise((r) => setTimeout(r, 500));
    }
  }
}

export async function withImap<T>(address: string, work: (client: ImapFlow) => Promise<T>): Promise<T> {
  const client = await openImap(address);
  try {
    return await work(client);
  } finally {
    await client.logout().catch(() => client.close());
  }
}

type Message = NonNullable<ConstructorParameters<typeof MailComposer>[0]>;

export const rawMessage = (message: Message) => new MailComposer({ date: new Date(), ...message }).compile().build();

/** Puts a message straight into a folder of the mailbox. */
export async function appendMessage(address: string, folder: string, message: Message, flags: string[] = []): Promise<void> {
  const raw = await rawMessage(message);
  await withImap(address, async (client) => {
    if (folder.toUpperCase() !== "INBOX") await client.mailboxCreate(folder).catch(() => undefined);
    await client.append(folder, raw, flags);
  });
}

/** Delivers a message through the server's SMTP, as a stranger would. */
export async function deliver(message: Message): Promise<void> {
  const transport = createTransport({ host, port: 3025, secure: false, ignoreTLS: true, logger: false });
  try {
    await transport.sendMail({ envelope: { from: String(message.from), to: String(message.to) }, raw: await rawMessage(message) });
  } finally {
    transport.close();
  }
}

/** Fetches the raw messages of a folder, oldest first. */
export async function rawMessages(address: string, folder = "INBOX"): Promise<string[]> {
  return withImap(address, async (client) => {
    const lock = await client.getMailboxLock(folder);
    try {
      const found: string[] = [];
      if (!(client.mailbox && client.mailbox.exists)) return found;
      for await (const message of client.fetch("1:*", { source: true })) found.push(message.source!.toString("utf8"));
      return found;
    } finally {
      lock.release();
    }
  });
}

export async function waitFor<T>(read: () => Promise<T>, done: (value: T) => boolean, ms = 15_000): Promise<T> {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = await read();
    if (done(value) || Date.now() > deadline) return value;
    await new Promise((r) => setTimeout(r, 300));
  }
}
