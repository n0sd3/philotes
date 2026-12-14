// Ogg/Opus (what WhatsApp voice notes are) to a 16 kHz mono WAV, in the process: the Ogg pages are read here, the
// Opus packets decoded by `opus-decoder` (libopus in WebAssembly). No ffmpeg involved.
import { OpusDecoder } from "opus-decoder";

export class OggUnreadable extends Error {}

const RATE = 16_000;

/** True when the bytes are an Ogg stream whose first packet is an Opus header. */
export function isOggOpus(bytes: Buffer): boolean {
  if (bytes.length < 47 || bytes.toString("latin1", 0, 4) !== "OggS") return false;
  const segments = bytes[26]!;
  return bytes.toString("latin1", 27 + segments, 27 + segments + 8) === "OpusHead";
}

/** The packets of the first logical stream, joined across pages, and the last granule position seen. */
function readPackets(bytes: Buffer): { packets: Buffer[]; lastGranule: bigint } {
  const packets: Buffer[] = [];
  let partial: Buffer[] = [];
  let serial: number | null = null;
  let lastGranule = -1n;
  let offset = 0;
  while (offset + 27 <= bytes.length) {
    if (bytes.toString("latin1", offset, offset + 4) !== "OggS" || bytes[offset + 4] !== 0) throw new OggUnreadable("not an Ogg page");
    const granule = bytes.readBigInt64LE(offset + 6);
    const pageSerial = bytes.readUInt32LE(offset + 14);
    const count = bytes[offset + 26]!;
    const lacing = bytes.subarray(offset + 27, offset + 27 + count);
    if (lacing.length !== count) throw new OggUnreadable("cut page");
    let body = offset + 27 + count;
    serial ??= pageSerial;
    const mine = pageSerial === serial;
    for (const size of lacing) {
      if (body + size > bytes.length) throw new OggUnreadable("cut page");
      if (mine) partial.push(bytes.subarray(body, body + size));
      body += size;
      // A segment shorter than 255 ends the packet; 255 means it goes on (maybe on the next page).
      if (mine && size < 255) {
        packets.push(Buffer.concat(partial));
        partial = [];
      }
    }
    if (mine && granule >= 0n) lastGranule = granule;
    offset = body;
  }
  return { packets, lastGranule };
}

export async function oggOpusToWav(bytes: Buffer): Promise<Buffer> {
  const { packets, lastGranule } = readPackets(bytes);
  const head = packets[0];
  if (!head || head.toString("latin1", 0, 8) !== "OpusHead" || head.length < 19) throw new OggUnreadable("no Opus header");
  const channels = head[9]!;
  const preSkip = head.readUInt16LE(10);
  const family = head[18]!;
  const mapping =
    family === 0
      ? {}
      : { streamCount: head[19]!, coupledStreamCount: head[20]!, channelMappingTable: [...head.subarray(21, 21 + channels)] };
  if (!channels || (family !== 0 && head.length < 21 + channels)) throw new OggUnreadable("bad Opus header");
  const audio = packets.slice(1).filter((p) => p.toString("latin1", 0, 8) !== "OpusTags" && p.length > 0);
  if (!audio.length) throw new OggUnreadable("no audio");

  const decoder = new OpusDecoder({ channels, preSkip, sampleRate: RATE, ...mapping });
  await decoder.ready;
  let decoded;
  try {
    decoded = decoder.decodeFrames(audio);
  } finally {
    decoder.free();
  }
  if (!decoded.samplesDecoded) throw new OggUnreadable("nothing decoded");
  // The last granule (48 kHz, pre-skip included) says where the audio ends; the last frame is padded past it.
  const wanted = lastGranule > 0n ? Math.round((Number(lastGranule) - preSkip) / 3) : decoded.samplesDecoded;
  const length = Math.max(0, Math.min(decoded.samplesDecoded, wanted));
  const mono = new Float32Array(length);
  for (const channel of decoded.channelData) for (let i = 0; i < length; i++) mono[i] = mono[i]! + channel[i]! / decoded.channelData.length;
  return wavFromSamples(mono, RATE);
}

/** 16-bit PCM WAV, one channel. */
export function wavFromSamples(samples: Float32Array, rate: number): Buffer {
  const out = Buffer.alloc(44 + samples.length * 2);
  out.write("RIFF", 0, "latin1");
  out.writeUInt32LE(36 + samples.length * 2, 4);
  out.write("WAVEfmt ", 8, "latin1");
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20);
  out.writeUInt16LE(1, 22);
  out.writeUInt32LE(rate, 24);
  out.writeUInt32LE(rate * 2, 28);
  out.writeUInt16LE(2, 32);
  out.writeUInt16LE(16, 34);
  out.write("data", 36, "latin1");
  out.writeUInt32LE(samples.length * 2, 40);
  for (let i = 0; i < samples.length; i++) out.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i]!)) * 32767), 44 + i * 2);
  return out;
}
