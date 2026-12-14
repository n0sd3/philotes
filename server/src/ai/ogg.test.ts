import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { prepareAudio, prepareImage } from "./audio.js";
import { isOggOpus, oggOpusToWav } from "./ogg.js";

// One second of a 440 Hz tone, Opus in Ogg, made once with ffmpeg (`-f lavfi -i sine=frequency=440:duration=1 -c:a libopus`).
const TONE = readFileSync(new URL("./fixtures/tone-1s.opus.ogg", import.meta.url));

const PATH = process.env.PATH;
afterEach(() => {
  process.env.PATH = PATH;
});
const withoutFfmpeg = () => {
  process.env.PATH = join(tmpdir(), "philotes-no-such-dir");
};

describe("Ogg/Opus to WAV", () => {
  it("decodes the tone to one second of 16 kHz mono 16-bit PCM, pre-skip and end padding trimmed", async () => {
    expect(isOggOpus(TONE)).toBe(true);
    const wav = await oggOpusToWav(TONE);
    expect(wav.toString("latin1", 0, 4)).toBe("RIFF");
    expect(wav.readUInt16LE(22)).toBe(1);
    expect(wav.readUInt32LE(24)).toBe(16_000);
    expect(wav.readUInt16LE(34)).toBe(16);
    const samples = wav.readUInt32LE(40) / 2;
    expect(Math.abs(samples - 16_000)).toBeLessThanOrEqual(16);
    // It is the tone: loud enough, and about 880 zero crossings per second.
    let crossings = 0;
    let energy = 0;
    for (let i = 1; i < samples; i++) {
      const a = wav.readInt16LE(44 + (i - 1) * 2);
      const b = wav.readInt16LE(44 + i * 2);
      if ((a < 0) !== (b < 0)) crossings++;
      energy += b * b;
    }
    expect(Math.sqrt(energy / samples)).toBeGreaterThan(1000);
    expect(crossings).toBeGreaterThan(850);
    expect(crossings).toBeLessThan(910);
  });

  it("a cut file is unreadable, never a crash", async () => {
    await expect(prepareAudio(TONE.subarray(0, 120), "audio/ogg")).rejects.toMatchObject({ statusCode: 409, code: "AI_MEDIA_NOT_SUITABLE", details: { reason: "unreadable" } });
  });
});

describe("what the engines are given", () => {
  it("wav, mp3 and flac go as they are; a voice note becomes WAV without ffmpeg", async () => {
    withoutFfmpeg();
    const bytes = Buffer.from("anything");
    expect(await prepareAudio(bytes, "audio/x-wav")).toEqual({ bytes, mime: "audio/wav", ext: "wav" });
    expect(await prepareAudio(bytes, "audio/mpeg")).toMatchObject({ bytes, ext: "mp3" });
    expect(await prepareAudio(bytes, "audio/flac")).toMatchObject({ bytes, ext: "flac" });
    const note = await prepareAudio(TONE, "audio/ogg; codecs=opus");
    expect(note).toMatchObject({ mime: "audio/wav", ext: "wav" });
    expect(note.bytes.toString("latin1", 8, 12)).toBe("WAVE");
  });

  it("anything else needs ffmpeg: Ogg without Opus, m4a, a webp image", async () => {
    withoutFfmpeg();
    const vorbis = Buffer.from(TONE);
    vorbis.write("XpusHead", 28, "latin1");
    for (const [bytes, mime] of [[vorbis, "audio/ogg"], [Buffer.from("m4a"), "audio/mp4"]] as const) {
      await expect(prepareAudio(bytes, mime)).rejects.toMatchObject({ statusCode: 409, code: "AI_NEEDS_FFMPEG" });
    }
    await expect(prepareImage(Buffer.from("webp"), "image/webp")).rejects.toMatchObject({ code: "AI_NEEDS_FFMPEG" });
    expect(await prepareImage(Buffer.from("jpg"), "image/jpeg")).toMatchObject({ mime: "image/jpeg", ext: "jpeg" });
  });
});
