// One request to the iCloud bridge: the stored origin only, no redirect, one deadline for the whole request and a
// byte cap on the streamed body. A failure carries only a stable code and the HTTP status: never a URL, a body,
// the bridge's `detail`, the token or anything the owner typed.
import { appleBridgeUrlSchema } from "@philotes/shared";
import type { FastifyBaseLogger } from "fastify";

/**
 * The `X-Company-Id` Philotes sends. The bridge comes from a multi-company product: the first client to sign in
 * "owns" its Apple session and any other value is refused. Philotes always sends this one value.
 */
export const BRIDGE_OWNER_ID = "999999";

/** Times and sizes; one mutable object so tests can lower them. */
export const BRIDGE_LIMITS = {
  readMs: 15_000,
  signInMs: 45_000,
  codeMs: 30_000,
  noteWriteMs: 60_000,
  reminderWriteMs: 30_000,
  /** The most any answer may carry: a note's detail (its text plus its runs). Every other endpoint sets a smaller `maxBytes`. */
  responseMaxBytes: 32 * 1024 * 1024,
  /** Status, sign-in, sync, batch and write answers. */
  smallMaxBytes: 64 * 1024,
  /** Lists of lists and folders, and a page of notes. */
  listMaxBytes: 1024 * 1024,
  /** A page of reminders (each may carry up to 100,000 characters of notes). */
  pageMaxBytes: 8 * 1024 * 1024,
  /** A note's text, in UTF-16 units (the bridge's own limit); more is cut and shown as truncated. */
  noteTextMaxUnits: 300_000,
  errorBodyMaxBytes: 64 * 1024,
  pageSize: 50,
  liveSyncGapMs: 25_000,
  noteHtmlMaxRuns: 100_000,
  /** A Drive folder, Recents, Recently Deleted and storage: the bridge gives Apple 60 s for a folder, 30 s for the rest. */
  driveReadMs: 75_000,
  /** Drive writes: the bridge waits up to 10 s for its write turn, then cuts its own work at 50 s. */
  driveWriteMs: 70_000,
  /** A thumbnail: the bridge gives Apple 60 s and caps at 16 MiB. */
  thumbMs: 75_000,
  thumbMaxBytes: 16 * 1024 * 1024,
  fullMs: 120_000,
  fullMaxBytes: 64 * 1024 * 1024,
  /** A Drive download or a photo's original, the whole transfer (at least 1.2 MB/s for the largest). */
  downloadMs: 3_600_000,
  downloadMaxBytes: 4 * 1024 ** 3,
  /** An upload, from the request to the last byte sent (50 MB at 55 kB/s). */
  uploadBodyMs: 900_000,
  /** An upload: the longest time without a byte from the browser. */
  uploadStallMs: 60_000,
  /** An upload, from the last byte to the bridge's answer: the bridge gives Apple 70 s once the body is in. */
  uploadAnswerMs: 85_000,
};

/** Failures of the exchange itself, as opposed to an `error` code the bridge answered. */
export const TRANSPORT_CODES = ["network", "timeout", "too_large", "protocol", "outdated"] as const;
export type TransportCode = (typeof TRANSPORT_CODES)[number];

export class BridgeError extends Error {
  constructor(
    /** A transport code, or the bridge's own `error` code. */
    readonly code: string,
    readonly status: number | null,
    /** True for the transport codes: the bridge gave no usable answer (or an older bridge lacks the route). */
    readonly transport = false,
    /** A `network` failure that could have come after the request left (a reset); false for a refused connection, DNS and the like. */
    readonly sent = false,
  ) {
    super(`bridge ${status ?? "-"} ${code}`);
    this.name = "BridgeError";
  }
}

/** Fetch failures that happen before a byte of the request can have reached the bridge. */
const NOTHING_SENT = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "ENETUNREACH", "EHOSTUNREACH", "ERR_INVALID_URL", "UND_ERR_CONNECT_TIMEOUT"]);

