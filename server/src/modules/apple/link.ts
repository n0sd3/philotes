// The link to the iCloud bridge, its status, the Apple sign-in through it, and the screens' heartbeat. The Apple
// password crosses this file once, in `signIn`, and goes nowhere but the bridge: not stored, not logged, not in
// an error.
import type {
  AppleBridgeLink,
  AppleBridgeLinkAnswer,
  AppleBridgeLinkInput,
  AppleCodeInput,
  AppleResendInput,
  AppleService,
  AppleSignInInput,
  AppleSignInResult,
  AppleState,
  AppleStatus,
  AppleSyncResult,
} from "@philotes/shared";
import { BRIDGE_LIMITS, BridgeError } from "../../bridge/client.js";
import { contractError } from "../../bridge/errors.js";
import type { BridgeRuntime, StoredLink } from "../../bridge/runtime.js";
import { readChallenge, readServiceSync, readStatus } from "../../bridge/shapes.js";
import { AppError } from "../../lib/errors.js";
import { requireOwnerPassword } from "../auth/service.js";

const toLink = (link: StoredLink): AppleBridgeLink => ({ url: link.url, updatedAt: link.updatedAt.toISOString(), managed: link.managed });

export async function getLink(bridge: BridgeRuntime): Promise<AppleBridgeLinkAnswer> {
  const link = await bridge.readLink();
  return { link: link ? toLink(link) : null };
}

export async function saveLink(bridge: BridgeRuntime, input: AppleBridgeLinkInput): Promise<AppleBridgeLink> {
  // First: a wrong password stores nothing and contacts nothing.
  await requireOwnerPassword(bridge.db, input.currentPassword);
  // Without the managed flag: a link the owner types takes over from the bridge component for good.
  const stored = (await bridge.saveLink(new URL(input.url).origin, input.token))!;
  bridge.log.info("bridge: link saved");
  return toLink(stored);
}

/** Forgets the link only: the bridge keeps its Apple session. */
export async function removeLink(bridge: BridgeRuntime): Promise<void> {
  await bridge.removeLink();
  bridge.log.info("bridge: link removed");
}

const SESSION_STATES: readonly AppleState[] = ["alive", "away", "needs_code", "needs_sign_in"];
const NOTHING_OFFERED = { reminders: false, notes: false, drive: false, photos: false };

/** Always answers: the bridge's failures are states, never errors. */
export async function status(bridge: BridgeRuntime): Promise<AppleStatus> {
  let link = await bridge.readLink();
  // The bridge component's link (or none yet): its process gets one more start when it is not running (v0.9).
  if (bridge.revive && (!link || link.managed)) {
    await bridge.revive();
    link = await bridge.readLink();
  }
  const answer = (state: AppleState): AppleStatus => ({
    state,
    link: link ? toLink(link) : null,
    accountName: null,
    offered: NOTHING_OFFERED,
    advancedProtection: false,
    sync: { reminders: null, notes: null, drive: null, photos: null },
  });
  if (!link) return answer("not_linked");
  let ctx;
  try {
    ctx = bridge.context(link);
  } catch {
    return answer("link_unreadable");
  }
  let raw: unknown;
  try {
    raw = await bridge.send({ method: "GET", path: "/status", timeoutMs: BRIDGE_LIMITS.readMs, maxBytes: BRIDGE_LIMITS.smallMaxBytes }, ctx);
  } catch (error) {
    if (error instanceof BridgeError && !error.transport) {
      if (error.code === "bad_token") return answer("token_refused");
      if (error.code === "not_owner" || error.code === "owner_unknown") return answer("owned_elsewhere");
    }
    return answer("unreachable");
  }
  const read = readStatus(raw);
  if (!read.state) return answer("unreachable");
  const result: AppleStatus = { ...answer(read.state), accountName: read.accountName, offered: read.offered, advancedProtection: read.advancedProtection };
  if (!SESSION_STATES.includes(read.state)) return { ...result, accountName: null, offered: NOTHING_OFFERED };
  try {
    const sync = await bridge.send({ method: "GET", path: "/sync/status", timeoutMs: BRIDGE_LIMITS.readMs, maxBytes: BRIDGE_LIMITS.smallMaxBytes }, ctx);
    result.sync = { reminders: readServiceSync(sync, "reminders"), notes: readServiceSync(sync, "notes"), drive: readServiceSync(sync, "drive"), photos: readServiceSync(sync, "photos") };
  } catch {
    // The state stands; only the sync part is unknown.
  }
  return result;
}

