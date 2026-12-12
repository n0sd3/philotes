// Fixtures for the conversation tests. Every phone, name and text here is synthetic.
import { randomUUID } from "node:crypto";
import type { InboundMessage } from "../channels/types.js";
import type { Db } from "../db/client.js";
import { connections } from "../db/schema.js";

export async function insertConnection(db: Db, channel = "demo"): Promise<string> {
  const [row] = await db.insert(connections).values({ channel, name: `Test ${channel}` }).returning({ id: connections.id });
  return row!.id;
}

/** An inbound text from a synthetic contact; override what the test is about. */
export function inboundText(overrides: Partial<InboundMessage> = {}): InboundMessage {
  return {
    id: `in-${randomUUID()}`,
    chat: { externalId: "5511990000001@test", displayName: "Ana Exemplo", phone: "+55 11 99000-0001" },
    fromMe: false,
    body: "Olá, tudo bem?",
    sentAt: new Date(),
    ...overrides,
  };
}

/** A minimal multipart/form-data body: the text fields first, then one file part. */
export function multipartBody(fields: Record<string, string>, file: { name: string; type: string; content: Buffer }) {
  const boundary = `----philotes${randomUUID()}`;
  const chunks: Buffer[] = Object.entries(fields).map(([name, value]) =>
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`),
  );
  chunks.push(
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${file.name}"\r\nContent-Type: ${file.type}\r\n\r\n`),
    file.content,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  );
  return { payload: Buffer.concat(chunks), headers: { "content-type": `multipart/form-data; boundary=${boundary}` } };
}
