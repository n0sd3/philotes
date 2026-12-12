// Stub IMAP clients and SMTP transports for the mail unit tests: no network, a login that checks the password.
import { EventEmitter } from "node:events";
import type { ImapFlow, ImapFlowOptions } from "imapflow";
import type { Readable } from "node:stream";
import type { MailConnectors, SmtpTransport } from "../mail/providers.js";

export const STUB_PASSWORD = "app-password-1234";

export const MAIL_DEV = {
  imap: { host: "mail.test", port: 3143, security: "plain" as const },
  smtp: { host: "mail.test", port: 3025, security: "plain" as const },
};

class StubImap extends EventEmitter {
  usable = false;
  capabilities = new Map<string, boolean>([["MOVE", true], ["UIDPLUS", true]]);
  constructor(
    private readonly options: ImapFlowOptions,
    private readonly state: StubState,
  ) {
    super();
  }
  async connect() {
    this.state.imapLogins.push(String(this.options.auth?.user));
    if (this.options.auth?.pass !== this.state.password) {
      throw Object.assign(new Error("Authentication failed"), { authenticationFailed: true, serverResponseCode: "AUTHENTICATIONFAILED" });
    }
    this.usable = true;
  }
  async logout() {
    this.close();
  }
  close() {
    if (!this.usable) return;
    this.usable = false;
    this.emit("close");
  }
  async list() {
    return ["INBOX", "Trash", "Archive"].map((path) => ({ path, name: path, delimiter: "/", flags: new Set<string>() }));
  }
  async status() {
    this.state.statusCalls += 1;
    if (this.state.statusRefused) return false;
    return { path: "INBOX", messages: this.state.inbox.messages, unseen: this.state.inbox.unseen, uidNext: this.state.inbox.messages + 1, uidValidity: 1n };
  }
  // One message (uid 1) in every folder, under UIDVALIDITY 7.
  async mailboxOpen(path: string) {
    return { path, uidValidity: 7n, exists: 1 };
  }
  async fetchOne(uid: string) {
    if (uid !== "1") return false;
    return {
      seq: 1,
      uid: 1,
      size: this.state.messageSize,
      flags: new Set<string>(),
      envelope: { subject: "Stub", messageId: "<stub@example.com>" },
      bodyStructure: {
        type: "multipart/mixed",
        childNodes: [
          { part: "1", type: "text/plain", size: 10 },
          { part: "2", type: "application/pdf", disposition: "attachment", dispositionParameters: { filename: "a.pdf" }, size: 10 },
        ],
      },
      headers: Buffer.from(""),
    };
  }
  async download() {
    this.state.changes.push("download");
    return this.state.downloadStream ? { content: this.state.downloadStream() } : {};
  }
  async search() {
    return this.state.searchResult;
  }
  private change(name: string) {
    this.state.changes.push(name);
    return true;
  }
  async messageFlagsAdd() {
    return this.change("flags");
  }
  async messageFlagsRemove() {
    return this.change("flags");
  }
  async messageMove() {
    return this.change("move");
  }
  async messageDelete() {
    return this.change("delete");
  }
}

type StubState = {
  password: string;
  /** Commands that changed or downloaded something. */
  changes: string[];
  messageSize: number;
  searchResult: number[] | false;
  statusRefused: boolean;
  /** STATUS commands the stub received. */
  statusCalls: number;
  /** Content of `download()` (default: none). */
  downloadStream: (() => Readable) | null;
  imapLogins: string[];
  sent: Array<{ envelope: { from: string; to: string[] }; raw: Buffer }>;
  inbox: { messages: number; unseen: number };
  /** Replaces the SMTP delivery: receives the raw stream. */
  deliver: ((raw: Readable) => Promise<{ accepted: unknown[]; rejected: unknown[] }>) | null;
};

const readAll = async (raw: Readable) => {
  const chunks: Buffer[] = [];
  for await (const chunk of raw) chunks.push(Buffer.from(chunk as Buffer));
  return Buffer.concat(chunks);
};

export const stubState = (): StubState => ({
  password: STUB_PASSWORD,
  changes: [],
  messageSize: 1000,
  searchResult: [],
  statusRefused: false,
  statusCalls: 0,
  downloadStream: null,
  imapLogins: [],
  sent: [],
  inbox: { messages: 0, unseen: 0 },
  deliver: null,
});

export function stubMail() {
  const state: StubState = stubState();
  const connectors: MailConnectors = {
    createImapClient: (options) => new StubImap(options, state) as unknown as ImapFlow,
    createTransport: (options): SmtpTransport => ({
      async verify() {
        if (options.auth.pass !== state.password) throw Object.assign(new Error("535 refused"), { code: "EAUTH", responseCode: 535 });
        return true;
      },
      async sendMail(mail) {
        if (state.deliver) return state.deliver(mail.raw);
        state.sent.push({ envelope: mail.envelope, raw: await readAll(mail.raw) });
        return { accepted: mail.envelope.to, rejected: [] };
      },
      close() {},
    }),
  };
  return { state, connectors, readAll };
}

type Part = { field: string; value: string } | { file: string; name: string; type: string; content: Buffer };

/** A multipart body with the parts in the given order (the send route cares about the order). */
export function multipartParts(parts: Part[]) {
  const boundary = `----philotes${Math.random().toString(16).slice(2)}`;
  const chunks: Buffer[] = [];
  for (const part of parts) {
    if ("field" in part) chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${part.field}"\r\n\r\n${part.value}\r\n`));
    else
      chunks.push(
        Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${part.file}"; filename="${part.name}"\r\nContent-Type: ${part.type}\r\n\r\n`),
        part.content,
        Buffer.from("\r\n"),
      );
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return { payload: Buffer.concat(chunks), headers: { "content-type": `multipart/form-data; boundary=${boundary}` } };
}

/** The send route's body: the payload, then the files. */
export const sendBody = (payload: unknown, files: Array<{ name: string; type: string; content: Buffer }> = []) =>
  multipartParts([{ field: "payload", value: JSON.stringify(payload) }, ...files.map((f) => ({ file: "attachments", ...f }))]);
