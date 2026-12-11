import type { FastifyReply } from "fastify";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};

/**
 * Serves a file of the built web app, or index.html for client-side routes.
 * Paths are confined to `distDir`.
 */
export async function serveWebApp(reply: FastifyReply, distDir: string, url: string) {
  const root = path.resolve(distDir);
  let file = path.join(root, "index.html");
  try {
    const candidate = path.resolve(root, "." + decodeURIComponent(url.split("?")[0] ?? "/"));
    if (candidate.startsWith(root + path.sep) && (await stat(candidate)).isFile()) file = candidate;
  } catch {
    // Missing file or malformed URL: fall back to index.html.
  }
  const hashed = file.startsWith(path.join(root, "assets") + path.sep);
  return reply
    .type(TYPES[path.extname(file)] ?? "application/octet-stream")
    .header("cache-control", hashed ? "public, max-age=31536000, immutable" : "no-cache")
    .send(await readFile(file));
}
