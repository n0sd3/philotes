// The AI routes against a stub OpenAI-compatible server on 127.0.0.1 (external mode), and a fake llama-server
// script run by the supervisor (local mode). No model, no network.
import { type AppEvent, aiSettingsSchema, aiTestResultSchema } from "@philotes/shared";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AI_LIMITS } from "../../ai/index.js";
import { DEMO_ECHO } from "../../channels/demo.js";
import { subscribe } from "../../lib/events.js";
import { multipartBody } from "../../test/conversations.js";
import { type Inject, useTestApp } from "../../test/helpers.js";

const ctx = useTestApp();

type Seen = { path: string; auth: string | undefined; type: string | undefined; body: Buffer };
const seen: Seen[] = [];
let behaviour: "ok" | "error" | "garbage" | "redirect" | "slow" = "ok";
let stub: Server;
let stubUrl = "";

function answer(req: IncomingMessage, res: ServerResponse, body: Buffer) {
  seen.push({ path: req.url!, auth: req.headers.authorization, type: req.headers["content-type"], body });
  if (behaviour === "error") return res.writeHead(500).end("model echo: the owner's prompt");
  if (behaviour === "garbage") return res.writeHead(200, { "content-type": "application/json" }).end("not json");
  if (behaviour === "redirect") return res.writeHead(302, { location: "http://example.com/" }).end();
  if (behaviour === "slow") return;
  const json = (value: unknown) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(value));
  if (req.url === "/v1/chat/completions") return json({ choices: [{ message: { content: " A capital do Ceará é Fortaleza. " } }] });
  if (req.url === "/v1/audio/transcriptions") return json({ text: "olá, tudo bem" });
  // Out of order on purpose: the answer is sorted by `index`.
  if (req.url === "/v1/embeddings") return json({ data: [{ index: 1, embedding: [0.6, 0.8] }, { index: 0, embedding: [1, 0] }] });
  res.writeHead(404).end();
}

beforeAll(async () => {
  stub = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => answer(req, res, Buffer.concat(chunks)));
  });
  await new Promise<void>((resolve) => stub.listen(0, "127.0.0.1", resolve));
  stubUrl = `http://127.0.0.1:${(stub.address() as { port: number }).port}`;
});
afterAll(() => {
  stub.closeAllConnections();
  return new Promise<void>((resolve) => stub.close(() => resolve()));
});

const LIMITS = { ...AI_LIMITS };
let owner: { inject: Inject };
const events: AppEvent[] = [];
let unsubscribe: () => void;
beforeEach(async () => {
  owner = await ctx.signUpOwner();
  seen.length = 0;
  behaviour = "ok";
  events.length = 0;
  unsubscribe = subscribe((event) => events.push(event));
});
afterEach(() => {
  unsubscribe();
  Object.assign(AI_LIMITS, LIMITS);
});

const NO_MODELS = { text: null, image: null, audio: null, embed: null };
const external = (models: Partial<Record<"text" | "image" | "audio" | "embed", string | null>>, apiKey: string | null | "keep" = "sk-test-key", url = stubUrl) =>
  owner.inject({
    method: "PUT",
    url: "/api/v1/ai/settings",
    payload: { mode: "external", local: { models: NO_MODELS, build: "cpu" }, external: { url, ...(apiKey === "keep" ? {} : { apiKey }), models: { ...NO_MODELS, ...models } } },
  });
const test = (capability: string) => owner.inject({ method: "POST", url: "/api/v1/ai/test", payload: { capability } });
const ALL = { text: "chat-model", image: "vision-model", audio: "whisper-1", embed: "embed-model" };

async function conversationWith(files: { name: string; type: string; content: Buffer }[]) {
  const connection = (await owner.inject({ method: "POST", url: "/api/v1/connections", payload: { channel: "demo", name: "Demo" } })).json();
  await owner.inject({ method: "POST", url: `/api/v1/connections/${connection.id}/start` });
  const conversation = (await owner.inject({ method: "POST", url: "/api/v1/conversations/start", payload: { connectionId: connection.id, address: DEMO_ECHO.externalId } })).json();
  const ids: string[] = [];
  for (const [i, file] of files.entries()) {
    const body = multipartBody({ clientId: `ai-${i}` }, file);
    const sent = await owner.inject({ method: "POST", url: `/api/v1/conversations/${conversation.id}/messages/media`, payload: body.payload, headers: body.headers });
    expect(sent.statusCode).toBe(201);
    ids.push(sent.json().id);
  }
  return { conversationId: conversation.id as string, ids };
}

