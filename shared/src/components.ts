// API contract of the components manager (v0.9): optional parts the owner installs from the app and removes from it.
// The catalog is static, typed and in the repository; state is what is on disk plus the server's in-memory job.
// Titles and descriptions are i18n keys derived from the id: `components.items.<id>.title` / `.description`.
import { z } from "zod";
import { type AiCapability, aiCapabilitySchema, aiModelIds } from "./ai.js";

/** `${process.platform}-${process.arch}` of the systems with builds. Anything else: every component is unavailable (`unsupported_platform`). */
export const platformKeys = ["win32-x64", "darwin-arm64", "darwin-x64", "linux-x64"] as const;
export const platformKeySchema = z.enum(platformKeys);
export type PlatformKey = z.infer<typeof platformKeySchema>;

/** Every component, in catalog order (the screen's order inside a group). */
export const componentIds = [
  "llama",
  "llama-vulkan",
  "llama-prism",
  "llama-prism-vulkan",
  "whisper",
  ...aiModelIds,
  "ffmpeg",
  "whatsapp-connector",
  "icloud-bridge",
] as const;
export const componentIdSchema = z.enum(componentIds);
export type ComponentId = z.infer<typeof componentIdSchema>;

export const componentKinds = ["runtime", "model", "tool", "service", "connector"] as const;
export const componentKindSchema = z.enum(componentKinds);
export type ComponentKind = z.infer<typeof componentKindSchema>;

/** The screen's groups: IA local, WhatsApp, Apple/iCloud, ferramentas. */
export const componentGroups = ["ai", "whatsapp", "apple", "tools"] as const;
export const componentGroupSchema = z.enum(componentGroups);
export type ComponentGroup = z.infer<typeof componentGroupSchema>;

/**
 * - `not_installed`; `queued` (in the install job, waiting its turn); `installing` (see `progress`); `installed`.
 * - `included`: part of this installation already (the WhatsApp connector in the Docker image or the repository):
 *   nothing to install or remove.
 * - `restart_needed`: installed, takes effect after Philotes restarts (the WhatsApp connector when another copy of it is
 *   already loaded in this process).
 * - `failed`: the last install attempt failed (`failure`); installing again retries (a partial download is resumed).
 * - `unavailable`: not on this system (`unavailableReason`).
 */
export const componentStates = ["not_installed", "queued", "installing", "installed", "included", "restart_needed", "failed", "unavailable"] as const;
export const componentStateSchema = z.enum(componentStates);
export type ComponentState = z.infer<typeof componentStateSchema>;

/**
 * Why a component is not available on this system (i18n `components.unavailable.<reason>`).
 * - `unsupported_platform`: not one of `platformKeys`. `no_build`: no build for this system.
 * - `no_macos_build`: no build is published for macOS (whisper.cpp). `no_lgpl_macos_build`: no LGPL build is
 *   published for macOS (ffmpeg).
 * - `needs_unavailable`: a component it needs is unavailable here. `no_checksum`: the build's checksum is not known yet.
 * - `not_packaged`: this installation has no manifest for it (the WhatsApp connector outside the portable folder).
 */
export const componentUnavailableReasons = [
  "unsupported_platform",
  "no_build",
  "no_macos_build",
  "no_lgpl_macos_build",
  "needs_unavailable",
  "no_checksum",
  "not_packaged",
] as const;
export const componentUnavailableReasonSchema = z.enum(componentUnavailableReasons);
export type ComponentUnavailableReason = z.infer<typeof componentUnavailableReasonSchema>;

/**
 * Why the last install failed (i18n `components.failure.<reason>`).
 * - `network`: no connection, or it broke; `stalled`: no byte for 60 s; `http_status`: the server answered an error;
 *   `not_https`: a redirect left https; `too_many_redirects`: more than 5.
 * - `size_mismatch`, `hash_mismatch`: the file is not the pinned one (it is deleted, never resumed).
 * - `no_space`: the disk filled up during the install. `unpack_failed`: the system's tar failed, or the executable is
 *   not where the catalog says. `setup_failed`: the component's own step after unpacking (the connector's patches).
 */
