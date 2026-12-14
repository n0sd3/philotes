// API contract of local AI (v0.9): four functions (chat, describe an image, transcribe audio, embed texts) served by a
// local llama.cpp / whisper.cpp process started from installed components, or by an external OpenAI-compatible server
// the owner configured. Used in this version by "Transcrever"/"Descrever" on a stored message and by the settings
// screen's "Testar". The external server's key is sealed and never returned.
import { z } from "zod";
import { isServiceOrigin } from "./apple.js";

/** What a model can do; the owner picks which installed model serves each one. */
export const aiCapabilities = ["text", "image", "audio", "embed"] as const;
export const aiCapabilitySchema = z.enum(aiCapabilities);
export type AiCapability = z.infer<typeof aiCapabilitySchema>;

/**
 * The model components, in catalog order: "the first installed that can" follows this order. They are also
 * component ids (`componentIds` in components.ts).
 */
export const aiModelIds = ["gemma-4-e2b", "gemma-4-e4b", "bonsai-27b", "whisper-large-v3-turbo", "embeddinggemma-2"] as const;
export const aiModelIdSchema = z.enum(aiModelIds);
export type AiModelId = z.infer<typeof aiModelIdSchema>;

/** `off`: every AI route answers 409 AI_OFF and no AI process runs. */
export const aiModes = ["off", "local", "external"] as const;
export const aiModeSchema = z.enum(aiModes);
export type AiMode = z.infer<typeof aiModeSchema>;

/** Which llama.cpp build the local models use when the Vulkan build of their runtime is also installed. */
export const aiBuilds = ["cpu", "vulkan"] as const;
export const aiBuildSchema = z.enum(aiBuilds);
export type AiBuild = z.infer<typeof aiBuildSchema>;

/**
 * The three one-click choices of the settings screen. `models` are installed in this order (each brings its runtime
 * through `needs`); `serve` is written to the local model choice. A tier is offered when its first model is available
 * on this system; a later model that is not available (whisper on macOS) is skipped.
 */
export const AI_TIERS = [
  { id: "light", models: ["gemma-4-e2b"], serve: { text: "gemma-4-e2b", image: "gemma-4-e2b", audio: "gemma-4-e2b" } },
  { id: "standard", models: ["gemma-4-e4b"], serve: { text: "gemma-4-e4b", image: "gemma-4-e4b", audio: "gemma-4-e4b" } },
  { id: "author", models: ["bonsai-27b", "whisper-large-v3-turbo"], serve: { text: "bonsai-27b", image: "bonsai-27b", audio: "whisper-large-v3-turbo" } },
] as const satisfies ReadonlyArray<{ id: string; models: readonly AiModelId[]; serve: Partial<Record<AiCapability, AiModelId>> }>;
export type AiTierId = (typeof AI_TIERS)[number]["id"];

// ---- settings ----

/** Per capability: the chosen model, or null = the first installed model that can (catalog order). */
export const aiModelChoiceSchema = z.object({
  text: aiModelIdSchema.nullable(),
  image: aiModelIdSchema.nullable(),
  audio: aiModelIdSchema.nullable(),
  embed: aiModelIdSchema.nullable(),
});
export type AiModelChoice = z.infer<typeof aiModelChoiceSchema>;

const externalModelName = z.string().trim().min(1).max(200).nullable();

/** Per capability: the model name sent to the external server; null = that capability is not offered. */
export const aiExternalModelsSchema = z.object({ text: externalModelName, image: externalModelName, audio: externalModelName, embed: externalModelName });
export type AiExternalModels = z.infer<typeof aiExternalModelsSchema>;

/**
 * The external server's origin (Philotes appends `/v1/...`): http or https, no user, path, query or fragment; plain
 * http only to a private-network host (the same rule as the iCloud bridge's address), because the key and the owner's
 * audio and images travel there. The server stores `new URL(url).origin`.
 */
export const aiExternalUrlSchema = z
  .string()
  .trim()
  .max(2048)
  .refine(isServiceOrigin, { message: "Use the server's address, like http://192.168.0.10:11434 (https outside the private network)" });

/** The external server's key: 1 to 512 visible ASCII characters. Sealed, never returned. */
export const aiExternalKeySchema = z
  .string()
  .trim()
  .min(1)
  .max(512)
  .regex(/^[\x21-\x7e]+$/);

/**
 * PUT /ai/settings, the whole settings each time. `external.apiKey`: absent = keep the stored key, but only while the
 * URL is unchanged (a new URL never inherits a key); null = no key; a string = this key. A local model chosen for a
 * capability must declare it (400 VALIDATION_ERROR on `local.models.<capability>` otherwise); it need not be
 * installed yet (the tiers choose before installing): until it is, the first installed model that can serves.
 */
