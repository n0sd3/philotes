import {
  AI_TEXT_MAX_CHARS,
  type AiCapability,
  aiCapabilities,
  type AiMessageResult,
  type AiSettings,
  type AiSettingsInput,
  type AiTestResult,
} from "@philotes/shared";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { readFile } from "node:fs/promises";
import { AI_LIMITS, AI_SETTINGS_KEY, readStoredAiSettings, type StoredAiSettings } from "../../ai/index.js";
import { PROMPTS, samplePng, sampleWav } from "../../ai/samples.js";
import { mediaFiles, settings } from "../../db/schema.js";
import { AppError, notFound, validationError } from "../../lib/errors.js";
import { publish } from "../../lib/events.js";
import { mediaPath } from "../../lib/media.js";
import { getMessage } from "../conversations/queries.js";

export async function getAiSettings(app: FastifyInstance): Promise<AiSettings> {
  const stored = await readStoredAiSettings(app.db);
  let keyUnreadable = false;
  if (stored.external?.secret) {
    try {
      app.secrets.open(stored.external.secret);
    } catch {
      keyUnreadable = true;
    }
  }
  return {
    mode: stored.mode,
    local: stored.local,
    external: stored.external ? { url: stored.external.url, hasKey: !!stored.external.secret, keyUnreadable, models: stored.external.models } : null,
    capabilities: app.ai.capabilities(stored),
  };
}

export async function putAiSettings(app: FastifyInstance, input: AiSettingsInput): Promise<AiSettings> {
  for (const capability of aiCapabilities) {
    const chosen = input.local.models[capability];
    if (chosen && !app.components.entry(chosen).ai?.capabilities.includes(capability)) {
      throw validationError(`local.models.${capability}`, `This model cannot serve ${capability}`);
    }
  }
  const previous = await readStoredAiSettings(app.db);
  let external: StoredAiSettings["external"] = null;
  if (input.external) {
    const url = new URL(input.external.url).origin;
    // A new address never inherits the stored key: it would be sent to a server the key was not meant for.
    const kept = previous.external?.url === url ? previous.external.secret : null;
    const secret = input.external.apiKey === undefined ? kept : input.external.apiKey === null ? null : app.secrets.seal(input.external.apiKey);
    external = { url, secret, models: input.external.models };
  }
  const value: StoredAiSettings = { mode: input.mode, local: input.local, external };
  await app.db
    .insert(settings)
    .values({ key: AI_SETTINGS_KEY, value })
    .onConflictDoUpdate({ target: settings.key, set: { value, updatedAt: new Date() } });
  app.log.info({ mode: value.mode }, "ai: settings saved");
  await app.ai.stopModels();
  return getAiSettings(app);
}

/** The canned request of the settings screen's "Testar". */
export async function testCapability(app: FastifyInstance, capability: AiCapability): Promise<AiTestResult> {
  const started = Date.now();
  const lang = await app.ai.language();
  let text: string | null = null;
  let embedding: AiTestResult["embedding"] = null;
  if (capability === "text") text = await app.ai.chat([{ role: "user", content: PROMPTS.text[lang] }]);
  else if (capability === "image") text = await app.ai.describeImage(samplePng(), "image/png", PROMPTS.image[lang]);
  else if (capability === "audio") text = await app.ai.transcribe(sampleWav(), "audio/wav");
  else {
    const [a, b] = await app.ai.embed([...PROMPTS.embed[lang]]);
    embedding = { dims: a!.length, similarity: cosine(a!, b!) };
  }
  const model = app.ai.capabilities(await readStoredAiSettings(app.db))[capability].model ?? "";
  return { capability, model, ms: Date.now() - started, text, embedding };
}

function cosine(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i]! * (b[i] ?? 0);
    na += a[i]! * a[i]!;
    nb += (b[i] ?? 0) * (b[i] ?? 0);
  }
  return na && nb ? Math.round((dot / Math.sqrt(na * nb)) * 1000) / 1000 : 0;
}

const notSuitable = (reason: "kind" | "no_media" | "not_ready") => new AppError(409, "AI_MEDIA_NOT_SUITABLE", "This message has no file for this", { reason });

/** Transcribes (audio) or describes (image) a stored message's file and keeps the text with the file. */
export async function runOnMessage(app: FastifyInstance, use: "transcribe" | "describe", conversationId: string, messageId: string): Promise<AiMessageResult> {
  const message = await getMessage(app.db, conversationId, messageId);
  if (message.isDeleted) throw notFound("Message");
  if (message.kind !== (use === "transcribe" ? "audio" : "image")) throw notSuitable("kind");
  if (!message.media) throw notSuitable("no_media");
  if (message.media.state !== "ready") throw notSuitable("not_ready");
  const max = use === "transcribe" ? AI_LIMITS.audioMaxBytes : AI_LIMITS.imageMaxBytes;
  if (message.media.size > max) throw new AppError(413, "PAYLOAD_TOO_LARGE", "The file is too large", { max });
  const [file] = await app.db.select({ path: mediaFiles.path }).from(mediaFiles).where(eq(mediaFiles.id, message.media.id));
  const bytes = file ? await readFile(mediaPath(app.media, file.path)).catch(() => null) : null;
  if (!bytes) throw notSuitable("not_ready");
  const text = use === "transcribe" ? await app.ai.transcribe(bytes, message.media.mime) : await app.ai.describeImage(bytes, message.media.mime);
  // After the AI call, in one statement: nothing waits on a transaction while the engine works.
  const saved = text.slice(0, AI_TEXT_MAX_CHARS);
  await app.db.update(mediaFiles).set({ aiText: saved, updatedAt: new Date() }).where(eq(mediaFiles.id, message.media.id));
  publish({ type: "message", conversationId, id: messageId });
  return { text: saved };
}
