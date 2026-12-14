// Where components live and which system tools unpack them (v0.9).
import { type PlatformKey, platformKeys } from "@philotes/shared";
import { join } from "node:path";

/** This system's key, or null when no component has builds for it. */
export function platformKey(platform: string = process.platform, arch: string = process.arch): PlatformKey | null {
  const key = `${platform}-${arch}`;
  return (platformKeys as readonly string[]).includes(key) ? (key as PlatformKey) : null;
}

/**
 * The system's tar. Windows: bsdtar by its full path, because a GNU tar earlier on PATH (Git's) reads neither zip nor
 * a `C:\` path. macOS: bsdtar. Linux: GNU tar from PATH (tar.xz needs xz).
 */
export function tarCommand(platform: string = process.platform): string {
  if (platform === "win32") return join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe");
  if (platform === "darwin") return "/usr/bin/tar";
  return "tar";
}

export function componentsDir(dataDir: string): string {
  return join(dataDir, "components");
}