describe("ai settings", () => {
  it("starts off; every use answers AI_OFF", async () => {
    const settings = (await owner.inject({ url: "/api/v1/ai/settings" })).json();
    expect(settings).toMatchObject({ mode: "off", external: null, capabilities: { text: { available: false, reason: "off" } } });
    const res = await test("text");
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe("AI_OFF");
  });

  it("keeps the key sealed and never returns it; a new address never inherits it", async () => {
    const saved = await external(ALL);
    expect(saved.statusCode).toBe(200);
    expect(saved.json()).toMatchObject({ mode: "external", external: { url: stubUrl, hasKey: true, keyUnreadable: false }, capabilities: { text: { available: true, model: "chat-model" } } });
    expect(saved.body).not.toContain("sk-test-key");
    expect(aiSettingsSchema.parse(saved.json())).toEqual(saved.json());
    const [row] = (await ctx.pool.query<{ value: { external: { secret: string } } }>("select value from settings where key = 'ai'")).rows;
    expect(row!.value.external.secret).toMatch(/^v1:/);

    expect((await external(ALL, "keep")).json().external.hasKey).toBe(true);
    expect((await external(ALL, "keep", "http://127.0.0.1:1")).json().external.hasKey).toBe(false);
    expect((await external(ALL, null)).json().external.hasKey).toBe(false);
  });

  it("refuses a local model for a capability it does not have, and a public http address", async () => {
    const wrong = await owner.inject({
      method: "PUT",
      url: "/api/v1/ai/settings",
      payload: { mode: "local", local: { models: { ...NO_MODELS, audio: "embeddinggemma-2" }, build: "cpu" }, external: null },
    });
    expect(wrong.statusCode).toBe(400);
    expect(wrong.json().error.details.issues[0].path).toBe("local.models.audio");
    expect((await external(ALL, "k", "http://example.com")).statusCode).toBe(400);
  });
});

