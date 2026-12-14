// One request to an engine: llama-server and the external server speak the OpenAI API, whisper-server its own
// `/inference`. The engine's own error text never reaches an answer or a log: it can echo the prompt.
import { AppError } from "../lib/errors.js";

export type EngineErrorReason = "start_failed" | "exited" | "timeout" | "unreachable" | "refused" | "contract";

export function engineError(reason: EngineErrorReason, status?: number): AppError {
  return new AppError(502, "AI_ENGINE_ERROR", "The AI engine did not answer as expected", status === undefined ? { reason } : { reason, status });
}

export type Engine = {
  /** `http://127.0.0.1:<port>` of a local process, or the external server's origin. */
  base: string;
  /** Bearer token: the per-start secret of llama-server, the external key, or null. */
  token: string | null;
  /** A local process: a network failure means it ended. An external server: it is unreachable. */
  local: boolean;
};

export type EngineRequest = { path: string; json?: unknown; form?: FormData; ms: number; maxBytes: number };

export async function callEngine(engine: Engine, request: EngineRequest): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(`${engine.base}${request.path}`, {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(request.ms),
      headers: {
        ...(engine.token ? { authorization: `Bearer ${engine.token}` } : {}),
        ...(request.json !== undefined ? { "content-type": "application/json" } : {}),
      },
      body: request.form ?? JSON.stringify(request.json),
    });
  } catch (error) {
    if ((error as Error).name === "TimeoutError") throw engineError("timeout");
    throw engineError(engine.local ? "exited" : "unreachable");
  }
  const text = await readCapped(res, request.maxBytes, request.ms).catch((error: AppError) => {
    throw error instanceof AppError ? error : engineError(engine.local ? "exited" : "unreachable");
  });
  // A redirect is refused like any error status: the owner's audio and images go only to the configured address.
  if (res.status < 200 || res.status >= 300) throw engineError("refused", res.status);
  try {
    return JSON.parse(text);
  } catch {
    throw engineError("contract");
  }
}

async function readCapped(res: Response, maxBytes: number, ms: number): Promise<string> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  const deadline = Date.now() + ms;
  for (;;) {
    let next;
    try {
      next = await reader.read();
    } catch (error) {
      if (Date.now() >= deadline || (error as Error).name === "TimeoutError") throw engineError("timeout");
      throw error;
    }
    if (next.done) break;
    size += next.value.length;
    if (size > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw engineError("contract");
    }
    chunks.push(next.value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** `choices[0].message.content` of a chat completion. */
export function readChat(raw: unknown): string {
  const choice = isObject(raw) && Array.isArray(raw.choices) ? raw.choices[0] : undefined;
  const content = isObject(choice) && isObject(choice.message) ? choice.message.content : undefined;
  if (typeof content !== "string") throw engineError("contract");
  return content.trim();
}

/** `text` of a transcription (OpenAI and whisper-server alike). */
export function readText(raw: unknown): string {
  if (!isObject(raw) || typeof raw.text !== "string") throw engineError("contract");
  return raw.text.trim();
}

/** `data[].embedding` ordered by `index`, one vector per text, all of one length. */
export function readEmbeddings(raw: unknown, count: number): number[][] {
  const data = isObject(raw) && Array.isArray(raw.data) ? raw.data : null;
  if (!data || data.length !== count) throw engineError("contract");
  const rows = data.map((row) => (isObject(row) && typeof row.index === "number" && Array.isArray(row.embedding) ? { index: row.index, embedding: row.embedding } : null));
  if (rows.some((row) => !row || !row.embedding.length || row.embedding.some((v) => typeof v !== "number" || !Number.isFinite(v)))) throw engineError("contract");
  const sorted = (rows as { index: number; embedding: number[] }[]).sort((a, b) => a.index - b.index);
  if (sorted.some((row, i) => row.index !== i || row.embedding.length !== sorted[0]!.embedding.length)) throw engineError("contract");
  return sorted.map((row) => row.embedding);
}
