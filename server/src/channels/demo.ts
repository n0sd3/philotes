// The built-in "demo" channel: connects at once and answers every text with the same text, sent as an inbound
// message from one fixed identity. It exists for tests and for trying the screens; app.ts offers it only outside
// production unless ENABLE_DEMO_CHANNEL=true.
import { randomUUID } from "node:crypto";
import { type ChannelDriver, type ChannelHost, ChannelRejectedError } from "./types.js";

/** The fixed identity every echo comes from. */
export const DEMO_ECHO = { externalId: "echo", displayName: "Echo" } as const;

const hosts = new Map<string, ChannelHost>();

function echo(host: ChannelHost, text: string): void {
  // After the send returns, as a real channel answers later; a closed host only loses the echo. It arrives after
  // our message, so it sorts below it and counts as unread.
  setTimeout(() => {
    host
      .receiveMessage({ id: `demo-${randomUUID()}`, chat: DEMO_ECHO, fromMe: false, body: text, sentAt: new Date() })
      .catch((error: Error) => host.logger.debug({ err: { message: error.message } }, "demo echo dropped"));
  }, 5);
}

export const demoDriver: ChannelDriver = {
  channel: "demo",
  capabilities: { media: true, reactions: true, edit: true, delete: true, typing: false, readReceipts: false, pairing: [] },
  async start(connection, host) {
    hosts.set(connection.id, host);
    await host.setStatus("connected", null, { selfExternalId: "demo-self" });
  },
  async stop(connectionId) {
    hosts.delete(connectionId);
  },
  async sendText(target, text) {
    const host = hosts.get(target.connectionId);
    if (!host) throw new ChannelRejectedError("Demo connection is not running");
    echo(host, text);
    return { id: `demo-${randomUUID()}`, ack: 2 };
  },
  async sendMedia(target) {
    if (!hosts.has(target.connectionId)) throw new ChannelRejectedError("Demo connection is not running");
    return { id: `demo-${randomUUID()}`, ack: 2 };
  },
  async sendReaction() {},
  async editMessage() {},
  async deleteMessage() {},
};
