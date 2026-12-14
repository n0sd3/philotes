// What POST /ai/test sends: built in code, so nothing is shipped and nothing personal is involved.
import { crc32, deflateSync } from "node:zlib";
import { wavFromSamples } from "./ogg.js";

export type Language = "pt" | "en";

export const PROMPTS = {
  describe: { pt: "Descreva esta imagem em poucas frases.", en: "Describe this image in a few sentences." },
  text: { pt: "Qual é a capital do Ceará? Responda em uma frase.", en: "What is the capital of Ceará? Answer in one sentence." },
  image: { pt: "Quais cores aparecem nesta imagem?", en: "Which colours appear in this image?" },
  embed: { pt: ["O gato dorme no sofá.", "Um gato está dormindo no sofá."], en: ["The cat sleeps on the sofa.", "A cat is sleeping on the sofa."] },
} as const;

/** 64×32 PNG: the left half red, the right half blue. */
export function samplePng(): Buffer {
  const width = 64;
  const height = 32;
  const rows: Buffer[] = [];
  for (let y = 0; y < height; y++) {
    const row = Buffer.alloc(1 + width * 3);
    for (let x = 0; x < width; x++) row.set(x < width / 2 ? [220, 30, 30] : [30, 60, 220], 1 + x * 3);
    rows.push(row);
  }
  const chunk = (type: string, data: Buffer) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, "latin1");
    data.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", deflateSync(Buffer.concat(rows))), chunk("IEND", Buffer.alloc(0))]);
}

/** One second of a 440 Hz tone, 16 kHz mono WAV: there is no speech, so an empty transcript is a success. */
export function sampleWav(): Buffer {
  const samples = new Float32Array(16_000);
  for (let i = 0; i < samples.length; i++) samples[i] = 0.3 * Math.sin((2 * Math.PI * 440 * i) / 16_000);
  return wavFromSamples(samples, 16_000);
}
