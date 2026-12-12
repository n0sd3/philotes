// API contract of the "connections" feature: accounts on a messaging channel.
import { z } from "zod";
import { idSchema } from "./common.js";

export const connectionStatuses = ["disconnected", "pairing", "connecting", "connected", "error"] as const;
export const connectionStatusSchema = z.enum(connectionStatuses);
export type ConnectionStatus = z.infer<typeof connectionStatusSchema>;

export const connectionPairingMethods = ["qr", "code", "form"] as const;

export const connectionCapabilitiesSchema = z.object({
  media: z.boolean(),
  reactions: z.boolean(),
  edit: z.boolean(),
  delete: z.boolean(),
  typing: z.boolean(),
  readReceipts: z.boolean(),
  pairing: z.array(z.enum(connectionPairingMethods)),
});
export type ConnectionCapabilities = z.infer<typeof connectionCapabilitiesSchema>;

/** A channel this installation offers (its driver is loaded). */
export const connectionChannelSchema = z.object({
  channel: z.string(),
  capabilities: connectionCapabilitiesSchema,
});
export type ConnectionChannel = z.infer<typeof connectionChannelSchema>;

const connectionConfigSchema = z.record(z.string(), z.unknown());

export const connectionCreateInputSchema = z.object({
  channel: z.string().trim().min(1).max(50),
  name: z.string().trim().min(1).max(100),
  config: connectionConfigSchema.optional(),
});
export type ConnectionCreateInput = z.infer<typeof connectionCreateInputSchema>;

export const connectionUpdateInputSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  config: connectionConfigSchema.optional(),
});
export type ConnectionUpdateInput = z.infer<typeof connectionUpdateInputSchema>;

export const connectionPairingCodeInputSchema = z.object({
  phone: z.string().trim().min(8).max(32),
});
export type ConnectionPairingCodeInput = z.infer<typeof connectionPairingCodeInputSchema>;

/** The sealed secret of a connection never leaves the server; only whether there is one. */
export const connectionSchema = z.object({
  id: idSchema,
  channel: z.string(),
  name: z.string(),
  status: connectionStatusSchema,
  statusDetail: z.string().nullable(),
  /** Started at boot; set by /start, cleared by /stop and /logout. */
  enabled: z.boolean(),
  config: connectionConfigSchema,
  selfExternalId: z.string().nullable(),
  hasSecret: z.boolean(),
  /** False when the channel's driver is not loaded in this installation. */
  available: z.boolean(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type Connection = z.infer<typeof connectionSchema>;

/** GET /connections/:id: while pairing, the QR text a driver provided (kept in memory only). */
export const connectionDetailSchema = connectionSchema.extend({ qr: z.string().nullable() });
export type ConnectionDetail = z.infer<typeof connectionDetailSchema>;

export type ConnectionList = { items: Connection[]; channels: ConnectionChannel[] };
