// What a room is to Philotes: a one-to-one chat (exactly one ghost of the network: its key is the ghost's id) or a
// group (more ghosts: its key is the room id). Also the choice between portals of one chat and their creation.
import { phoneDigits } from "../../lib/phone.js";
import { ChannelRejectedError, type ResolvedAddress } from "../types.js";
import { isInfraFailure, MatrixHttpError, provision } from "./http.js";
import { type EventContext, type MatrixEvent } from "./inbound.js";
import { ghostId, ghostSuffix, isBridgeBot, MATRIX_LIMITS } from "./networks.js";
import type { MatrixConnection } from "./sync.js";

export type Participant = { mxid: string; name: string };

export type RoomDescriptor = {
  roomId: string;
  isGroup: boolean;
  /** m.room.name (groups only). */
  name: string | null;
  avatarMxc: string | null;
  participants: Participant[];
};

/** Who is a participant: a ghost of this network that is not us, not our own account's ghost and not a bridge bot. */
export const isParticipant = (mxid: string, ctx: EventContext) =>
  mxid.startsWith(ctx.network.ghostPrefix) && mxid !== ctx.userId && mxid !== ctx.selfGhost && !isBridgeBot(mxid);

/**
 * Applies a batch's state and timeline on top of the cached descriptor: an incremental sync brings only the members
 * that changed, so rebuilding from the batch alone would shrink a group to whoever moved last. A group never turns
 * back into a one-to-one chat (its conversation is keyed by the room). Undefined = no ghost in the room.
 */
export function describeRoom(roomId: string, events: MatrixEvent[], ctx: EventContext, cached?: RoomDescriptor): RoomDescriptor | undefined {
  const members = new Map((cached?.participants ?? []).map((p) => [p.mxid, p.name]));
  let name = cached?.name ?? null;
  let avatarMxc = cached?.avatarMxc ?? null;
  for (const event of events) {
    if (event.type === "m.room.name" && event.state_key === "") name = typeof event.content?.name === "string" && event.content.name ? event.content.name : null;
    if (event.type === "m.room.avatar" && event.state_key === "") avatarMxc = typeof event.content?.url === "string" ? event.content.url : null;
    if (event.type === "m.room.member" && typeof event.state_key === "string" && isParticipant(event.state_key, ctx)) {
      if (event.content?.membership === "join") members.set(event.state_key, (event.content.displayname as string | undefined) || event.state_key);
      else members.delete(event.state_key);
    }
  }
  if (members.size === 0) return undefined;
  const participants = [...members].map(([mxid, memberName]) => ({ mxid, name: memberName }));
  return { roomId, isGroup: participants.length > 1 || !!cached?.isGroup, name, avatarMxc, participants };
}

export const chatKeyOf = (room: RoomDescriptor) => (room.isGroup ? room.roomId : room.participants[0]!.mxid);

/** A group without a title shows who is in it. */
export const groupName = (room: RoomDescriptor) => room.name || room.participants.map((p) => p.name).join(", ");

/** The bridges sometimes name a ghost by its id or localpart. */
export const isPlaceholderName = (name: string | null | undefined, mxid: string) => !name || name === mxid || name === mxid.slice(1).split(":")[0];

/** Newest event of the room not sent by our user: what tells a live portal from the orphan a new login leaves behind. */
export async function latestRemoteTs(conn: MatrixConnection, roomId: string): Promise<number> {
  try {
    const page = await conn.api<{ chunk?: MatrixEvent[] }>({
      path: "/_matrix/client/v3/rooms/{room}/messages",
      params: { room: roomId },
      query: { dir: "b", limit: "30" },
    });
    return (page.chunk ?? []).reduce((max, e) => (e.sender !== conn.userId && typeof e.origin_server_ts === "number" ? Math.max(max, e.origin_server_ts) : max), 0);
  } catch (error) {
    if (isInfraFailure(error)) throw error;
    return 0;
  }
}

/**
 * Maps a chat key to `roomId` unless another room of the same key has newer activity from the network: after a new
 * login the bridge may make a new portal and leave the old one with identical state, and a send into the orphan is
 * accepted and silently dropped.
 */
export async function mapRoom(conn: MatrixConnection, key: string, roomId: string): Promise<void> {
  const current = conn.rooms.get(key);
  if (!current || current === roomId) {
    conn.rooms.set(key, roomId);
    return;
  }
  const tsOf = async (room: string) => {
    if (!conn.remoteTs.has(room)) conn.remoteTs.set(room, await latestRemoteTs(conn, room));
    return conn.remoteTs.get(room)!;
  };
  if ((await tsOf(roomId)) >= (await tsOf(current))) conn.rooms.set(key, roomId);
}

/** Records a portal the bridge (or we) just made: it is the chat's room from now on. */
function adoptPortal(conn: MatrixConnection, ghost: string, roomId: string, name: string | null) {
  conn.rooms.set(ghost, roomId);
  conn.remoteTs.set(roomId, Math.max(conn.remoteTs.get(roomId) ?? 0, Date.now()));
  if (!conn.descriptors.has(roomId)) conn.descriptors.set(roomId, { roomId, isGroup: false, name: null, avatarMxc: null, participants: [{ mxid: ghost, name: name || ghost }] });
}

/** One creation at a time per connection and ghost: a second concurrent call gets the same room. */
function once<T>(conn: MatrixConnection, key: string, create: () => Promise<T>): Promise<T> {
  const running = conn.creating.get(key) as Promise<T> | undefined;
  if (running) return running;
  const promise = create().finally(() => conn.creating.delete(key));
  conn.creating.set(key, promise);
  return promise;
}

type BridgeUser = { id?: string; name?: string; mxid?: string; dm_room_mxid?: string; identifiers?: string[] };

