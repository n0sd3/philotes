// What the browser gets of a file or an image from the bridge. Philotes decides it, never the bridge: only image
// types of its own list are inline, each sent as Philotes' own text; everything else is a neutral download with a
// name Philotes cleans. Every byte answer forbids scripts and sniffing.
import { APPLE_INLINE_IMAGE_TYPES } from "@philotes/shared";
import type { FastifyReply } from "fastify";
import { BridgeError } from "../../bridge/client.js";
import { contractError, type NotFoundKind, toAppError } from "../../bridge/errors.js";
import type { BridgeStreamAnswer } from "../../bridge/stream.js";
import { AppError } from "../../lib/errors.js";
import { mimeEssence } from "../../lib/media.js";
import { streamTo } from "../../lib/stream.js";
import { attachmentHeaders } from "../../mail/messageView.js";

export const BYTE_HEADERS = {
  "x-content-type-options": "nosniff",
  "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
};

/** Philotes' own text for an allowed image type, or null (SVG, HTML, anything unknown or missing). */
export function inlineType(contentType: string | null): string | null {
  const essence = mimeEssence(contentType ?? "");
  return APPLE_INLINE_IMAGE_TYPES.find((type) => type === essence) ?? null;
}

/** The name in the bridge's `Content-Disposition`: `filename*=UTF-8''…` (strict UTF-8), else the quoted ASCII `filename`. Not yet cleaned. */
export function bridgeFileName(disposition: string | null): string | null {
  if (!disposition) return null;
  const star = /(?:^|;)\s*filename\*\s*=\s*UTF-8''([^;\s]{1,1024})\s*(?:;|$)/i.exec(disposition);
  if (star) {
    try {
      return decodeURIComponent(star[1]!);
    } catch {
      // Not UTF-8: the ASCII form, if any.
    }
  }
  return /(?:^|;)\s*filename\s*=\s*"([\x20-\x21\x23-\x7e]{1,1024})"/i.exec(disposition)?.[1] ?? null;
}

/** Headers of a download: always `application/octet-stream` and an attachment, whatever the bridge said. */
export const downloadHeaders = (answer: BridgeStreamAnswer) => attachmentHeaders(bridgeFileName(answer.disposition) ?? "", "application/octet-stream");

/** Headers of an inline image, or a refusal before the first byte when the type is not on the list. */
export async function inlineHeaders(answer: BridgeStreamAnswer, reply: FastifyReply): Promise<Record<string, string>> {
  const type = inlineType(answer.contentType);
  if (type === null) {
    answer.body.destroy();
    reply.log.warn({ code: "contract" }, "bridge: image type refused");
    throw contractError();
  }
  return { "content-type": type, "content-disposition": "inline" };
}

/** Aborts when the browser goes away before the answer is complete. */
export function browserGone(reply: FastifyReply): AbortSignal {
  const gone = new AbortController();
  reply.raw.once("close", () => {
    if (!reply.raw.writableFinished) gone.abort();
  });
  return gone.signal;
}

/**
 * Streams the bridge's body to the browser. Before the first byte a failure is an ordinary error; after it (the cap,
 * the deadline, the bridge's stream failing, a count other than the declared length) the socket is destroyed, so the
 * browser sees a failed transfer, never a short file that looks complete.
 */
export async function serveBytes(reply: FastifyReply, answer: BridgeStreamAnswer, headers: Record<string, string>, what: NotFoundKind): Promise<FastifyReply> {
  const length = answer.contentLength;
  try {
    await streamTo(reply, answer.body, { ...headers, ...BYTE_HEADERS, ...(length !== null ? { "content-length": String(length) } : {}) }, {
      maxBytes: answer.maxBytes,
      tooLarge: () => new BridgeError("too_large", 200, true),
      deadline: answer.signal,
      expectedLength: length ?? undefined,
    });
  } catch (error) {
    reply.log.warn({ code: error instanceof BridgeError ? error.code : answer.signal.aborted ? "timeout" : "stream" }, "bridge: transfer failed");
    if (reply.sent || reply.raw.headersSent) {
      reply.raw.destroy();
      return reply;
    }
    if (error instanceof AppError) throw error;
    throw toAppError(error instanceof BridgeError ? error : new BridgeError(answer.signal.aborted ? "timeout" : "network", 200, true), what);
  }
  return reply;
}
