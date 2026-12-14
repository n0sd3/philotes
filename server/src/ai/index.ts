// Local AI (v0.9): four functions served by an installed llama.cpp / whisper.cpp process started on first use, or
// by an external OpenAI-compatible server the owner configured. No call here runs inside a database transaction.
import {
  type AiCapability,
  type AiCapabilityState,
  aiBuildSchema,
  aiExternalModelsSchema,
  type AiModelChoice,
  aiModelChoiceSchema,
  type AiModelId,
  aiModelIds,
  aiModeSchema,
  type ComponentId,
  componentIds,
} from "@philotes/shared";
import { eq } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import { dirname, join } from "node:path";
import { z } from "zod";
import type { ComponentManager } from "../components/manager.js";
import type { Db } from "../db/client.js";
import { account, settings } from "../db/schema.js";
import { AppError } from "../lib/errors.js";
import type { SecretBox } from "../lib/secretBox.js";
import type { ChildSpec, Supervisor } from "../supervisor.js";
import { prepareAudio, prepareImage } from "./audio.js";
import { callEngine, type Engine, engineError, readChat, readEmbeddings, readText } from "./engines.js";
import { type Language, PROMPTS } from "./samples.js";

/** One mutable object, which tests lower. */
export const AI_LIMITS = {
  readyMs: 180_000,
  chatMs: 120_000,
  describeMs: 120_000,
  transcribeMs: 300_000,
  embedMs: 60_000,
  idleMs: 600_000,
  answerMaxBytes: 16 * 1024 * 1024,
  audioMaxBytes: 25 * 1024 * 1024,
  imageMaxBytes: 20 * 1024 * 1024,
};

/** The `settings` key. Never exported, listed or backed up: it holds the external server's sealed key. */
export const AI_SETTINGS_KEY = "ai";

const storedSchema = z.object({
  mode: aiModeSchema,
  local: z.object({ models: aiModelChoiceSchema, build: aiBuildSchema }),
  external: z.object({ url: z.string(), secret: z.string().nullable(), models: aiExternalModelsSchema }).nullable(),
});
export type StoredAiSettings = z.infer<typeof storedSchema>;

export const DEFAULT_AI_SETTINGS: StoredAiSettings = {
  mode: "off",
  local: { models: { text: null, image: null, audio: null, embed: null }, build: "cpu" },
  external: null,
};

export async function readStoredAiSettings(db: Db): Promise<StoredAiSettings> {
  const [row] = await db.select().from(settings).where(eq(settings.key, AI_SETTINGS_KEY));
  const parsed = storedSchema.safeParse(row?.value);
  return parsed.success ? parsed.data : DEFAULT_AI_SETTINGS;
}

export type ChatMessage = { role: "system" | "user" | "assistant"; content: string };

export type AiDeps = { db: Db; secrets: SecretBox; log: FastifyBaseLogger; supervisor: Supervisor; components: ComponentManager };

type Target =
  | { kind: "external"; engine: Engine; model: string }
  | { kind: "local"; modelId: AiModelId; runtime: ComponentId; whisper: boolean };

export type Ai = ReturnType<typeof createAi>;

