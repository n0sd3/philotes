// API contract of the "connections" feature: accounts on a messaging channel.
import { z } from "zod";
import { idSchema } from "./common.js";

export const connectionStatuses = ["disconnected", "pairing", "connecting", "connected", "error"] as const;
export const connectionStatusSchema = z.enum(connectionStatuses);
export type ConnectionStatus = z.infer<typeof connectionStatusSchema>;

/** "login": the channel's own login steps, through /connections/:id/login (v0.3). */
export const connectionPairingMethods = ["qr", "code", "login"] as const;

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

/** Why a channel known to this build cannot be used in this installation (the README says how to enable it). */
export const channelUnavailableReasons = ["matrix_not_configured", "bridge_not_configured"] as const;
export const channelUnavailableReasonSchema = z.enum(channelUnavailableReasons);
export type ChannelUnavailableReason = z.infer<typeof channelUnavailableReasonSchema>;

/** A channel this build knows. Optional fields are optional only so v0.2 code compiles; the server sets them (v0.3). */
export const connectionChannelSchema = z.object({
  channel: z.string(),
  capabilities: connectionCapabilitiesSchema,
  /** Absent = true. False: listed so the screens can say why; connections of it cannot be created or started. */
  available: z.boolean().optional(),
  unavailableReason: channelUnavailableReasonSchema.nullable().optional(),
  /** GET /connections/:id/users exists for this channel. Absent = false. */
  userSearch: z.boolean().optional(),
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

// ---- v0.3: logging in to a network through the channel's own steps (docs/ARCHITECTURE.md, "Login step machine") ----

export const connectionLoginFlowSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().nullable(),
});
export type ConnectionLoginFlow = z.infer<typeof connectionLoginFlowSchema>;

export const connectionLoginFieldTypes = ["text", "password", "phone", "email", "code", "select"] as const;

export const connectionLoginFieldSchema = z.object({
  id: z.string(),
  name: z.string(),
  type: z.enum(connectionLoginFieldTypes),
  description: z.string().nullable(),
  /** Only for "select". */
  options: z.array(z.string()),
});
export type ConnectionLoginField = z.infer<typeof connectionLoginFieldSchema>;

export const connectionLoginCookieSchema = z.object({ id: z.string(), required: z.boolean() });
export type ConnectionLoginCookie = z.infer<typeof connectionLoginCookieSchema>;

export const connectionLoginDisplays = ["qr", "code", "emoji", "nothing"] as const;

/** The current step of a login. Only what the screens need; the channel's own login id stays on the server. */
export const connectionLoginStepSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("fields"),
    stepId: z.string(),
    instructions: z.string().nullable(),
    fields: z.array(connectionLoginFieldSchema),
  }),
  z.object({
    type: z.literal("cookies"),
    stepId: z.string(),
    instructions: z.string().nullable(),
    /** The site to open while logged in, and the cookie domain to look under. */
    url: z.string().nullable(),
    domain: z.string().nullable(),
    fields: z.array(connectionLoginCookieSchema),
  }),
  /** Shown while the channel waits (scan the QR, type the code, approve on the device); the next step arrives by itself. */
  z.object({
    type: z.literal("display"),
    stepId: z.string(),
    instructions: z.string().nullable(),
    display: z.enum(connectionLoginDisplays),
    data: z.string().nullable(),
  }),
  z.object({ type: z.literal("done"), account: z.string().nullable() }),
  /** The channel dropped this login; start again from the flows. `reason` is a status and code, never a body. */
  z.object({ type: z.literal("error"), reason: z.string() }),
]);
export type ConnectionLoginStep = z.infer<typeof connectionLoginStepSchema>;

/** GET /connections/:id/login and the answer of every login route. */
export const connectionLoginSchema = z.object({
  flows: z.array(connectionLoginFlowSchema),
  step: connectionLoginStepSchema.nullable(),
});
export type ConnectionLogin = z.infer<typeof connectionLoginSchema>;

/** POST /connections/:id/login */
export const connectionLoginStartInputSchema = z.object({ flowId: z.string().trim().min(1).max(100) });
export type ConnectionLoginStartInput = z.infer<typeof connectionLoginStartInputSchema>;

/** POST /connections/:id/login/step. Values travel to the channel as typed: a line break could forge a header there. */
export const connectionLoginStepInputSchema = z.object({
  stepId: z.string().min(1).max(200),
  values: z
    .record(z.string().min(1).max(200), z.string().max(16384).regex(/^[^\r\n]*$/, "Line breaks are not allowed"))
    .refine((values) => Object.keys(values).length <= 50, { message: "Too many values" }),
});
export type ConnectionLoginStepInput = z.infer<typeof connectionLoginStepInputSchema>;

/** GET /connections/:id/users?q= */
export const networkUserSearchParamsSchema = z.object({ q: z.string().trim().min(2).max(100) });
export type NetworkUserSearchParams = z.infer<typeof networkUserSearchParamsSchema>;

/** Someone found on the channel's network; `address` goes to POST /conversations/start. */
export const networkUserSchema = z.object({
  address: z.string(),
  displayName: z.string(),
  /** The user name on the network, without the network prefix. */
  handle: z.string().nullable(),
  phone: z.string().nullable(),
});
export type NetworkUser = z.infer<typeof networkUserSchema>;
export type NetworkUserList = { items: NetworkUser[] };