export const phoneOfIdentifiers = (identifiers: string[] | undefined) => identifiers?.find((i) => i.startsWith("tel:"))?.slice(4).trim() || null;
export const handleOfIdentifiers = (identifiers: string[] | undefined) => {
  const found = identifiers?.find((i) => !i.startsWith("tel:"));
  return found ? found.slice(found.indexOf(":") + 1) || null : null;
};

/** Bridge v3: the bridge makes (or finds) the portal with a network user. Null when the network does not know them. */
async function createDm(conn: MatrixConnection, identifier: string): Promise<(ResolvedAddress & { roomId: string }) | null> {
  return once(conn, `dm:${identifier}`, async () => {
    let user: BridgeUser;
    try {
      user = await provision<BridgeUser>(conn.provisioning(), { method: "POST", path: "/create_dm/{id}", params: { id: identifier }, body: {} });
    } catch (error) {
      if (error instanceof MatrixHttpError && error.status !== null && error.status >= 400 && error.status < 500 && error.status !== 429) return null;
      throw error;
    }
    if (!user.mxid || !user.dm_room_mxid || !user.mxid.startsWith(conn.network.ghostPrefix)) return null;
    adoptPortal(conn, user.mxid, user.dm_room_mxid, user.name ?? null);
    return { externalId: user.mxid, displayName: user.name || null, phone: phoneOfIdentifiers(user.identifiers), roomId: user.dm_room_mxid };
  });
}

/**
 * Discord's bridge has no create_dm: we make a room and invite the ghost, the bridge turns it into the portal. We wait
 * for the ghost to join, since writing before that would be talking to nobody.
 */
async function createDiscordRoom(conn: MatrixConnection, ghost: string): Promise<string> {
  return once(conn, `dm:${ghost}`, async () => {
    const known = conn.rooms.get(ghost);
    if (known) return known;
    const { room_id: roomId } = await conn.api<{ room_id: string }>({
      method: "POST",
      path: "/_matrix/client/v3/createRoom",
      body: { is_direct: true, preset: "trusted_private_chat", invite: [ghost] },
    });
    const deadline = Date.now() + MATRIX_LIMITS.joinTimeoutMs;
    for (;;) {
      const { joined } = await conn.api<{ joined?: Record<string, unknown> }>({ path: "/_matrix/client/v3/rooms/{room}/joined_members", params: { room: roomId } });
      if (joined?.[ghost]) break;
      if (Date.now() >= deadline) throw new Error("The Discord user did not join the new chat in time");
      await conn.sleep(MATRIX_LIMITS.joinPollMs);
    }
    adoptPortal(conn, ghost, roomId, null);
    return roomId;
  });
}

const looksLikePhone = (address: string) => /^\+?[\d\s().-]{6,}$/.test(address);

/** POST /conversations/start: a NetworkUser address, a ghost id of this network, a Discord user id or (Telegram) a phone. */
export async function resolveAddress(conn: MatrixConnection, rawAddress: string): Promise<ResolvedAddress | null> {
  const address = rawAddress.trim();
  const { network, matrix } = conn;
  const suffix = ghostSuffix(network, address);
  if (network.api === "v1") {
    const id = suffix ?? address;
    if (!/^\d{15,21}$/.test(id)) return null;
    const ghost = ghostId(network, id, matrix.serverName);
    await createDiscordRoom(conn, ghost);
    return { externalId: ghost, displayName: null };
  }
  let identifier = suffix ?? address;
  if (!suffix && network.channel === "telegram" && looksLikePhone(address)) identifier = `+${phoneDigits(address)}`;
  if (!identifier || identifier.length > 200) return null;
  const created = await createDm(conn, identifier);
  return created && { externalId: created.externalId, displayName: created.displayName, phone: created.phone };
}

/** The room a send goes to; a one-to-one chat without a known room gets one the same way a new conversation does. */
export async function roomForChat(conn: MatrixConnection, chatId: string): Promise<string> {
  const known = conn.rooms.get(chatId);
  if (known) return known;
  if (chatId.startsWith("!")) return chatId;
  const suffix = ghostSuffix(conn.network, chatId);
  if (!suffix) throw new ChannelRejectedError("not_reachable");
  try {
    if (conn.network.api === "v1") return await createDiscordRoom(conn, chatId);
    const created = await createDm(conn, suffix);
    if (!created) throw new ChannelRejectedError("not_reachable");
    return created.roomId;
  } catch (error) {
    // Nothing was sent yet.
    if (error instanceof ChannelRejectedError) throw error;
    throw new ChannelRejectedError("room_unavailable", (error as MatrixHttpError).errcode ?? undefined);
  }
}

export type Profile = { name: string | null; avatarMxc: string | null; at: number };

/** The ghost's profile (real name and avatar), cached for MATRIX_LIMITS.profileTtlMs; a failure is cached too. */
export async function profileOf(conn: MatrixConnection, mxid: string): Promise<Profile & { fresh: boolean }> {
  const cached = conn.profiles.get(mxid);
  if (cached && Date.now() - cached.at < MATRIX_LIMITS.profileTtlMs) return { ...cached, fresh: false };
  let profile: Profile = { name: null, avatarMxc: null, at: Date.now() };
  try {
    const found = await conn.api<{ displayname?: string; avatar_url?: string }>({ path: "/_matrix/client/v3/profile/{user}", params: { user: mxid } });
    profile = { name: found.displayname || null, avatarMxc: found.avatar_url || null, at: Date.now() };
  } catch (error) {
    if (isInfraFailure(error)) throw error;
  }
  conn.profiles.set(mxid, profile);
  return { ...profile, fresh: true };
}