/**
 * For a write: could the bridge have acted although this failed? A failure before the request could have arrived
 * (refused, DNS, the link) and a missing route (`outdated`) say "nothing was sent"; no answer in time, a reset, an
 * answer that cannot be trusted (a 2xx that cannot be read, a non-JSON error body) say "may have happened".
 * A redirect (never followed) is the bridge answering before acting.
 */
export function mayHaveActed(error: BridgeError): boolean {
  if (!error.transport || error.code === "outdated") return false;
  if (error.status !== null) return error.status < 300 || error.status >= 400;
  return error.code === "timeout" || (error.code === "network" && error.sent);
}

export type BridgeLink = { origin: string; token: string };

export type BridgeContext = BridgeLink & { fetch: typeof fetch; log: FastifyBaseLogger };

export type BridgeRequest = {
  method: "GET" | "POST" | "PATCH" | "DELETE";
  /** Built from constants and `encodeURIComponent` of validated ids only. */
  path: string;
  query?: Record<string, string | number | undefined>;
  body?: unknown;
  timeoutMs: number;
  /** Cap of this answer's body; absent means `responseMaxBytes`. */
  maxBytes?: number;
  /** A 2xx without a body counts as success (only `POST /sync`). */
  allowEmpty?: boolean;
};

const PATH_WORDS = new Set([
  ...["status", "login", "resend", "sms", "code", "logout", "sync", "notes", "folders", "move", "trash", "restore", "reminders", "lists", "batch"],
  ...["drive", "items", "recents", "storage", "download", "rename", "upload", "photos", "counts", "albums", "thumb", "full", "original"],
]);

/** The path as logs may show it: every segment that is not one of the bridge's words is an id. No query. */
export const logPath = (path: string) =>
  path
    .split("?")[0]!
    .split("/")
    .map((s) => (s === "" || PATH_WORDS.has(s) ? s : ":id"))
    .join("/");

const ERROR_CODE = /^[a-z][a-z0-9_]{0,63}$/;

/** Reads the body through the stream; past the cap, or when the deadline fires, the read stops. */
async function readCapped(response: Response, maxBytes: number, signal: AbortSignal): Promise<Buffer> {
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  // A fetch that ignores the signal for its body (a stub, a proxy) is still cut by the deadline.
  const stop = () => void reader.cancel().catch(() => undefined);
  signal.addEventListener("abort", stop, { once: true });
  try {
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (signal.aborted) throw new BridgeError("timeout", response.status, true);
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        stop();
        throw new BridgeError("too_large", response.status, true);
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks);
  } finally {
    signal.removeEventListener("abort", stop);
  }
}

function parseJson(bytes: Buffer): unknown {
  if (bytes.length === 0) return undefined;
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return null;
  }
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** The URL rule of the link, checked again before every request: the token and the Apple password travel there. */
export function linkAllowed(origin: string): boolean {
  const parsed = appleBridgeUrlSchema.safeParse(origin);
  if (!parsed.success) return false;
  try {
    return new URL(parsed.data).origin === origin;
  } catch {
    return false;
  }
}

type Opened = { response: Response; signal: AbortSignal; fail: (error: BridgeError) => never };

export type OpenRequest = {
  method: BridgeRequest["method"];
  path: string;
  query?: BridgeRequest["query"];
  /** Aborts the request and its body: the deadline, and for streams the browser going away. */
  signal: AbortSignal;
  headers?: Record<string, string>;
  body?: RequestInit["body"];
};

/**
 * Sends one request to the stored origin and returns the answer's head: never a redirect. Before any byte, and before
 * the token is put in a header, the address is checked against the link again. Shared by JSON calls and streams.
 */
