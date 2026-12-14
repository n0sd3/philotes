// Bytes through the bridge, never held whole: a GET whose body is handed on as a stream (thumbnails, full images,
// downloads) and a POST whose body is the browser's upload as it arrives. Every failure before the first byte is an
// ordinary error; what happens after it is the caller's (lib/stream.ts cuts the connection).
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import { StreamLengthError } from "../lib/stream.js";
import { answerError, answerJson, BRIDGE_LIMITS, type BridgeContext, BridgeError, logPath, openRequest } from "./client.js";
import { contractError, unconfirmed } from "./errors.js";

export type BridgeStreamRequest = {
  path: string;
  query?: Record<string, string | undefined>;
  /** The whole transfer, body included. */
  timeoutMs: number;
  maxBytes: number;
  /** The browser went away: the request to the bridge stops. */
  cancel: AbortSignal;
};

export type BridgeStreamAnswer = {
  /** The bridge's type, as it said it; the caller decides what the browser gets. */
  contentType: string | null;
  /** A valid decimal length within the cap, else null. */
  contentLength: number | null;
  disposition: string | null;
  body: Readable;
  /** The cap the body is held to while it passes. */
  maxBytes: number;
  /** Aborts with the deadline or when the browser goes away; the caller ends the transfer with it. */
  signal: AbortSignal;
};

const LENGTH = /^\d{1,15}$/;

/** GET of a byte route. The answer's head is checked before anything is passed on: status, encoding and declared length. */
export async function bridgeStream(ctx: BridgeContext, request: BridgeStreamRequest): Promise<BridgeStreamAnswer> {
  const signal = AbortSignal.any([AbortSignal.timeout(request.timeoutMs), request.cancel]);
  // No Range is ever sent; identity, so the bytes counted are the bytes Apple stored.
  const opened = await openRequest(ctx, { method: "GET", path: request.path, query: request.query, signal, headers: { accept: "*/*", "accept-encoding": "identity" } });
  const { response, fail } = opened;
  if (response.status < 200 || response.status >= 300) return fail(await answerError(opened));
  const outside = async () => {
    await response.body?.cancel().catch(() => undefined);
    ctx.log.warn({ method: "GET", path: logPath(request.path), status: response.status, code: "contract" }, "bridge: request failed");
    throw contractError();
  };
  const encoding = response.headers.get("content-encoding");
  // A 206 (or any other 2xx) answers a Range Philotes never sends; a coded body would not count as the file.
  if (response.status !== 200 || !response.body || (encoding !== null && encoding.trim().toLowerCase() !== "identity")) return outside();
  const declared = response.headers.get("content-length");
  const length = declared !== null && LENGTH.test(declared.trim()) ? Number(declared.trim()) : null;
  if (length !== null && length > request.maxBytes) {
    await response.body.cancel().catch(() => undefined);
    return fail(new BridgeError("too_large", response.status, true));
  }
  return {
    contentType: response.headers.get("content-type"),
    contentLength: length,
    disposition: response.headers.get("content-disposition"),
    body: Readable.fromWeb(response.body as WebReadableStream<Uint8Array>),
    maxBytes: request.maxBytes,
    signal,
  };
}

export type BridgeUploadRequest = {
  path: string;
  query: Record<string, string>;
  /** The browser's body, read as it arrives. */
  source: Readable;
  /** Its announced length, already checked against the cap. */
  length: number;
};

/**
 * POST of an upload: the browser's bytes go on to the bridge as they arrive, with the same length. Until the last
 * byte has left, any cut (the browser, a stall, the body's deadline) aborts the request, so the bridge receives a short
 * body and stores nothing: 502 timeout. After it, no answer in time means the file may be there: 504 unconfirmed.
 */
export async function bridgeUpload(ctx: BridgeContext, request: BridgeUploadRequest): Promise<unknown> {
  const control = new AbortController();
  let phase: "body" | "answer" = "body";
  let sent = 0;
  const cut = () => control.abort(new BridgeError("timeout", null, true));
  const bodyTimer = setTimeout(cut, BRIDGE_LIMITS.uploadBodyMs);
  let stallTimer = setTimeout(cut, BRIDGE_LIMITS.uploadStallMs);
  let answerTimer: NodeJS.Timeout | undefined;
  const counter = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      sent += chunk.length;
      if (sent > request.length) return done(new StreamLengthError());
      clearTimeout(stallTimer);
      stallTimer = setTimeout(cut, BRIDGE_LIMITS.uploadStallMs);
      done(null, chunk);
    },
    flush(done) {
      if (sent !== request.length) return done(new StreamLengthError());
      // The last byte is handed on: from here a cut may come after the bridge stored the file.
      phase = "answer";
      clearTimeout(bodyTimer);
      clearTimeout(stallTimer);
      answerTimer = setTimeout(cut, BRIDGE_LIMITS.uploadAnswerMs);
      done();
    },
  });
  pipeline(request.source, counter).catch(() => {
    // The browser went away, or sent another length: the bridge must see a short body.
    if (phase === "body") control.abort(new BridgeError("timeout", null, true));
  });
  const settle = (error: unknown): never => {
    if (error instanceof BridgeError && error.transport && phase === "answer") throw unconfirmed();
    throw error;
  };
  try {
    const opened = await openRequest(ctx, {
      method: "POST",
      path: request.path,
      query: request.query,
      signal: control.signal,
      headers: { "content-type": "application/octet-stream", "content-length": String(request.length) },
      body: Readable.toWeb(counter) as unknown as ReadableStream<Uint8Array>,
    }).catch(settle);
    const { status } = opened.response;
    if (status < 200 || status >= 300) {
      const error = await answerError(opened);
      // After the last byte an untrustworthy answer (a proxy's own page, a cut) means the file may be there.
      if (error.code !== "outdated") {
        try {
          opened.fail(error);
        } catch (failed) {
          settle(failed);
        }
      }
      return opened.fail(error);
    }
    return await answerJson(opened, BRIDGE_LIMITS.smallMaxBytes).catch(settle);
  } finally {
    clearTimeout(bodyTimer);
    clearTimeout(stallTimer);
    clearTimeout(answerTimer);
    // An early answer (a refusal before the whole body) stops the rest of the upload.
    if (phase === "body") {
      control.abort();
      counter.destroy();
    }
  }
}
