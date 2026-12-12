// The WhatsApp ChannelDriver: one WaSession per connection, kept after a stop so a pairing code can restart it.
import { ChannelRejectedError, type ChannelDriver } from "@philotes/server/channels";
import { Readable } from "node:stream";
import wa from "./wa.js";
import { systemMediaTools } from "./media.js";
import { type Download, MEDIA_IDLE_MS, type SessionDeps, WaSession } from "./session.js";
import { createVersionSource } from "./version.js";
import type { ReadableStream as WebReadableStream } from "node:stream/web";

/**
 * Media from WhatsApp's servers. The axios timeout covers the wait for the response headers only (cleared once they
 * arrive), so a server that never answers no longer holds the inbound queue; a stalled body is the idle guard's job.
 */
export const downloadFromWhatsApp: Download = (content, type) => wa.downloadContentFromMessage(content, type, { options: { timeout: MEDIA_IDLE_MS } });

export function createWhatsAppDriver(deps?: Partial<SessionDeps>): ChannelDriver & { session(connectionId: string): WaSession | undefined } {
  const sessions = new Map<string, WaSession>();
  const version = createVersionSource();
  const of = (connectionId: string): WaSession => {
    const session = sessions.get(connectionId);
    if (!session) throw new ChannelRejectedError("This connection is not running", "not_started");
    return session;
  };

  return {
    channel: "whatsapp",
    capabilities: { media: true, reactions: true, edit: true, delete: true, typing: true, readReceipts: true, pairing: ["qr", "code"] },
    session: (connectionId) => sessions.get(connectionId),

    async start(connection, host) {
      // Every host of a connection reaches the same rows, so a stopped session is reused with its first host.
      let session = sessions.get(connection.id);
      if (!session) {
        session = new WaSession(connection, host, {
          makeSocket: wa.makeWASocket,
          version,
          download: downloadFromWhatsApp,
          tools: systemMediaTools(host.logger),
          fetchPicture: async (url) => {
            const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
            if (!response.ok || !response.body) throw new Error(`picture download failed: ${response.status}`);
            return Readable.fromWeb(response.body as WebReadableStream);
          },
          ...deps,
        });
        sessions.set(connection.id, session);
      }
      await session.start();
    },
    async stop(connectionId, { logout }) {
      await sessions.get(connectionId)?.stop(logout);
    },
    requestPairingCode: (connectionId, phone) => of(connectionId).requestPairingCode(phone),
    resolveAddress: (connectionId, address) => of(connectionId).resolveAddress(address),
    sendText: (target, text, { quotedId }) => of(target.connectionId).sendText(target, text, quotedId),
    sendMedia: (target, media, { caption, quotedId }) => of(target.connectionId).sendMedia(target, media, caption, quotedId),
    sendReaction: (target, messageId, emoji) => of(target.connectionId).sendReaction(target, messageId, emoji),
    editMessage: (target, messageId, text) => of(target.connectionId).editMessage(target, messageId, text),
    deleteMessage: (target, messageId) => of(target.connectionId).deleteMessage(target, messageId),
    sendTyping: (target, state) => of(target.connectionId).sendTyping(target, state),
    markRead: (target, messageIds) => of(target.connectionId).markRead(target, messageIds),
    setBlocked: (target, blocked) => of(target.connectionId).setBlocked(target, blocked),
  };
}
