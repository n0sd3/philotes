// What the engines are given: wav, mp3 and flac as they are (llama.cpp and whisper.cpp decode those), Ogg/Opus
// decoded here, anything else converted by ffmpeg (the installed component is first on PATH, else the system's).
// Images: jpeg, png, gif and bmp as they are, others turned into a png by ffmpeg.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AppError } from "../lib/errors.js";
import { mimeEssence } from "../lib/media.js";
import { isOggOpus, oggOpusToWav } from "./ogg.js";

export type Prepared = { bytes: Buffer; mime: string; ext: string };

const AS_IS_AUDIO: Record<string, string> = {
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/wave": "wav",
  "audio/vnd.wave": "wav",
  "audio/mpeg": "mp3",
  "audio/mp3": "mp3",
  "audio/flac": "flac",
  "audio/x-flac": "flac",
};
const MIME_OF: Record<string, string> = { wav: "audio/wav", mp3: "audio/mpeg", flac: "audio/flac" };
const OGG_TYPES = new Set(["audio/ogg", "audio/opus", "application/ogg"]);
const AS_IS_IMAGE = new Set(["image/jpeg", "image/png", "image/gif", "image/bmp"]);

export const unreadable = () => new AppError(409, "AI_MEDIA_NOT_SUITABLE", "The file could not be read", { reason: "unreadable" });

// shortcut: a conversion gets 2 minutes; long recordings are capped by `audioMaxBytes` first. Upgrade if longer files come.
const FFMPEG_MS = 120_000;

export async function prepareAudio(bytes: Buffer, mime: string): Promise<Prepared> {
  const type = mimeEssence(mime);
  const ext = AS_IS_AUDIO[type];
  if (ext) return { bytes, mime: MIME_OF[ext]!, ext };
  // Ogg Vorbis (or a broken Ogg with no Opus header) is left to ffmpeg.
  if ((OGG_TYPES.has(type) || bytes.toString("latin1", 0, 4) === "OggS") && isOggOpus(bytes)) {
    try {
      return { bytes: await oggOpusToWav(bytes), mime: "audio/wav", ext: "wav" };
    } catch {
      throw unreadable();
    }
  }
  return { bytes: await convert(bytes, ["-vn", "-ac", "1", "-ar", "16000", "-f", "wav"], "wav"), mime: "audio/wav", ext: "wav" };
}

export async function prepareImage(bytes: Buffer, mime: string): Promise<Prepared> {
  const type = mimeEssence(mime);
  if (AS_IS_IMAGE.has(type)) return { bytes, mime: type, ext: type.slice("image/".length) };
  return { bytes: await convert(bytes, ["-frames:v", "1"], "png"), mime: "image/png", ext: "png" };
}

async function convert(bytes: Buffer, outputArgs: string[], ext: string): Promise<Buffer> {
  const base = join(tmpdir(), `philotes-ai-${randomBytes(8).toString("hex")}`);
  const input = `${base}.in`;
  const output = `${base}.${ext}`;
  await writeFile(input, bytes, { mode: 0o600 });
  try {
    const code = await new Promise<number | "missing">((resolve) => {
      const child = spawn("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-i", input, ...outputArgs, output], { stdio: "ignore", windowsHide: true, timeout: FFMPEG_MS });
      child.on("error", (error: NodeJS.ErrnoException) => resolve(error.code === "ENOENT" ? "missing" : 1));
      child.on("close", (status) => resolve(status ?? 1));
    });
    if (code === "missing") throw new AppError(409, "AI_NEEDS_FFMPEG", "Converting this file needs ffmpeg");
    if (code !== 0) throw unreadable();
    return await readFile(output);
  } finally {
    await rm(input, { force: true });
    await rm(output, { force: true });
  }
}