describe("ai in external mode", () => {
  it("chat, image, audio and embeddings go to the configured server with its key and model names", async () => {
    await external(ALL);
    const text = (await test("text")).json();
    expect(text).toMatchObject({ capability: "text", model: "chat-model", text: "A capital do Ceará é Fortaleza.", embedding: null });
    expect(aiTestResultSchema.parse(text)).toEqual(text);
    const chat = JSON.parse(seen[0]!.body.toString());
    expect(seen[0]).toMatchObject({ path: "/v1/chat/completions", auth: "Bearer sk-test-key" });
    expect(chat).toMatchObject({ model: "chat-model", stream: false, messages: [{ role: "user", content: "Qual é a capital do Ceará? Responda em uma frase." }] });

    await test("image");
    const image = JSON.parse(seen[1]!.body.toString());
    expect(image.model).toBe("vision-model");
    expect(image.messages[0].content[0]).toEqual({ type: "text", text: "Quais cores aparecem nesta imagem?" });
    expect(image.messages[0].content[1].image_url.url).toMatch(/^data:image\/png;base64,iVBORw0KGgo/);

    expect((await test("audio")).json().text).toBe("olá, tudo bem");
    expect(seen[2]).toMatchObject({ path: "/v1/audio/transcriptions" });
    expect(seen[2]!.type).toMatch(/^multipart\/form-data; boundary=/);
    const form = seen[2]!.body.toString("latin1");
    expect(form).toContain('name="file"; filename="audio.wav"');
    expect(form).toContain("RIFF");
    expect(form).toMatch(/name="model"\r\n\r\nwhisper-1/);

    const embed = (await test("embed")).json();
    expect(embed).toMatchObject({ capability: "embed", model: "embed-model", text: null, embedding: { dims: 2, similarity: 0.6 } });
    expect(JSON.parse(seen[3]!.body.toString())).toEqual({ model: "embed-model", input: ["O gato dorme no sofá.", "Um gato está dormindo no sofá."] });
  });

  it("a capability without a model name answers AI_CAPABILITY_UNAVAILABLE", async () => {
    await external({ text: "chat-model" });
    const res = await test("embed");
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toMatchObject({ code: "AI_CAPABILITY_UNAVAILABLE", details: { capability: "embed", reason: "not_configured" } });
    expect(seen).toEqual([]);
  });

  it.each([
    ["error", { reason: "refused", status: 500 }],
    ["redirect", { reason: "refused", status: 302 }],
    ["garbage", { reason: "contract" }],
    ["slow", { reason: "timeout" }],
  ] as const)("an engine answer that is %s is 502 AI_ENGINE_ERROR without its text", async (kind, details) => {
    AI_LIMITS.chatMs = 300;
    await external(ALL);
    behaviour = kind;
    const res = await test("text");
    expect(res.statusCode).toBe(502);
    expect(res.json().error).toMatchObject({ code: "AI_ENGINE_ERROR", details });
    expect(res.body).not.toContain("prompt");
  });

  it("an unreachable server is 502 unreachable", async () => {
    await external(ALL, "k", "http://127.0.0.1:9");
    expect((await test("text")).json().error.details).toEqual({ reason: "unreachable" });
  });

  it("a key sealed with another SECRET_KEY answers AI_KEY_UNREADABLE and is flagged in the settings", async () => {
    await external(ALL);
    await ctx.pool.query("update settings set value = jsonb_set(value, '{external,secret}', '\"v1:AAAA\"') where key = 'ai'");
    expect((await owner.inject({ url: "/api/v1/ai/settings" })).json().external).toMatchObject({ hasKey: true, keyUnreadable: true });
    expect((await test("text")).json().error.code).toBe("AI_KEY_UNREADABLE");
  });
});

describe("transcribe and describe a stored message", () => {
  const ogg = readFileSync(new URL("../../ai/fixtures/tone-1s.opus.ogg", import.meta.url));

  it("transcribes a voice note (Ogg/Opus decoded here into WAV), keeps the text with the file and announces the message", async () => {
    await external(ALL);
    const { conversationId, ids } = await conversationWith([{ name: "voz.ogg", type: "audio/ogg; codecs=opus", content: ogg }]);
    const res = await owner.inject({ method: "POST", url: `/api/v1/ai/transcribe/${conversationId}/${encodeURIComponent(ids[0]!)}` });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ text: "olá, tudo bem" });
    const form = seen.at(-1)!.body.toString("latin1");
    expect(form).toContain('filename="audio.wav"');
    expect(form).toContain("Content-Type: audio/wav");
    expect(events).toContainEqual({ type: "message", conversationId, id: ids[0] });
    const messages = (await owner.inject({ url: `/api/v1/conversations/${conversationId}/messages` })).json().items;
    expect(messages.find((m: { id: string }) => m.id === ids[0]).media.aiText).toBe("olá, tudo bem");
  });

  it("describes an image; the wrong kind, an unknown message and a malformed conversation are refused", async () => {
    await external(ALL);
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC", "base64");
    const { conversationId, ids } = await conversationWith([
      { name: "foto.png", type: "image/png", content: png },
      { name: "nota.wav", type: "audio/wav", content: Buffer.from("RIFF....WAVE") },
    ]);
    const described = await owner.inject({ method: "POST", url: `/api/v1/ai/describe/${conversationId}/${encodeURIComponent(ids[0]!)}` });
    expect(described.json()).toEqual({ text: "A capital do Ceará é Fortaleza." });
    expect(JSON.parse(seen.at(-1)!.body.toString()).messages[0].content[0].text).toBe("Descreva esta imagem em poucas frases.");

    const wrongKind = await owner.inject({ method: "POST", url: `/api/v1/ai/transcribe/${conversationId}/${encodeURIComponent(ids[0]!)}` });
    expect(wrongKind.statusCode).toBe(409);
    expect(wrongKind.json().error).toMatchObject({ code: "AI_MEDIA_NOT_SUITABLE", details: { reason: "kind" } });
    expect((await owner.inject({ method: "POST", url: `/api/v1/ai/describe/${conversationId}/nope` })).statusCode).toBe(404);
    expect((await owner.inject({ method: "POST", url: `/api/v1/ai/describe/not-a-uuid/${encodeURIComponent(ids[0]!)}` })).statusCode).toBe(404);
  });

  it("audio that needs ffmpeg answers AI_NEEDS_FFMPEG when there is none", async () => {
    await external(ALL);
    const { conversationId, ids } = await conversationWith([{ name: "nota.m4a", type: "audio/mp4", content: Buffer.from("not really m4a") }]);
    const path = process.env.PATH;
    process.env.PATH = join(ctx.dataDir, "empty-path");
    try {
      const res = await owner.inject({ method: "POST", url: `/api/v1/ai/transcribe/${conversationId}/${encodeURIComponent(ids[0]!)}` });
      expect(res.statusCode).toBe(409);
      expect(res.json().error.code).toBe("AI_NEEDS_FFMPEG");
    } finally {
      process.env.PATH = path;
    }
  });
});