export const componentFailureReasons = [
  "network",
  "stalled",
  "http_status",
  "not_https",
  "too_many_redirects",
  "size_mismatch",
  "hash_mismatch",
  "no_space",
  "unpack_failed",
  "setup_failed",
] as const;
export const componentFailureReasonSchema = z.enum(componentFailureReasons);
export type ComponentFailureReason = z.infer<typeof componentFailureReasonSchema>;

/** `verify`: re-reading a partial file before resuming it. */
export const componentPhases = ["download", "verify", "unpack", "setup"] as const;
export const componentPhaseSchema = z.enum(componentPhases);
export type ComponentPhase = z.infer<typeof componentPhaseSchema>;

/** A process started from the component (a local model's server, the iCloud bridge). `stderrTail`: its last lines, shown when it failed. */
export const componentProcessStates = ["stopped", "starting", "running", "failed"] as const;
export const componentProcessSchema = z.object({
  state: z.enum(componentProcessStates),
  stderrTail: z.array(z.string()),
});
export type ComponentProcess = z.infer<typeof componentProcessSchema>;

/** One licence; `packages`: the packages under it (the WhatsApp connector lists its whole dependency closure), else empty. */
export const componentLicenceSchema = z.object({
  name: z.string(),
  url: z.string().nullable(),
  packages: z.array(z.string()),
});
export type ComponentLicence = z.infer<typeof componentLicenceSchema>;

/**
 * The iCloud bridge's link (icloud-bridge only, null elsewhere): `managed` = the Apple screens use this component;
 * `manual` = a link the owner typed is kept and this component is not used; `none` = no link (not running yet).
 */
export const componentBridgeLinks = ["managed", "manual", "none"] as const;

export const componentItemSchema = z.object({
  id: componentIdSchema,
  kind: componentKindSchema,
  group: componentGroupSchema,
  version: z.string(),
  licences: z.array(componentLicenceSchema),
  /** Bytes to download on this system; null when unknown (the connector's packages) or unavailable. */
  size: z.number().int().nullable(),
  /** Components it needs; installing it installs the missing ones first, in the same job. */
  needs: z.array(componentIdSchema),
  /** Installed components that need this one: removing it is refused while this is not empty. */
  neededBy: z.array(componentIdSchema),
  /** Not tried by the project on real hardware; the screen says so. */
  untested: z.boolean(),
  state: componentStateSchema,
  unavailableReason: componentUnavailableReasonSchema.nullable(),
  /** While `installing`: this component's own bytes (all its files). */
  progress: z.object({ phase: componentPhaseSchema, receivedBytes: z.number().int(), totalBytes: z.number().int().nullable() }).nullable(),
  /** While `failed`. */
  failure: z.object({ reason: componentFailureReasonSchema, at: z.iso.datetime() }).nullable(),
  /** Models and the bridge: the process started from it; null for the others. */
  process: componentProcessSchema.nullable(),
  /** Models only. `ramBytes`: memory while serving, when measured. */
  ai: z.object({ capabilities: z.array(aiCapabilitySchema), ramBytes: z.number().int().nullable() }).nullable(),
  bridgeLink: z.enum(componentBridgeLinks).nullable(),
});
export type ComponentItem = z.infer<typeof componentItemSchema>;

/**
 * GET /components, and the answer of every write under /components. `platform`: null on a system without builds.
 * `freeBytes`: free space where components are stored, null when it cannot be read.
 */
export const componentsAnswerSchema = z.object({
  platform: platformKeySchema.nullable(),
  freeBytes: z.number().int().nullable(),
  items: z.array(componentItemSchema),
});
export type ComponentsAnswer = z.infer<typeof componentsAnswerSchema>;

/** DELETE /components/:id?deleteData=true: the iCloud bridge also deletes its data folder (the Apple session). Ignored by the others. */
export const componentRemoveParamsSchema = z.object({ deleteData: z.stringbool().optional() });
export type ComponentRemoveParams = z.infer<typeof componentRemoveParamsSchema>;

