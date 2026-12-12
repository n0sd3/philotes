// Seals connection secrets stored in the database: a dump alone does not reveal them.
// AES-256-GCM with a random IV; the key is derived (HKDF-SHA256) from SECRET_KEY, which lives outside the database.
// Envelope "v1:" + base64(iv 12 bytes | tag 16 bytes | ciphertext); the prefix leaves room to change the scheme.
// There is no plaintext fallback: without a valid key nothing is sealed or opened.
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

const PREFIX = "v1:";
const IV_BYTES = 12;
const TAG_BYTES = 16;
export const MIN_SECRET_KEY_LENGTH = 32;

export type SecretBox = {
  seal(plain: string): string;
  /** Throws when the envelope is malformed, was sealed with another key, or was tampered with. */
  open(box: string): string;
};

export function createSecretBox(secretKey: string): SecretBox {
  if (secretKey.length < MIN_SECRET_KEY_LENGTH) throw new Error(`SECRET_KEY must have at least ${MIN_SECRET_KEY_LENGTH} characters`);
  const key = Buffer.from(hkdfSync("sha256", secretKey, "", "philotes-connection-secret-v1", 32));
  return {
    seal(plain) {
      const iv = randomBytes(IV_BYTES);
      const cipher = createCipheriv("aes-256-gcm", key, iv);
      const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
      return PREFIX + Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64");
    },
    open(box) {
      if (!box.startsWith(PREFIX)) throw new Error("Unreadable secret");
      const raw = Buffer.from(box.slice(PREFIX.length), "base64");
      if (raw.length < IV_BYTES + TAG_BYTES) throw new Error("Unreadable secret");
      const decipher = createDecipheriv("aes-256-gcm", key, raw.subarray(0, IV_BYTES));
      decipher.setAuthTag(raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
      return Buffer.concat([decipher.update(raw.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]).toString("utf8");
    },
  };
}
