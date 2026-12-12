// Instagram, Messenger, Discord and Telegram through a Matrix homeserver and mautrix bridges running as separate
// containers. Philotes is a plain Matrix client (long-polling /sync) plus a client of each bridge's provisioning API.
// One factory makes the four drivers; each driver's methods follow its network's capabilities, because the server
// decides what is possible by which methods exist.
import type { NetworkUser } from "@philotes/shared";
import { MATRIX_CHANNELS, type MatrixConfig } from "../../config.js";
import { ChannelRejectedError, type ChannelDriver } from "../types.js";
import { passwordLogin, provision, request, userIdOf } from "./http.js";
import type { WhoAmI } from "./login.js";
import { ghostId, ghostSuffix, NETWORKS, type Network } from "./networks.js";
import * as outbound from "./outbound.js";
import { handleOfIdentifiers, phoneOfIdentifiers, resolveAddress, roomForChat } from "./rooms.js";
import { MatrixConnection, searchUsers } from "./sync.js";

export { MATRIX_LIMITS } from "./networks.js";

export function createMatrixDrivers({ matrix, secretKey }: { matrix: MatrixConfig | null; secretKey: string }): ChannelDriver[] {
  return MATRIX_CHANNELS.map((channel) => createDriver(NETWORKS[channel], matrix, secretKey));
}

function createDriver(network: Network, matrix: MatrixConfig | null, secretKey: string): ChannelDriver {
  const unavailableReason = !matrix ? "matrix_not_configured" : !matrix.channels.includes(network.channel) ? "bridge_not_configured" : null;
  const connections = new Map<string, MatrixConnection>();
  const starting = new Map<string, Promise<void>>();

  const running = (connectionId: string) => {
    const conn = connections.get(connectionId);
    if (!conn) throw new Error("The connection is not running");
    return conn;
  };
  /** A send that cannot start (not running, no room) certainly did not happen. */
  const forSend = async (connectionId: string, chatId: string) => {
    const conn = connections.get(connectionId);
    if (!conn) throw new ChannelRejectedError("The connection is not running", "not_running");
    return { conn, roomId: await roomForChat(conn, chatId) };
  };

  const driver: ChannelDriver = {
    channel: network.channel,
    capabilities: network.capabilities,
    unavailableReason,

    /** A start while another is under way waits for it and shares its outcome, so a failed start is never reported as running. */
    async start(row, host) {
      if (!matrix) throw new Error("Matrix is not configured");
      const pending = starting.get(row.id);
      if (pending) return pending;
      if (connections.has(row.id)) return;
      const conn = new MatrixConnection(matrix, network, secretKey, row, host);
      connections.set(row.id, conn);
      const started = (async () => {
        try {
          await conn.start();
        } catch (error) {
          if (connections.get(row.id) === conn) connections.delete(row.id);
          await conn.stop();
          throw error;
        }
      })().finally(() => {
        if (starting.get(row.id) === started) starting.delete(row.id);
      });
      starting.set(row.id, started);
      return started;
    },

    /** With logout (delete or log out a connection), best effort: the bridge's logins, then the Matrix session. */
    async stop(connectionId, { logout }) {
      const conn = connections.get(connectionId);
      connections.delete(connectionId);
      starting.delete(connectionId);
      await conn?.stop();
      if (!logout || !matrix) return;
      // The user id is derived, so this works for a connection that is not running.
      const provisioning = { matrix, network, userId: userIdOf(connectionId, matrix.serverName) };
      try {
        if (network.api === "v1") await provision(provisioning, { method: "POST", path: "/logout", body: {} });
        else {
          const { logins } = await provision<WhoAmI>(provisioning, { path: "/whoami" });
          for (const login of logins ?? []) {
            if (login.id) await provision(provisioning, { method: "POST", path: "/logout/{login}", params: { login: login.id }, body: {} });
          }
        }
      } catch (error) {
        conn?.log.warn({ err: { message: (error as Error).message } }, "bridge logout failed");
      }
      // Every session of the account, also when the connection was not running (a fresh login gives the token).
      try {
        const token = conn?.token || (await passwordLogin({ matrix, connectionId, secretKey }));
        await request({ base: matrix.homeserverUrl, method: "POST", path: "/_matrix/client/v3/logout/all", token, body: {} });
      } catch (error) {
        conn?.log.warn({ err: { message: (error as Error).message } }, "matrix logout failed");
      }
    },

    async resolveAddress(connectionId, address) {
      return resolveAddress(running(connectionId), address);
    },

    async sendText(target, text, opts) {
      const { conn, roomId } = await forSend(target.connectionId, target.chatId);
      return { id: await outbound.sendText(conn, roomId, text, opts), ack: 2 };
    },

    async sendMedia(target, media, opts) {
      const { conn, roomId } = await forSend(target.connectionId, target.chatId);
      return { id: await outbound.sendMedia(conn, roomId, media, opts), ack: 2 };
    },

    async sendReaction(target, messageId, emoji) {
      const { conn, roomId } = await forSend(target.connectionId, target.chatId);
      await outbound.sendReaction(conn, roomId, messageId, emoji);
    },

    async deleteMessage(target, messageId) {
      const { conn, roomId } = await forSend(target.connectionId, target.chatId);
      await outbound.redact(conn, roomId, messageId);
    },

    async sendTyping(target, state) {
      const conn = connections.get(target.connectionId);
      const roomId = conn?.rooms.get(target.chatId) ?? (target.isGroup ? target.chatId : undefined);
      if (conn && roomId) await outbound.sendTyping(conn, roomId, state !== "paused");
    },

    async getLogin(connectionId) {
      return running(connectionId).login.get();
    },
    async startLogin(connectionId, flowId) {
      return running(connectionId).login.start(flowId);
    },
    async submitLoginStep(connectionId, stepId, values) {
      return running(connectionId).login.submit(stepId, values);
    },
    async cancelLogin(connectionId) {
      connections.get(connectionId)?.login.cancel();
    },
  };

  if (network.capabilities.edit) {
    driver.editMessage = async (target, messageId, text) => {
      const { conn, roomId } = await forSend(target.connectionId, target.chatId);
      await outbound.editMessage(conn, roomId, messageId, text);
    };
  }
  if (network.capabilities.readReceipts) {
    driver.markRead = async (target, messageIds) => {
      const last = messageIds.at(-1);
      const conn = connections.get(target.connectionId);
      const roomId = conn?.rooms.get(target.chatId) ?? (target.isGroup ? target.chatId : undefined);
      if (conn && roomId && last) await outbound.sendReceipt(conn, roomId, last);
    };
  }
  if (network.searchUsers) {
    driver.searchUsers = async (connectionId, query): Promise<NetworkUser[]> => {
      const conn = running(connectionId);
      const { results } = await searchUsers(conn.provisioning(), query);
      // The address is the ghost id (the bridge's, or built from the user id like the own ghost's): a bare numeric
      // user id (Telegram) would be read as a phone number.
      return (results ?? [])
        .filter((r) => typeof r.id === "string" && r.id)
        .map((r) => ({
          address: r.mxid && ghostSuffix(network, r.mxid) ? r.mxid : ghostId(network, r.id!, conn.matrix.serverName),
          displayName: r.name || r.id!,
          handle: handleOfIdentifiers(r.identifiers),
          phone: phoneOfIdentifiers(r.identifiers),
        }));
    };
  }
  return driver;
}
