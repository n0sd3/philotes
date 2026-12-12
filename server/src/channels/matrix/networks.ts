// The four networks reached through a mautrix bridge, and the times and counts of the Matrix client.
import type { MatrixChannel } from "../../config.js";
import type { ChannelCapabilities } from "../types.js";

const MiB = 1024 * 1024;

export type Network = {
  channel: MatrixChannel;
  /** Localpart prefix of the bridge's ghosts, with the "@": `@instagram_123:server`. */
  ghostPrefix: string;
  /** Provisioning API: "v3" (bridgev2: login steps, whoami, search, create_dm) or "v1" (the Discord bridge). */
  api: "v1" | "v3";
  capabilities: ChannelCapabilities;
  searchUsers: boolean;
  /** Largest file the network keeps; above it the bridge accepts and the network drops it silently. */
  mediaCap: { image: number; other: number };
  /** Discord shows read receipts to nobody else: our acks are inferred from the contact's activity. */
  acksFromActivity: boolean;
  /** Bridges that format only from HTML: our marks go out as `formatted_body` too. */
  htmlOut: boolean;
  /** The Instagram server eats letters next to some marks (outbound.ts, instagramWireText). */
  wireTextSafe: boolean;
  /** Instagram rejects audio that is not AAC. */
  audioToM4a: boolean;
  /** Login flows the bridge offers that this network must not show. */
  hiddenFlows: string[];
};

const common = { media: true, reactions: true, delete: true, typing: true, pairing: ["login"] as Array<"login"> };

export const NETWORKS: Record<MatrixChannel, Network> = {
  instagram: {
    channel: "instagram",
    ghostPrefix: "@instagram_",
    api: "v3",
    capabilities: { ...common, edit: false, readReceipts: true },
    searchUsers: true,
    mediaCap: { image: 8 * MiB, other: 25 * MiB },
    acksFromActivity: false,
    htmlOut: false,
    wireTextSafe: true,
    audioToM4a: true,
    hiddenFlows: [],
  },
  messenger: {
    channel: "messenger",
    ghostPrefix: "@facebook_",
    api: "v3",
    capabilities: { ...common, edit: true, readReceipts: true },
    searchUsers: true,
    mediaCap: { image: 25 * MiB, other: 25 * MiB },
    acksFromActivity: false,
    htmlOut: false,
    wireTextSafe: false,
    audioToM4a: false,
    hiddenFlows: [],
  },
  discord: {
    channel: "discord",
    ghostPrefix: "@discord_",
    api: "v1",
    capabilities: { ...common, edit: true, readReceipts: false },
    searchUsers: false,
    mediaCap: { image: 10 * MiB, other: 10 * MiB },
    acksFromActivity: true,
    htmlOut: true,
    wireTextSafe: false,
    audioToM4a: false,
    hiddenFlows: [],
  },
  telegram: {
    channel: "telegram",
    ghostPrefix: "@telegram_",
    api: "v3",
    capabilities: { ...common, edit: true, readReceipts: true },
    searchUsers: true,
    // Synapse's max_upload_size in the installation.
    mediaCap: { image: 50 * MiB, other: 50 * MiB },
    acksFromActivity: false,
    htmlOut: true,
    wireTextSafe: false,
    audioToM4a: false,
    hiddenFlows: ["manual"],
  },
};

/** Times and counts of the Matrix client. Tests lower them (like CHANNEL_LIMITS). */
export const MATRIX_LIMITS = {
  syncTimeoutMs: 30_000,
  syncMarginMs: 10_000,
  actionMs: 20_000,
  mediaHeadersMs: 60_000,
  mediaBodyMs: 1_800_000,
  provisionMs: 60_000,
  waitMs: 180_000,
  waitRounds: 20,
  retryMs: 5_000,
  backoffMaxMs: 300_000,
  failuresBeforeDemotion: 3,
  quarantineAttempts: 5,
  quarantineWindowMs: 300_000,
  joinTimeoutMs: 15_000,
  joinPollMs: 500,
  gapPages: 3,
  profileTtlMs: 1_800_000,
  identifierRetryMs: 300_000,
  qrSocketMs: 600_000,
};

/** Bridge bots (`@instagrambot:server`) are in every portal and are never a participant. */
export const isBridgeBot = (mxid: string): boolean => /^@[a-z]+bot:/.test(mxid);

/** `@instagram_123:server` → `123` for this network, otherwise null. */
export function ghostSuffix(network: Network, mxid: string): string | null {
  if (!mxid.startsWith(network.ghostPrefix)) return null;
  const rest = mxid.slice(network.ghostPrefix.length);
  const colon = rest.indexOf(":");
  return colon > 0 ? rest.slice(0, colon) : null;
}

export const ghostId = (network: Network, suffix: string, serverName: string) => `${network.ghostPrefix}${suffix}:${serverName}`;