export function createAi(deps: AiDeps) {
  const { components, supervisor } = deps;
  const idle = new Map<AiModelId, NodeJS.Timeout>();
  const inFlight = new Map<AiModelId, number>();

  const declares = (id: AiModelId, capability: AiCapability) => components.entry(id).ai?.capabilities.includes(capability) ?? false;

  /** The runtime a model runs on now: its Vulkan build when chosen and installed. */
  function runtimeOf(id: AiModelId, build: StoredAiSettings["local"]["build"]): ComponentId | null {
    const base = components.entry(id).ai!.runtime;
    const gpu = build === "vulkan" ? componentIds.find((c) => components.entry(c).gpuBuildOf === base && components.isInstalled(c)) : undefined;
    const runtime = gpu ?? base;
    return components.isInstalled(runtime) ? runtime : null;
  }

  function localModel(models: AiModelChoice, build: StoredAiSettings["local"]["build"], capability: AiCapability): AiModelId | null {
    const usable = (id: AiModelId) => declares(id, capability) && components.isInstalled(id) && runtimeOf(id, build) !== null;
    const chosen = models[capability];
    if (chosen && usable(chosen)) return chosen;
    return aiModelIds.find(usable) ?? null;
  }

  /** What serves each capability with these settings (GET /ai/settings); starts nothing. */
  function capabilities(stored: StoredAiSettings): Record<AiCapability, AiCapabilityState> {
    const one = (capability: AiCapability): AiCapabilityState => {
      if (stored.mode === "off") return { available: false, model: null, reason: "off" };
      if (stored.mode === "external") {
        const model = stored.external?.models[capability] ?? null;
        return model ? { available: true, model, reason: null } : { available: false, model: null, reason: "not_configured" };
      }
      const model = localModel(stored.local.models, stored.local.build, capability);
      return model ? { available: true, model, reason: null } : { available: false, model: null, reason: "no_model" };
    };
    return { text: one("text"), image: one("image"), audio: one("audio"), embed: one("embed") };
  }

  async function target(capability: AiCapability): Promise<Target> {
    const stored = await readStoredAiSettings(deps.db);
    if (stored.mode === "off") throw new AppError(409, "AI_OFF", "AI is turned off");
    if (stored.mode === "external") {
      const model = stored.external?.models[capability] ?? null;
      if (!stored.external || !model) throw unavailable(capability, "not_configured");
      let token: string | null = null;
      if (stored.external.secret) {
        try {
          token = deps.secrets.open(stored.external.secret);
        } catch {
          throw new AppError(409, "AI_KEY_UNREADABLE", "The stored key cannot be read; save the settings with the key again");
        }
      }
      return { kind: "external", engine: { base: stored.external.url, token, local: false }, model };
    }
    const modelId = localModel(stored.local.models, stored.local.build, capability);
    if (!modelId) throw unavailable(capability, "no_model");
    const runtime = runtimeOf(modelId, stored.local.build)!;
    return { kind: "local", modelId, runtime, whisper: components.entry(modelId).ai!.runtime === "whisper" };
  }

  function specOf(modelId: AiModelId, runtime: ComponentId, whisper: boolean): ChildSpec {
    const ai = components.entry(modelId).ai!;
    const command = join(components.dir(runtime), components.artifacts(runtime)[0]!.path);
    const model = join(components.dir(modelId), ai.model);
    const listen = ["--host", "127.0.0.1", "--port", "{port}"];
    let args: string[];
    if (whisper) args = ["-m", model, ...listen];
    else if (ai.capabilities.includes("embed")) args = ["-m", model, "--embedding", ...listen, "-np", "1"];
    else args = ["-m", model, ...(ai.mmproj ? ["--mmproj", join(components.dir(modelId), ai.mmproj)] : []), ...listen, "-c", "4096", "-np", "1", "--reasoning", "off", ...(ai.args ?? [])];
    // shortcut: whisper-server takes no key, so any local process may use it while it runs; upgrade when whisper.cpp offers one.
    return { command, args, env: whisper ? {} : { LLAMA_API_KEY: "{secret}" }, cwd: dirname(command), port: "pick", health: "/health", readyMs: AI_LIMITS.readyMs };
  }

  /** Runs `work` against the target's engine; a local process is started first and its idle timer restarted after. */
  async function withEngine<T>(t: Target, work: (engine: Engine, model: string) => Promise<T>): Promise<T> {
    if (t.kind === "external") return work(t.engine, t.model);
    const { modelId } = t;
    clearTimeout(idle.get(modelId));
    inFlight.set(modelId, (inFlight.get(modelId) ?? 0) + 1);
    try {
      let started: { port: number; secret: string };
      try {
        started = await supervisor.start(modelId, specOf(modelId, t.runtime, t.whisper));
      } catch {
        throw engineError("start_failed");
      }
      return await work({ base: `http://127.0.0.1:${started.port}`, token: t.whisper ? null : started.secret, local: true }, modelId);
    } finally {
      const left = (inFlight.get(modelId) ?? 1) - 1;
      inFlight.set(modelId, left);
      if (left === 0) {
        const timer = setTimeout(() => {
          idle.delete(modelId);
          void supervisor.stop(modelId);
        }, AI_LIMITS.idleMs);
        timer.unref();
        idle.set(modelId, timer);
      }
    }
  }

  async function language(): Promise<Language> {
    const [row] = await deps.db.select({ locale: account.locale }).from(account);
    return row?.locale.startsWith("pt") ? "pt" : "en";
  }

  const tooLarge = (max: number) => new AppError(413, "PAYLOAD_TOO_LARGE", "The file is too large", { max });
  const answer = (ms: number) => ({ ms, maxBytes: AI_LIMITS.answerMaxBytes });

  return {
    capabilities,

    async chat(messages: ChatMessage[]): Promise<string> {
      const t = await target("text");
      return withEngine(t, async (engine, model) =>
        readChat(await callEngine(engine, { path: "/v1/chat/completions", json: { model, messages, stream: false }, ...answer(AI_LIMITS.chatMs) })),
      );
    },

    async describeImage(bytes: Buffer, mime: string, prompt?: string): Promise<string> {
      if (bytes.length > AI_LIMITS.imageMaxBytes) throw tooLarge(AI_LIMITS.imageMaxBytes);
      const t = await target("image");
      const image = await prepareImage(bytes, mime);
      const text = prompt ?? PROMPTS.describe[await language()];
      const content = [
        { type: "text", text },
        { type: "image_url", image_url: { url: `data:${image.mime};base64,${image.bytes.toString("base64")}` } },
      ];
      return withEngine(t, async (engine, model) =>
        readChat(await callEngine(engine, { path: "/v1/chat/completions", json: { model, messages: [{ role: "user", content }], stream: false }, ...answer(AI_LIMITS.describeMs) })),
      );
    },

    async transcribe(bytes: Buffer, mime: string): Promise<string> {
      if (bytes.length > AI_LIMITS.audioMaxBytes) throw tooLarge(AI_LIMITS.audioMaxBytes);
      const t = await target("audio");
      const audio = await prepareAudio(bytes, mime);
      const form = new FormData();
      form.append("file", new Blob([new Uint8Array(audio.bytes)], { type: audio.mime }), `audio.${audio.ext}`);
      let path = "/v1/audio/transcriptions";
      if (t.kind === "external") form.append("model", t.model);
      else if (t.whisper) {
        path = "/inference";
        form.append("language", "auto");
        form.append("response_format", "json");
      } else form.append("language", await language());
      return withEngine(t, async (engine) => readText(await callEngine(engine, { path, form, ...answer(AI_LIMITS.transcribeMs) })));
    },

    async embed(texts: string[]): Promise<number[][]> {
      const t = await target("embed");
      return withEngine(t, async (engine, model) =>
        readEmbeddings(await callEngine(engine, { path: "/v1/embeddings", json: { model, input: texts }, ...answer(AI_LIMITS.embedMs) }), texts.length),
      );
    },

    /** After a settings change: the running model processes may serve nothing now (or on another build); stop them all. */
    async stopModels(): Promise<void> {
      for (const timer of idle.values()) clearTimeout(timer);
      idle.clear();
      await Promise.all(aiModelIds.map((id) => supervisor.stop(id)));
    },

    language,

    close(): void {
      for (const timer of idle.values()) clearTimeout(timer);
      idle.clear();
    },
  };
}

function unavailable(capability: AiCapability, reason: "no_model" | "not_configured"): AppError {
  return new AppError(409, "AI_CAPABILITY_UNAVAILABLE", "Nothing serves this now", { capability, reason });
}