export async function openRequest(ctx: BridgeContext, request: OpenRequest): Promise<Opened> {
  const { method, path } = request;
  const fail = (error: BridgeError): never => {
    ctx.log.warn({ method, path: logPath(path), status: error.status, code: error.code }, "bridge: request failed");
    throw error;
  };
  const url = new URL(path, ctx.origin);
  for (const [key, value] of Object.entries(request.query ?? {})) if (value !== undefined && value !== "") url.searchParams.set(key, String(value));
  if (!linkAllowed(ctx.origin) || url.origin !== ctx.origin || !path.startsWith("/")) return fail(new BridgeError("protocol", null, true));

  const headers: Record<string, string> = { authorization: `Bearer ${ctx.token}`, "x-company-id": BRIDGE_OWNER_ID, accept: "application/json", ...request.headers };
  let response: Response;
  try {
    response = await ctx.fetch(url.toString(), {
      method,
      headers,
      body: request.body,
      redirect: "manual",
      signal: request.signal,
      // A streamed body (an upload) is sent as it is read.
      ...(request.body instanceof ReadableStream ? { duplex: "half" } : {}),
    } as RequestInit);
  } catch (error) {
    // Only the kind: a fetch error message can quote the address.
    const code = (error as { cause?: { code?: unknown } } | null)?.cause?.code;
    return fail(new BridgeError(request.signal.aborted ? "timeout" : "network", null, true, !(typeof code === "string" && NOTHING_SENT.has(code))));
  }
  if (response.status >= 300 && response.status < 400) {
    await response.body?.cancel().catch(() => undefined);
    return fail(new BridgeError("protocol", response.status, true));
  }
  return { response, signal: request.signal, fail };
}

/** The error of a non-2xx answer: the bridge's own code when its (capped) body gives one, else a transport code. */
export async function answerError(opened: Opened): Promise<BridgeError> {
  const { response, signal } = opened;
  let parsed: unknown;
  try {
    parsed = parseJson(await readCapped(response, BRIDGE_LIMITS.errorBodyMaxBytes, signal));
  } catch (error) {
    return error instanceof BridgeError ? error : new BridgeError(signal.aborted ? "timeout" : "network", response.status, true);
  }
  const code = isObject(parsed) && typeof parsed.error === "string" && ERROR_CODE.test(parsed.error) ? parsed.error : null;
  if (code) return new BridgeError(code, response.status);
  // Without the bridge's error body, a 404 is a route an older bridge does not have.
  return new BridgeError(response.status === 404 ? "outdated" : "protocol", response.status, true);
}

/** Reads a 2xx JSON answer: an object without `error`, or an array; anything else is `protocol`. */
export async function answerJson(opened: Opened, maxBytes: number, allowEmpty = false): Promise<unknown> {
  const { response, signal, fail } = opened;
  let parsed: unknown;
  try {
    parsed = parseJson(await readCapped(response, Math.min(maxBytes, BRIDGE_LIMITS.responseMaxBytes), signal));
  } catch (error) {
    if (error instanceof BridgeError) return fail(error);
    return fail(new BridgeError(signal.aborted ? "timeout" : "network", response.status, true));
  }
  if (Array.isArray(parsed)) return parsed;
  if (isObject(parsed) && !("error" in parsed)) return parsed;
  if (parsed === undefined && allowEmpty) return null;
  // A 2xx carrying `error`, an empty or non-JSON body: not an answer of the contract.
  return fail(new BridgeError("protocol", response.status, true));
}

/**
 * Sends one request. Success is a 2xx with a JSON object (without `error`) or array; anything else throws a
 * BridgeError: the bridge's own code when it gave one, else a transport code.
 */
export async function bridgeCall(ctx: BridgeContext, request: BridgeRequest): Promise<unknown> {
  const opened = await openRequest(ctx, {
    method: request.method,
    path: request.path,
    query: request.query,
    // One deadline for the whole request, body included.
    signal: AbortSignal.timeout(request.timeoutMs),
    ...(request.body !== undefined ? { headers: { "content-type": "application/json" }, body: JSON.stringify(request.body) } : {}),
  });
  const { status } = opened.response;
  if (status < 200 || status >= 300) return opened.fail(await answerError(opened));
  return answerJson(opened, request.maxBytes ?? BRIDGE_LIMITS.responseMaxBytes, request.allowEmpty);
}
