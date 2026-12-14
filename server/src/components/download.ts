// One artifact from its pinned URL to `<dir>/<hex>`: https on every hop, resume with Range, size and digest checked
// while streaming. The name is the digest, so a verified file is recognised again after a restart.
import type { ComponentArtifact, ComponentFailureReason } from "@philotes/shared";
import { createHash, type Hash } from "node:crypto";
import { createReadStream } from "node:fs";
import { open, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";

/** One mutable object, which tests lower. */
export const COMPONENT_LIMITS = {
  /** No byte for this long: `stalled`. */
  stallMs: 60_000,
  maxRedirects: 5,
  /** npm tarballs carry no size in the lockfile. */
  npmMaxBytes: 64 * 1024 * 1024,
};

export class ComponentFailure extends Error {
  constructor(readonly reason: ComponentFailureReason) {
    super(reason);
    this.name = "ComponentFailure";
  }
}

/** The file name of an artifact under `.downloads/`: the hex of its pinned digest. */
export function artifactHex(artifact: ComponentArtifact): string {
  if (artifact.type === "npm") return Buffer.from(artifact.integrity.slice("sha512-".length), "base64").toString("hex");
  return artifact.sha256!.toLowerCase();
}

export type DownloadOptions = {
  dir: string;
  fetch: typeof fetch;
  signal: AbortSignal;
  /** Bytes of this artifact read so far (verifying a partial file counts too). */
  onProgress: (bytes: number) => void;
  onPhase: (phase: "download" | "verify") => void;
};

const exists = (path: string) => stat(path).then((s) => s.size, () => null);

/** Returns the verified file's path. Throws `ComponentFailure`, or the abort reason when `signal` fires. */
export async function downloadArtifact(artifact: ComponentArtifact, options: DownloadOptions): Promise<string> {
  const hex = artifactHex(artifact);
  const final = join(options.dir, hex);
  const part = `${final}.part`;
  const finalSize = await exists(final);
  if (finalSize !== null) {
    options.onProgress(finalSize);
    return final;
  }
  const algorithm = artifact.type === "npm" ? "sha512" : "sha256";
  const cap = artifact.size ?? COMPONENT_LIMITS.npmMaxBytes;
  let hash = createHash(algorithm);
  let have = (await exists(part)) ?? 0;
  // An npm tarball has no size to resume against: it is small, start over.
  if (have > 0 && (artifact.size === null || have >= artifact.size)) {
    await rm(part, { force: true });
    have = 0;
  }
  if (have > 0) {
    options.onPhase("verify");
    hash = await hashFile(part, algorithm, options);
  }
  options.onPhase("download");

  let res = await request(artifact.url, have, options);
  if (have > 0 && res.status === 416) {
    // The server cannot serve the rest: the partial file is dropped and the download starts over once.
    await res.body?.cancel();
    await rm(part, { force: true });
    have = 0;
    hash = createHash(algorithm);
    res = await request(artifact.url, 0, options);
  }
  const resumed = have > 0 && res.status === 206 && contentRangeStart(res.headers.get("content-range")) === have;
  if (have > 0 && !resumed && (res.status === 200 || res.status === 206)) {
    // A 200 is the whole file: start over with it. A range that does not start where the file ends: ask for the whole file.
    if (res.status === 206) {
      await res.body?.cancel();
      res = await request(artifact.url, 0, options);
    }
    have = 0;
    hash = createHash(algorithm);
  }
  if (res.status !== 200 && !(res.status === 206 && have > 0)) {
    await res.body?.cancel();
    throw new ComponentFailure("http_status");
  }
  options.onProgress(have);
  let count: number;
  try {
    count = await streamInto(res, part, have, hash, cap, options);
  } catch (error) {
    if (error instanceof ComponentFailure && error.reason === "size_mismatch") await rm(part, { force: true });
    throw error;
  }
  if (artifact.size !== null && count !== artifact.size) await failAndDrop(part, "size_mismatch");
  const digest = hash.digest("hex");
  if (digest !== hex) await failAndDrop(part, "hash_mismatch");
  await rename(part, final);
  return final;
}

async function failAndDrop(part: string, reason: ComponentFailureReason): Promise<never> {
  await rm(part, { force: true });
  throw new ComponentFailure(reason);
}

function contentRangeStart(value: string | null): number | null {
  const m = value ? /^bytes (\d+)-\d+\/(?:\d+|\*)$/.exec(value.trim()) : null;
  return m ? Number(m[1]) : null;
}

async function hashFile(path: string, algorithm: string, options: DownloadOptions): Promise<Hash> {
  const hash = createHash(algorithm);
  let read = 0;
  for await (const chunk of createReadStream(path, { signal: options.signal })) {
    hash.update(chunk as Buffer);
    read += (chunk as Buffer).length;
    options.onProgress(read);
  }
  return hash;
}

/** Follows redirects by hand: `fetch`'s own follow mode would follow https to http. */
async function request(url: string, from: number, options: DownloadOptions): Promise<Response> {
  let current = new URL(url);
  for (let hop = 0; ; hop++) {
    // A release host or a redirect never names an address or this computer: such a hop is refused like plain http.
    if (current.protocol !== "https:" || /^[\d.]+$|^\[|(^|\.)localhost\.?$/i.test(current.hostname)) throw new ComponentFailure("not_https");
    let res: Response;
    // The stall limit of the body starts with the first byte; this one covers a server that accepts and never answers.
    const noAnswer = new AbortController();
    const timer = setTimeout(() => noAnswer.abort(), COMPONENT_LIMITS.stallMs);
    try {
      res = await options.fetch(current, {
        redirect: "manual",
        signal: AbortSignal.any([options.signal, noAnswer.signal]),
        // identity: fetch would otherwise undo a Content-Encoding, and the bytes counted and hashed would not be the file's.
        headers: { "user-agent": "Philotes", "accept-encoding": "identity", ...(from > 0 ? { range: `bytes=${from}-` } : {}) },
      });
    } catch {
      if (options.signal.aborted) throw options.signal.reason;
      throw new ComponentFailure(noAnswer.signal.aborted ? "stalled" : "network");
    } finally {
      clearTimeout(timer);
    }
    if (res.status < 300 || res.status >= 400 || res.status === 304) return res;
    await res.body?.cancel();
    const location = res.headers.get("location");
    if (!location) throw new ComponentFailure("http_status");
    if (hop >= COMPONENT_LIMITS.maxRedirects) throw new ComponentFailure("too_many_redirects");
    current = new URL(location, current);
  }
}

/** Appends the body to `path` from offset `from`; returns the file's length. */
async function streamInto(res: Response, path: string, from: number, hash: Hash, cap: number, options: DownloadOptions): Promise<number> {
  if (!res.body) throw new ComponentFailure("network");
  const file = await open(path, from > 0 ? "r+" : "w");
  const reader = res.body.getReader();
  let count = from;
  try {
    if (from > 0) await file.truncate(from);
    for (;;) {
      let timer: NodeJS.Timeout | undefined;
      const stalled = new Promise<"stalled">((resolve) => (timer = setTimeout(() => resolve("stalled"), COMPONENT_LIMITS.stallMs)));
      let next: Awaited<ReturnType<typeof reader.read>> | "stalled";
      try {
        next = await Promise.race([reader.read(), stalled]);
      } catch {
        if (options.signal.aborted) throw options.signal.reason;
        throw new ComponentFailure("network");
      } finally {
        clearTimeout(timer);
      }
      if (next === "stalled") throw new ComponentFailure("stalled");
      if (next.done) break;
      count += next.value.length;
      if (count > cap) throw new ComponentFailure("size_mismatch");
      hash.update(next.value);
      try {
        // A write may store fewer bytes than asked: the digest covers the bytes on disk only if every one is written.
        const at = count - next.value.length;
        for (let done = 0; done < next.value.length; ) done += (await file.write(next.value, done, next.value.length - done, at + done)).bytesWritten;
      } catch (error) {
        throw new ComponentFailure((error as NodeJS.ErrnoException).code === "ENOSPC" ? "no_space" : "network");
      }
      options.onProgress(count);
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    await file.close();
  }
  return count;
}
