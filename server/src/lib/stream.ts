// Byte streams that pass through the server without being held whole: a counting cap, and the one way a stream is
// answered to the browser (nothing sent before the first byte, the socket cut on any failure after it).
import type { FastifyReply } from "fastify";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

/** The stream ended with a count other than the one announced: never passed on as a complete file. */
export class StreamLengthError extends Error {
  constructor() {
    super("stream length differs from the announced one");
    this.name = "StreamLengthError";
  }
}

/** Passes bytes until the cap and fails past it (the announced size is not trusted); with `expected`, any other count fails. */
export class ByteCap extends Transform {
  size = 0;
  constructor(
    private readonly max: number,
    private readonly tooLarge: (max: number) => Error,
    private readonly expected?: number,
  ) {
    super();
  }
  override _transform(chunk: Buffer, _encoding: BufferEncoding, done: (error?: Error | null, data?: Buffer) => void) {
    this.size += chunk.length;
    if (this.size > this.max) done(this.tooLarge(this.max));
    else if (this.expected !== undefined && this.size > this.expected) done(new StreamLengthError());
    else done(null, chunk);
  }
  override _flush(done: (error?: Error | null) => void) {
    done(this.expected !== undefined && this.size !== this.expected ? new StreamLengthError() : null);
  }
}

export type StreamToOptions = {
  maxBytes: number;
  tooLarge: (max: number) => Error;
  /** Aborts the whole transfer (its deadline): the source is destroyed with the signal's reason. */
  deadline?: AbortSignal;
  /** The announced length: a different count fails instead of ending as a short "complete" file. */
  expectedLength?: number;
};

type Source = NodeJS.ReadableStream & { destroy(error?: Error): void };

/** Sends the stream through the byte cap and resolves when the response is finished or the client went away. */
export async function streamTo(reply: FastifyReply, content: Source, headers: Record<string, string>, options: StreamToOptions): Promise<void> {
  const cap = new ByteCap(options.maxBytes, options.tooLarge, options.expectedLength);
  const stop = () => content.destroy(options.deadline?.reason instanceof Error ? options.deadline.reason : new Error("deadline"));
  if (options.deadline?.aborted) stop();
  options.deadline?.addEventListener("abort", stop, { once: true });
  // Whichever comes first: a finished response, or a client that went away.
  const closed = new Promise<void>((resolve) => {
    reply.raw.once("finish", () => resolve());
    reply.raw.once("close", () => resolve());
  });
  const piped = pipeline(content, cap);
  piped.catch(() => undefined);
  try {
    // Nothing is sent before the first byte (or the end) is in hand: an error until then is still an HTTP error the
    // caller can answer, not a cut connection.
    await new Promise<void>((resolve, reject) => {
      cap.once("readable", resolve);
      cap.once("error", reject);
    }).catch(async (error) => {
      await piped.catch(() => undefined);
      throw error;
    });
    reply.headers(headers);
    void reply.send(cap);
    try {
      await piped;
    } catch (error) {
      // After the first byte the status is gone: cutting the connection is the only way to say it failed.
      content.destroy();
      reply.raw.destroy();
      throw error;
    } finally {
      await closed;
    }
  } finally {
    options.deadline?.removeEventListener("abort", stop);
  }
}
