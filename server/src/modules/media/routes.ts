// GET /media/:id: the only way a stored file leaves the server (session required like every /api route).
// Images, audio, video and PDF are shown inline with their type; anything else (html, svg, scripts...) is a
// download with a neutral type. Single byte ranges are supported for audio and video seeking.
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { mediaFiles } from "../../db/schema.js";
import { notFound } from "../../lib/errors.js";
import { readId } from "../../lib/ids.js";
import { isInlineType, mediaPath, mimeEssence } from "../../lib/media.js";

/** `bytes=a-b`, `bytes=a-` or `bytes=-n`; null for anything else (the whole file is sent), "unsatisfiable" past the end. */
function parseRange(header: string | undefined, size: number): { start: number; end: number } | "unsatisfiable" | null {
  const match = header ? /^bytes=(\d*)-(\d*)$/.exec(header.trim()) : null;
  if (!match || (!match[1] && !match[2])) return null;
  let start: number;
  let end: number;
  if (!match[1]) {
    start = Math.max(size - Number(match[2]), 0);
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  }
  if (start > end || start >= size) return "unsatisfiable";
  return { start, end };
}

export default async function mediaRoutes(app: FastifyInstance): Promise<void> {
  app.get("/media/:id", async (request, reply) => {
    const [file] = await app.db.select().from(mediaFiles).where(eq(mediaFiles.id, readId(request.params, "id", "Media")));
    if (!file || file.state !== "ready") throw notFound("Media");
    const path = mediaPath(app.media, file.path);
    const size = await stat(path).then(
      (s) => s.size,
      () => {
        throw notFound("Media");
      },
    );
    const inline = isInlineType(file.mime);
    const name = encodeURIComponent(file.name ?? "file");
    reply
      .header("content-type", inline ? mimeEssence(file.mime) : "application/octet-stream")
      .header("content-disposition", `${inline ? "inline" : "attachment"}; filename*=UTF-8''${name}`)
      .header("accept-ranges", "bytes");
    const range = parseRange(request.headers.range, size);
    if (range === "unsatisfiable") return reply.status(416).header("content-range", `bytes */${size}`).send();
    if (!range) return reply.header("content-length", size).send(createReadStream(path));
    return reply
      .status(206)
      .header("content-range", `bytes ${range.start}-${range.end}/${size}`)
      .header("content-length", range.end - range.start + 1)
      .send(createReadStream(path, range));
  });
}
