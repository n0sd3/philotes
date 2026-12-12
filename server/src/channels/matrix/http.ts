// HTTP to the homeserver and to the bridges' provisioning API. Errors never carry a request or response body, a
// concrete path (it holds user and room ids), a token or a secret: only the method, the path template, the status
// and the errcode.
import { createHmac, hkdfSync } from "node:crypto";
import type { MatrixConfig } from "../../config.js";
import { MATRIX_LIMITS, type Network } from "./networks.js";

export type Transport = "network" | "timeout";

export class MatrixHttpError extends Error {
  constructor(
    readonly method: string,
    readonly template: string,
    readonly status: number | null,
    readonly errcode: string | null,
    readonly transport: Transport | null = null,
  ) {
    super([method, template, status ?? transport, errcode].filter((part) => part !== null).join(" "));
    this.name = "MatrixHttpError";
  }
}

const PG_INFRA_CODES = new Set(["57P01", "57P02", "57P03", "ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "EPIPE", "ENOTFOUND", "EAI_AGAIN"]);

/**
 * Failures that say nothing about the event being handled: network, timeouts, 5xx and 429, the database being
 * unreachable, the server shutting down. They hold the cursor and never count toward the dead letter.
 */
export function isInfraFailure(error: unknown): boolean {
  for (let e: unknown = error; e instanceof Error; e = e.cause) {
    if (e instanceof MatrixHttpError) return e.transport !== null || (e.status !== null && (e.status >= 500 || e.status === 429));
    if (e.name === "AbortError" || e.name === "TimeoutError") return true;
    if (e.message === "The server is shutting down") return true;
    const code = (e as { code?: unknown }).code;
    if (typeof code === "string" && (code.startsWith("08") || PG_INFRA_CODES.has(code))) return true;
  }
  return false;
}

/** The homeserver no longer accepts the access token. */
export const isTokenRefused = (error: unknown): boolean =>
  error instanceof MatrixHttpError && (error.status === 401 || error.errcode === "M_UNKNOWN_TOKEN" || error.errcode === "M_MISSING_TOKEN");

export type HttpRequest = {
  base: string;
  method?: string;
  /** Path template; `{name}` is replaced by the encoded `params.name`. The template is what errors show. */
  path: string;
  params?: Record<string, string>;
  query?: Record<string, string | undefined>;
  token?: string;
  body?: unknown;
  headers?: Record<string, string>;
  timeoutMs?: number;
  signal?: AbortSignal;
};

/** Matrix error codes are upper case (M_FORBIDDEN, FI.MAU.…): anything else may be echoed input and is not kept. */
export const ERRCODE = /^[A-Z][A-Z0-9_.]{0,79}$/;

export function urlOf(req: HttpRequest): string {
  const path = req.path.replace(/\{(\w+)\}/g, (_m, name: string) => encodeURIComponent(req.params?.[name] ?? ""));
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(req.query ?? {})) if (value !== undefined) query.set(key, value);
  const search = query.size ? `?${query.toString()}` : "";
  return `${req.base}${path}${search}`;
}

/** The raw response of a successful request (status 2xx); anything else throws MatrixHttpError. */
export async function fetchOk(req: HttpRequest): Promise<Response> {
  const method = req.method ?? "GET";
  const timeout = AbortSignal.timeout(req.timeoutMs ?? MATRIX_LIMITS.actionMs);
  const signal = req.signal ? AbortSignal.any([timeout, req.signal]) : timeout;
  const isBinary = req.body instanceof Uint8Array;
  let res: Response;
  try {
    res = await fetch(urlOf(req), {
      method,
      headers: {
        ...(req.token && { authorization: `Bearer ${req.token}` }),
        ...(req.body !== undefined && !isBinary && { "content-type": "application/json" }),
        ...req.headers,
      },
      body: req.body === undefined ? undefined : isBinary ? (req.body as Uint8Array) : JSON.stringify(req.body),
      signal,
    });
  } catch {
    // Stopped by us: the caller is going away, not the network.
    if (req.signal?.aborted) throw req.signal.reason instanceof Error ? req.signal.reason : new DOMException("Aborted", "AbortError");
    throw new MatrixHttpError(method, req.path, null, null, timeout.aborted ? "timeout" : "network");
  }
  if (res.ok) return res;
  let errcode: string | null = null;
  try {
    const body = (await res.json()) as { errcode?: unknown };
    if (typeof body?.errcode === "string" && ERRCODE.test(body.errcode)) errcode = body.errcode;
  } catch {
    // Not JSON: the status is enough.
  }
  throw new MatrixHttpError(method, req.path, res.status, errcode);
}

export async function request<T>(req: HttpRequest): Promise<T> {
  const res = await fetchOk(req);
  try {
    return (await res.json()) as T;
  } catch {
    throw new MatrixHttpError(req.method ?? "GET", req.path, res.status, "BAD_JSON");
  }
}

// ---- The Matrix account of a connection (docs/ARCHITECTURE.md, "The Matrix account of a connection") ----

export const DEVICE_ID = "PHILOTES";

export const localpartOf = (connectionId: string) => `philotes_${connectionId.replace(/-/g, "").toLowerCase()}`;

export const userIdOf = (connectionId: string, serverName: string) => `@${localpartOf(connectionId)}:${serverName}`;

/** Derived from SECRET_KEY, so a crash or a cleared secret is recoverable without stored state. */
export const passwordOf = (secretKey: string, connectionId: string) =>
  Buffer.from(hkdfSync("sha256", secretKey, "", `philotes-matrix-password-v1:${connectionId}`, 32)).toString("hex");

type Account = { matrix: MatrixConfig; connectionId: string; secretKey: string; signal?: AbortSignal };

export async function passwordLogin({ matrix, connectionId, secretKey, signal }: Account): Promise<string> {
  const res = await request<{ access_token?: string }>({
    base: matrix.homeserverUrl,
    method: "POST",
    path: "/_matrix/client/v3/login",
    body: {
      type: "m.login.password",
      identifier: { type: "m.id.user", user: localpartOf(connectionId) },
      password: passwordOf(secretKey, connectionId),
      device_id: DEVICE_ID,
      initial_device_display_name: "Philotes",
    },
    signal,
  });
  if (!res.access_token) throw new MatrixHttpError("POST", "/_matrix/client/v3/login", 200, "NO_TOKEN");
  return res.access_token;
}

/**
 * Registers the account with the shared-secret API, then logs in with the password so every token belongs to the
 * same device (transaction ids are deduplicated per device). An account that already exists only logs in.
 */
export async function registerOrLogin(account: Account): Promise<string> {
  const { matrix, connectionId, secretKey, signal } = account;
  const path = "/_synapse/admin/v1/register";
  const { nonce } = await request<{ nonce: string }>({ base: matrix.homeserverUrl, path, signal });
  const username = localpartOf(connectionId);
  const password = passwordOf(secretKey, connectionId);
  const mac = createHmac("sha1", matrix.registrationSecret).update(`${nonce}\0${username}\0${password}\0notadmin`).digest("hex");
  try {
    const registered = await request<{ access_token?: string }>({
      base: matrix.homeserverUrl,
      method: "POST",
      path,
      body: { nonce, username, password, admin: false, mac },
      signal,
    });
    // The registration's own token belongs to a random device: drop it.
    if (registered.access_token) await logoutToken(matrix, registered.access_token).catch(() => undefined);
  } catch (error) {
    if (!(error instanceof MatrixHttpError && error.errcode === "M_USER_IN_USE")) throw error;
  }
  return passwordLogin(account);
}

export const logoutToken = (matrix: MatrixConfig, token: string) =>
  request({ base: matrix.homeserverUrl, method: "POST", path: "/_matrix/client/v3/logout", token, body: {} });

// ---- Provisioning API of the bridges ----

export type Provisioning = { matrix: MatrixConfig; network: Network; userId: string };

/** A call to the network's bridge on behalf of `userId`; URL and secret come only from the environment. */
export function provision<T>(
  { matrix, network, userId }: Provisioning,
  req: Omit<HttpRequest, "base" | "token"> & { query?: Record<string, string | undefined> },
): Promise<T> {
  return request<T>({
    timeoutMs: MATRIX_LIMITS.provisionMs,
    ...req,
    base: `${matrix.provisioningUrls[network.channel]}/_matrix/provision/${network.api}`,
    token: matrix.provisioningSecret,
    query: { ...req.query, user_id: userId },
  });
}
