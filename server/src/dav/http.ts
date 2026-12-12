// One DAV request: the host rule before every hop, manual redirects, Basic auth, one deadline for the whole request
// and a byte cap on the streamed body. Errors carry only a stable code and the HTTP status: never a URL (iCloud's
// paths carry the account number), a body, the Apple ID or the password.
import type { IcloudFailureCode } from "@philotes/shared";
import { allowedUrl, type DavEndpoints, type DavProvider, ICLOUD_LIMITS } from "./providers.js";

export class DavError extends Error {
  constructor(
    readonly code: IcloudFailureCode,
    readonly status: number | null,
    method = "",
  ) {
    super(`${method || "DAV"} ${status ?? "-"} ${code}`);
    this.name = "DavError";
  }
}

/** Who talks to which provider. `deadlineAt` bounds every request made with it (the login test's 20 s). */
export type DavContext = {
  provider: DavProvider;
  davDev: DavEndpoints | null;
  fetch: typeof fetch;
  user: string;
  password: string;
  deadlineAt?: number;
};

export type DavResponse = { status: number; headers: Headers; body: string; url: string };

export type DavRequestOptions = {
  depth?: "0" | "1";
  body?: string;
  headers?: Record<string, string>;
  timeoutMs?: number;
  maxBytes?: number;
};

const REDIRECTS = new Set([301, 302, 307, 308]);
const NETWORK_CODES = new Set(["ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "ECONNRESET", "EHOSTUNREACH", "ENETUNREACH", "ETIMEDOUT", "EPIPE", "UND_ERR_SOCKET", "UND_ERR_CONNECT_TIMEOUT"]);
const TLS_CODE = /CERT|SSL|TLS|ALTNAME|SELF_SIGNED|UNABLE_TO_VERIFY|UNABLE_TO_GET_ISSUER/;

/** The cause chain's code (undici wraps the socket error in a TypeError). */
function causeCode(error: unknown): string {
  for (let e: unknown = error, depth = 0; e && typeof e === "object" && depth < 5; e = (e as { cause?: unknown }).cause, depth++) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === "string") return code;
  }
  return "";
}

function classify(error: unknown, deadline: AbortSignal): IcloudFailureCode {
  if (deadline.aborted || (error as { name?: string })?.name === "TimeoutError") return "TIMEOUT";
  const code = causeCode(error);
  if (TLS_CODE.test(code)) return "TLS_FAILED";
  if (NETWORK_CODES.has(code)) return "HOST_UNREACHABLE";
  return "UNKNOWN";
}

/** Reads the body through the stream, counting decoded bytes; past the cap the request is aborted. */
async function readCapped(response: Response, maxBytes: number, abort: AbortController, method: string): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      abort.abort();
      await reader.cancel().catch(() => undefined);
      throw new DavError("TOO_LARGE", response.status, method);
    }
    chunks.push(value);
  }
  return new TextDecoder("utf-8").decode(Buffer.concat(chunks));
}

/**
 * Sends one request and follows redirects by the rule. Answers 401 (AUTH_FAILED), 429 and 503 with Retry-After
 * (RATE_LIMITED) and other 5xx (SERVER_ERROR, but 507 is returned: it means "quota" or "cut") are thrown; every
 * other status is returned and the caller decides.
 */
export async function davRequest(ctx: DavContext, method: string, url: string, options: DavRequestOptions = {}): Promise<DavResponse> {
  let timeoutMs = options.timeoutMs ?? ICLOUD_LIMITS.requestMs;
  if (ctx.deadlineAt !== undefined) timeoutMs = Math.min(timeoutMs, ctx.deadlineAt - Date.now());
  if (timeoutMs <= 0) throw new DavError("TIMEOUT", null, method);
  const deadline = AbortSignal.timeout(timeoutMs);
  const abort = new AbortController();
  const signal = AbortSignal.any([deadline, abort.signal]);
  let current = url;
  try {
    for (let hop = 0; ; hop++) {
      // Before any byte, and before the Authorization header exists: the password goes only where the rule allows.
      if (!allowedUrl(ctx.provider, current, ctx.davDev)) throw new DavError("HOST_REFUSED", null, method);
      const headers: Record<string, string> = {
        authorization: `Basic ${Buffer.from(`${ctx.user}:${ctx.password}`, "utf8").toString("base64")}`,
        "user-agent": "Philotes",
        ...(options.depth ? { depth: options.depth } : {}),
        ...(options.body !== undefined && !options.headers?.["content-type"] ? { "content-type": 'application/xml; charset="utf-8"' } : {}),
        ...options.headers,
      };
      const response = await ctx.fetch(current, { method, headers, body: options.body, redirect: "manual", signal });
      if (REDIRECTS.has(response.status) || response.status === 303) {
        const location = response.headers.get("location");
        await response.body?.cancel().catch(() => undefined);
        if (response.status === 303 || !location || hop + 1 > ICLOUD_LIMITS.redirectsMax) throw new DavError("PROTOCOL", response.status, method);
        try {
          current = new URL(location, current).toString();
        } catch {
          throw new DavError("PROTOCOL", response.status, method);
        }
        continue;
      }
      const status = response.status;
      // The body of a refused answer is never read: closing it frees the connection now, not at the deadline.
      if (status === 401 || status === 429 || (status >= 500 && status !== 507)) await response.body?.cancel().catch(() => undefined);
      if (status === 401) throw new DavError("AUTH_FAILED", status, method);
      if (status === 429 || (status === 503 && response.headers.has("retry-after"))) throw new DavError("RATE_LIMITED", status, method);
      if (status >= 500 && status !== 507) throw new DavError("SERVER_ERROR", status, method);
      const body = await readCapped(response, options.maxBytes ?? ICLOUD_LIMITS.responseMaxBytes, abort, method);
      return { status, headers: response.headers, body, url: current };
    }
  } catch (error) {
    if (error instanceof DavError) throw error;
    throw new DavError(classify(error, deadline), null, method);
  }
}

/** A multistatus is expected: anything else is an error the caller can still tell apart by status. */
export function expectMultistatus(response: DavResponse, method: string): string {
  if (response.status === 207) return response.body;
  throw new DavError(response.status >= 500 ? "SERVER_ERROR" : "PROTOCOL", response.status, method);
}