describe("ai in local mode", () => {
  it("without an installed model each capability answers no_model", async () => {
    await owner.inject({ method: "PUT", url: "/api/v1/ai/settings", payload: { mode: "local", local: { models: NO_MODELS, build: "cpu" }, external: null } });
    const res = await test("text");
    expect(res.json().error).toMatchObject({ code: "AI_CAPABILITY_UNAVAILABLE", details: { capability: "text", reason: "no_model" } });
  });

  it.skipIf(process.platform !== "linux" || process.arch !== "x64")(
    "starts the installed runtime with the model on 127.0.0.1, uses its secret, and stops it when idle (linux-x64 only: the catalog path of this system)",
    async () => {
      // A fake llama-server: checks the flags and the key llama.cpp would, answers like it.
      const runtime = join(ctx.dataDir, "components/llama/b13171/llama-b13171");
      mkdirSync(runtime, { recursive: true });
      writeFileSync(
        join(runtime, "llama-server"),
        `#!/usr/bin/env node
const http = require("node:http");
const arg = (name) => process.argv[process.argv.indexOf(name) + 1];
const flags = process.argv.slice(2).join(" ");
http.createServer((req, res) => {
  if (req.url === "/health") return res.writeHead(200).end("{}");
  if (req.headers.authorization !== "Bearer " + process.env.LLAMA_API_KEY) return res.writeHead(401).end();
  res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ choices: [{ message: { content: flags } }] }));
}).listen(Number(arg("--port")), arg("--host"));
`,
      );
      chmodSync(join(runtime, "llama-server"), 0o755);
      mkdirSync(join(ctx.dataDir, "components/gemma-4-e2b/q4_0"), { recursive: true });
      AI_LIMITS.idleMs = 300;

      const settings = await owner.inject({ method: "PUT", url: "/api/v1/ai/settings", payload: { mode: "local", local: { models: NO_MODELS, build: "cpu" }, external: null } });
      expect(settings.json().capabilities).toMatchObject({ text: { available: true, model: "gemma-4-e2b" }, embed: { available: false, reason: "no_model" } });
      const res = await test("text");
      expect(res.statusCode).toBe(200);
      const flags: string = res.json().text;
      expect(flags).toContain(`-m ${join(ctx.dataDir, "components/gemma-4-e2b/q4_0/gemma-4-E2B-it-Q4_0.gguf")}`);
      expect(flags).toContain("--mmproj");
      expect(flags).toContain("--host 127.0.0.1 --port");
      expect(flags).toContain("-c 4096 -np 1 --reasoning off");
      expect(flags).not.toMatch(/api-key/);
      expect(res.json().model).toBe("gemma-4-e2b");

      const process = async () => (await owner.inject({ url: "/api/v1/components" })).json().items.find((i: { id: string }) => i.id === "gemma-4-e2b").process;
      expect((await process()).state).toBe("running");
      await vi.waitFor(async () => expect((await process()).state).toBe("stopped"), { timeout: 5_000 });
      expect(events).toContainEqual({ type: "component", id: "gemma-4-e2b" });
    },
  );
});
