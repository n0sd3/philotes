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
  ) {
    super(`bridge ${status ?? "-"} ${code}`);
    this.name = "BridgeError";
  }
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

const PATH_WORDS = new Set(["status", "login", "resend", "sms", "code", "logout", "sync", "notes", "folders", "move", "trash", "restore", "reminders", "lists", "batch"]);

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

/**
 * Sends one request. Success is a 2xx with a JSON object (without `error`) or array; anything else throws a
 * BridgeError: the bridge's own code when it gave one, else a transport code.
 */
export async function bridgeCall(ctx: BridgeContext, request: BridgeRequest): Promise<unknown> {
  const { method, path } = request;
  const fail = (error: BridgeError): never => {
    ctx.log.warn({ method, path: logPath(path), status: error.status, code: error.code }, "bridge: request failed");
    throw error;
  };
  const url = new URL(path, ctx.origin);
  for (const [key, value] of Object.entries(request.query ?? {})) if (value !== undefined && value !== "") url.searchParams.set(key, String(value));
  // Before any byte, and before the token is put in a header.
  if (!linkAllowed(ctx.origin) || url.origin !== ctx.origin || !path.startsWith("/")) return fail(new BridgeError("protocol", null, true));

  const deadline = AbortSignal.timeout(request.timeoutMs);
  const headers: Record<string, string> = {
    authorization: `Bearer ${ctx.token}`,
    "x-company-id": BRIDGE_OWNER_ID,
    accept: "application/json",
    ...(request.body !== undefined ? { "content-type": "application/json" } : {}),
  };
  let response: Response;
  try {
    response = await ctx.fetch(url.toString(), {
      method,
      headers,
      body: request.body !== undefined ? JSON.stringify(request.body) : undefined,
      redirect: "manual",
      signal: deadline,
    });
  } catch {
    // Only the kind: a fetch error message can quote the address.
    return fail(new BridgeError(deadline.aborted ? "timeout" : "network", null, true));
  }

  const { status } = response;
  if (status >= 300 && status < 400) {
    await response.body?.cancel().catch(() => undefined);
    return fail(new BridgeError("protocol", status, true));
  }
  const ok = status >= 200 && status < 300;
  let parsed: unknown;
  try {
    parsed = parseJson(await readCapped(response, ok ? Math.min(request.maxBytes ?? BRIDGE_LIMITS.responseMaxBytes, BRIDGE_LIMITS.responseMaxBytes) : BRIDGE_LIMITS.errorBodyMaxBytes, deadline));
  } catch (error) {
    if (error instanceof BridgeError) return fail(error);
    return fail(new BridgeError(deadline.aborted ? "timeout" : "network", status, true));
  }

  if (ok) {
    if (Array.isArray(parsed)) return parsed;
    if (isObject(parsed) && !("error" in parsed)) return parsed;
    if (parsed === undefined && request.allowEmpty) return null;
    // A 2xx carrying `error`, an empty or non-JSON body: not an answer of the contract.
    return fail(new BridgeError("protocol", status, true));
  }
  const code = isObject(parsed) && typeof parsed.error === "string" && ERROR_CODE.test(parsed.error) ? parsed.error : null;
  if (code) return fail(new BridgeError(code, status));
  // Without the bridge's error body, a 404 is a route an older bridge does not have.
  return fail(new BridgeError(status === 404 ? "outdated" : "protocol", status, true));
}