export async function signIn(bridge: BridgeRuntime, input: AppleSignInInput): Promise<AppleSignInResult> {
  const raw = await bridge.ask({ method: "POST", path: "/login", body: { appleId: input.appleId, password: input.password }, timeoutMs: BRIDGE_LIMITS.signInMs, maxBytes: BRIDGE_LIMITS.smallMaxBytes });
  bridge.lastSyncAt.clear();
  if ((raw as { state?: unknown })?.state === "alive") {
    bridge.log.info("bridge: signed in");
    return { state: "alive" };
  }
  const challenge = readChallenge(raw);
  if (!challenge) throw contractError();
  bridge.log.info("bridge: sign-in waits for a code");
  return { state: "awaiting_code", challenge };
}

export async function submitCode(bridge: BridgeRuntime, input: AppleCodeInput): Promise<{ state: "alive" }> {
  const raw = await bridge.ask({ method: "POST", path: "/login/code", body: { code: input.code, ...(input.phoneId !== undefined ? { phoneId: input.phoneId } : {}) }, timeoutMs: BRIDGE_LIMITS.codeMs, maxBytes: BRIDGE_LIMITS.smallMaxBytes });
  // Only an answer that says so counts as signed in.
  if ((raw as { state?: unknown })?.state !== "alive") throw contractError();
  bridge.log.info("bridge: signed in");
  return { state: "alive" };
}

export async function resendCode(bridge: BridgeRuntime, input: AppleResendInput): Promise<void> {
  if (input.phoneId === undefined) await bridge.ask({ method: "POST", path: "/login/resend", timeoutMs: BRIDGE_LIMITS.codeMs, maxBytes: BRIDGE_LIMITS.smallMaxBytes });
  else await bridge.ask({ method: "POST", path: "/login/sms", body: { phoneId: input.phoneId }, timeoutMs: BRIDGE_LIMITS.codeMs, maxBytes: BRIDGE_LIMITS.smallMaxBytes });
}

/** The bridge ends the session and deletes its local copy; nothing is deleted at Apple. */
export async function signOut(bridge: BridgeRuntime): Promise<void> {
  await bridge.ask({ method: "POST", path: "/logout", timeoutMs: BRIDGE_LIMITS.readMs, maxBytes: BRIDGE_LIMITS.smallMaxBytes });
  bridge.lastSyncAt.clear();
  bridge.log.info("bridge: signed out");
}

/** A visible page asks the bridge to sync: at most once per service per gap, and never an error because of the bridge. */
export async function requestSync(bridge: BridgeRuntime, service: AppleService): Promise<AppleSyncResult> {
  let ctx;
  try {
    ctx = await bridge.open();
  } catch (error) {
    if (error instanceof AppError) return { forwarded: false };
    throw error;
  }
  const now = bridge.now();
  const last = bridge.lastSyncAt.get(service);
  if (last !== undefined && now - last < BRIDGE_LIMITS.liveSyncGapMs) return { forwarded: false };
  // Taken before the call: simultaneous beats forward one.
  bridge.lastSyncAt.set(service, now);
  try {
    await bridge.send({ method: "POST", path: "/sync", body: { service }, timeoutMs: BRIDGE_LIMITS.readMs, maxBytes: BRIDGE_LIMITS.smallMaxBytes, allowEmpty: true }, ctx);
    return { forwarded: true };
  } catch (error) {
    if (error instanceof BridgeError) return { forwarded: false };
    throw error;
  }
}
