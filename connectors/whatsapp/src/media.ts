// Media in and out: inbound downloads guarded by an idle timeout, and the optional ffmpeg/ffprobe helpers for
// voice notes, video dimensions and image conversion. Without ffmpeg the connector still works; it only sends audio
// and images other than JPEG/PNG as documents.
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline, type Readable, Transform } from "node:stream";

/** Passes the download through, failing it when no byte arrives for `idleMs` (a stalled server never ends the stream). */
export function withIdleTimeout(source: Readable, idleMs: number): Readable {
  const fail = () => source.destroy(new Error("media download idle timeout"));
  const timer = setTimeout(fail, idleMs);
  const guard = new Transform({
    transform(chunk, _encoding, done) {
      timer.refresh();
      done(null, chunk);
    },
  });
  // pipeline forwards a source error (or the timeout) to the guard, so whoever reads it sees the failure.
  pipeline(source, guard, () => clearTimeout(timer));
  return guard;
}

export interface VideoInfo {
  width: number | null;
  height: number | null;
  durationMs: number | null;
}

export interface MediaTools {
  /** Dimensions (display orientation) and duration of a video; null when ffprobe is missing or fails. */
  probeVideo(path: string): Promise<VideoInfo | null>;
  /** Converts audio to an ogg/opus mono 16 kHz voice note; null when ffmpeg is missing. The caller removes the file. */
  toVoiceNote(path: string): Promise<string | null>;
  /** Converts a GIF to an mp4 that WhatsApp plays as a GIF; null when ffmpeg is missing or fails. The caller removes the file. */
  gifToVideo(path: string): Promise<string | null>;
  /** Converts an image to JPEG; null when ffmpeg is missing or fails (HEIC/AVIF need a recent ffmpeg). The caller removes the file. */
  toJpeg(path: string): Promise<string | null>;
}

const run = (command: string, args: string[]): Promise<string> =>
  new Promise((resolve, reject) => execFile(command, args, { timeout: 120_000, maxBuffer: 1024 * 1024 }, (error, stdout) => (error ? reject(error) : resolve(stdout))));

const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === "ENOENT";

export function systemMediaTools(log: { warn(obj: object, msg: string): void }): MediaTools {
  let warned = false;
  const warnMissing = (tool: string) => {
    if (warned) return;
    warned = true;
    log.warn({ tool }, "ffmpeg/ffprobe not found: voice notes and images other than JPEG/PNG go as documents, videos without dimensions");
  };
  /** Any failure means "send the original as a document", so nothing is lost; only the exit code is logged (no paths). */
  const convert = async (ext: string, args: (out: string) => string[]): Promise<string | null> => {
    const out = join(tmpdir(), `ph-conv-${randomUUID()}.${ext}`);
    try {
      await run("ffmpeg", args(out));
      return out;
    } catch (error) {
      await rm(out, { force: true });
      if (missing(error)) warnMissing("ffmpeg");
      else log.warn({ code: (error as NodeJS.ErrnoException).code }, "image not converted; sent as a document");
      return null;
    }
  };
  return {
    async probeVideo(path) {
      try {
        const out = await run("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height:stream_side_data=rotation:format=duration", "-of", "json", path]);
        const info = JSON.parse(out) as { streams?: Array<{ width?: number; height?: number; side_data_list?: Array<{ rotation?: number }> }>; format?: { duration?: string } };
        const stream = info.streams?.[0];
        const rotated = Math.abs(stream?.side_data_list?.find((s) => s.rotation != null)?.rotation ?? 0) % 180 === 90;
        const duration = Number(info.format?.duration);
        return {
          width: (rotated ? stream?.height : stream?.width) ?? null,
          height: (rotated ? stream?.width : stream?.height) ?? null,
          durationMs: Number.isFinite(duration) ? Math.round(duration * 1000) : null,
        };
      } catch (error) {
        if (missing(error)) warnMissing("ffprobe");
        return null;
      }
    },
    async toVoiceNote(path) {
      const out = join(tmpdir(), `ph-voice-${randomUUID()}.ogg`);
      try {
        // aresample keeps the timestamps continuous; without it some phones do not play the note.
        await run("ffmpeg", ["-y", "-v", "error", "-i", path, "-vn", "-af", "aresample=async=1:first_pts=0", "-ac", "1", "-ar", "16000", "-c:a", "libopus", "-b:a", "32k", out]);
        return out;
      } catch (error) {
        await rm(out, { force: true });
        if (missing(error)) {
          warnMissing("ffmpeg");
          return null;
        }
        throw error;
      }
    },
    // yuv420p and even dimensions: phones refuse other H.264 profiles.
    gifToVideo: (path) =>
      convert("mp4", (out) => ["-y", "-v", "error", "-i", path, "-an", "-movflags", "+faststart", "-pix_fmt", "yuv420p", "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2", "-c:v", "libx264", out]),
    toJpeg: (path) => convert("jpg", (out) => ["-y", "-v", "error", "-i", path, "-frames:v", "1", "-q:v", "2", out]),
  };
}