export const aiSettingsInputSchema = z.object({
  mode: aiModeSchema,
  local: z.object({ models: aiModelChoiceSchema, build: aiBuildSchema }),
  external: z
    .object({
      url: aiExternalUrlSchema,
      apiKey: aiExternalKeySchema.nullable().optional(),
      models: aiExternalModelsSchema,
    })
    .nullable(),
});
export type AiSettingsInput = z.infer<typeof aiSettingsInputSchema>;

/** Why a capability cannot be used now. */
export const aiUnavailableReasons = ["off", "no_model", "not_configured"] as const;
export const aiUnavailableReasonSchema = z.enum(aiUnavailableReasons);
export type AiUnavailableReason = z.infer<typeof aiUnavailableReasonSchema>;

/**
 * What serves a capability now. `model`: the component id of the local model in use (the stored choice when
 * installed, otherwise the first installed that can), or the external model name; null when unavailable.
 * - `off`: mode off. `no_model`: local mode and no installed model can. `not_configured`: external mode without a
 *   model name for it.
 */
export const aiCapabilityStateSchema = z.object({
  available: z.boolean(),
  model: z.string().nullable(),
  reason: aiUnavailableReasonSchema.nullable(),
});
export type AiCapabilityState = z.infer<typeof aiCapabilityStateSchema>;

/**
 * GET /ai/settings and the answer of PUT. `local.models` is the stored choice (null = default); `capabilities` says what
 * is in use. `external.hasKey`: a key is stored; `keyUnreadable`: it is stored but cannot be opened (SECRET_KEY
 * changed): save the settings with the key again.
 */
export const aiSettingsSchema = z.object({
  mode: aiModeSchema,
  local: z.object({ models: aiModelChoiceSchema, build: aiBuildSchema }),
  external: z
    .object({
      url: z.string(),
      hasKey: z.boolean(),
      keyUnreadable: z.boolean(),
      models: aiExternalModelsSchema,
    })
    .nullable(),
  capabilities: z.object({
    text: aiCapabilityStateSchema,
    image: aiCapabilityStateSchema,
    audio: aiCapabilityStateSchema,
    embed: aiCapabilityStateSchema,
  }),
});
export type AiSettings = z.infer<typeof aiSettingsSchema>;

// ---- uses ----

/** POST /ai/test: one canned request for this capability (a Portuguese question, a tiny built-in image, a tiny built-in WAV, two sentences). */
export const aiTestInputSchema = z.object({ capability: aiCapabilitySchema });
export type AiTestInput = z.infer<typeof aiTestInputSchema>;

/**
 * The answer of POST /ai/test. `ms`: the whole request, the start of a stopped local process included. `text` for
 * text, image and audio (the built-in WAV is a tone: an empty text is a success); `embedding` for embed: the length
 * of the vectors and the cosine similarity of the two sentences.
 */
export const aiTestResultSchema = z.object({
  capability: aiCapabilitySchema,
  model: z.string(),
  ms: z.number().int().min(0),
  text: z.string().nullable(),
  embedding: z.object({ dims: z.number().int().min(1), similarity: z.number() }).nullable(),
});
export type AiTestResult = z.infer<typeof aiTestResultSchema>;

/**
 * POST /ai/transcribe/:conversationId/:messageId and POST /ai/describe/:conversationId/:messageId: the text, also
 * saved with the message's file (`media.aiText`); the `message` event follows.
 */
export const aiMessageResultSchema = z.object({ text: z.string() });
export type AiMessageResult = z.infer<typeof aiMessageResultSchema>;

/** Longest text kept with a file; more is cut. */
export const AI_TEXT_MAX_CHARS = 100_000;

// ---- error details ----

/**
 * `details.reason` of 409 AI_MEDIA_NOT_SUITABLE. `kind`: not an audio (transcribe) or image (describe) message;
 * `no_media`: no file; `not_ready`: the file is pending or unavailable; `unreadable`: the file could not be decoded or
 * converted.
 */
export const aiMediaRefusalReasons = ["kind", "no_media", "not_ready", "unreadable"] as const;
/**
 * `details.reason` of 502 AI_ENGINE_ERROR. `start_failed`: the local process did not become ready (its last error
 * lines are in the component's `process.stderrTail`); `exited`: it stopped during the request; `timeout`: no answer
 * within the deadline; `unreachable`: the external server could not be reached; `refused`: the engine answered with an
 * error status (`details.status`); `contract`: the answer was not the expected JSON.
 */
export const aiEngineErrorReasons = ["start_failed", "exited", "timeout", "unreachable", "refused", "contract"] as const;