// ---- the catalog (server data; typed here so ids and reasons stay one list) ----

/** An archive unpacked with the system's tar; `path`: the executable inside it ("llama-b13171/llama-server"). */
export type ComponentArchiveArtifact = { type: "zip" | "tar.gz" | "tar.xz"; url: string; size: number; sha256: string | null; path: string };
/** One file moved into the component's folder as `path` (a model file, the bridge's binary); `executable`: chmod 0755. */
export type ComponentFileArtifact = { type: "file"; url: string; size: number; sha256: string | null; path: string; executable?: boolean };
/** An npm tarball unpacked with `--strip-components=1` into the folder `path` ("node_modules/libsignal"); `integrity`: npm's "sha512-<base64>". Built from the connector's manifest, never written in the catalog. */
export type ComponentNpmArtifact = { type: "npm"; url: string; size: null; integrity: string; path: string };
export type ComponentArtifact = ComponentArchiveArtifact | ComponentFileArtifact | ComponentNpmArtifact;

/**
 * One catalog entry (`server/src/components/catalog.ts` holds `Record<ComponentId, ComponentCatalogEntry>`). Values
 * only from the measured fact sheet. A `sha256` of null makes that platform unavailable (`no_checksum`).
 */
export type ComponentCatalogEntry = {
  kind: ComponentKind;
  group: ComponentGroup;
  version: string;
  licence: { name: string; url: string };
  untested: boolean;
  needs: ComponentId[];
  /** A GPU build of this runtime (llama-vulkan of llama): used instead of it when the AI build setting is `vulkan`. */
  gpuBuildOf?: ComponentId;
  /** Per platform; the same files everywhere (models): `{ any: [...] }`; the connector: from its manifest. */
  artifacts: Partial<Record<PlatformKey, ComponentArtifact[]>> | { any: ComponentArtifact[] } | "manifest";
  /** The reason a platform without artifacts gives; absent = `no_build`. */
  unavailable?: Partial<Record<PlatformKey, ComponentUnavailableReason>>;
  /** Models only. `model`/`mmproj`: artifact paths; `args`: extra server flags (Bonsai's `--min-p 0`). */
  ai?: {
    capabilities: AiCapability[];
    runtime: "llama" | "llama-prism" | "whisper";
    model: string;
    mmproj?: string;
    args?: string[];
    ramBytes: number | null;
  };
};

// ---- the WhatsApp connector's manifest (written by packaging, read by the server) ----

// npm names, lower case; each segment of the lockfile key is a package name, so ".." cannot appear.
const npmName = "(?:@[a-z0-9~-][a-z0-9._~-]*\\/)?[a-z0-9~-][a-z0-9._~-]*";

/**
 * `app/connectors/whatsapp/component-manifest.json` in the portable folder. `version`: the first 12 hex digits of the
 * SHA-256 of `packages` (as written) and of `scripts/patch-lib.mjs`; it names the component's folder. `packages`: the
 * production dependency closure of @philotes/connector-whatsapp from package-lock.json, workspace links left out,
 * one entry per lockfile location (`path`, the key with any `connectors/whatsapp/` prefix removed).
 */
export const connectorManifestSchema = z.object({
  format: z.literal(1),
  version: z.string().regex(/^[0-9a-f]{12}$/),
  packages: z
    .array(
      z.object({
        path: z.string().regex(new RegExp(`^node_modules/${npmName}(?:/node_modules/${npmName})*$`)),
        version: z.string().min(1).max(200),
        resolved: z.url({ protocol: /^https$/ }),
        integrity: z.string().regex(/^sha512-[A-Za-z0-9+/]{86}==$/),
        license: z.string().max(200).nullable(),
        hasInstallScript: z.boolean(),
      }),
    )
    .min(1)
    .max(1000),
});
export type ConnectorManifest = z.infer<typeof connectorManifestSchema>;
