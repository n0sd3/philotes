// Routes of the owner's Apple Reminders and Notes (v0.6), iCloud Drive and Photos (v0.7) through the iCloud bridge
// (contracts in docs/ARCHITECTURE.md). Every path is behind the session and every write needs the request header,
// as for the rest of /api/v1. Byte routes are GET only (an <img src> or an <a download>) and change nothing.
import {
  APPLE_DRIVE_LIMITS,
  APPLE_DRIVE_UPLOAD_NAME_HEADER,
  appleDriveCreateFolderInputSchema,
  appleDriveEtagInputSchema,
  appleDriveFolderParamsSchema,
  appleDriveMoveInputSchema,
  appleDriveNameSchema,
  appleDriveRenameInputSchema,
  appleDriveUploadParamsSchema,
  applePhotoAlbumParamsSchema,
  applePhotoParamsSchema,
  applePhotoThumbParamsSchema,
  appleBridgeLinkInputSchema,
  appleCodeInputSchema,
  appleNoteCreateInputSchema,
  appleNoteMoveInputSchema,
  appleNoteParamsSchema,
  appleNoteRestoreInputSchema,
  appleReminderCreateInputSchema,
  appleReminderDeleteParamsSchema,
  appleReminderParamsSchema,
  appleReminderUpdateInputSchema,
  appleResendInputSchema,
  appleSignInInputSchema,
  appleSyncInputSchema,
} from "@philotes/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { uploadTooLarge } from "../../bridge/errors.js";
import { validationError } from "../../lib/errors.js";
import { mimeEssence } from "../../lib/media.js";
import { browserGone, downloadHeaders, inlineHeaders, serveBytes } from "./bytes.js";
import * as drive from "./drive.js";
import * as link from "./link.js";
import * as notes from "./notes.js";
import * as photos from "./photos.js";
import * as reminders from "./reminders.js";

const param = (params: unknown) => String((params as Record<string, unknown>).id ?? "");

/** The upload's name: one header, percent-encoded strict UTF-8, then iCloud's name rule. */
function uploadName(header: string | string[] | undefined): string {
  let decoded: string | null = null;
  try {
    decoded = typeof header === "string" ? decodeURIComponent(header) : null;
  } catch {
    // Not UTF-8.
  }
  const parsed = appleDriveNameSchema.safeParse(decoded);
  if (!parsed.success) throw validationError("name", "Not a name iCloud takes");
  return parsed.data;
}

/** The upload's announced length: required (the bridge is sent the same), decimal, within the cap. */
function uploadLength(header: string | undefined): number {
  if (header === undefined || !/^\d{1,15}$/.test(header) || Number(header) < 1) throw validationError("body", "Send the file with its length");
  const length = Number(header);
  if (length > APPLE_DRIVE_LIMITS.uploadMaxBytes) throw uploadTooLarge(APPLE_DRIVE_LIMITS.uploadMaxBytes);
  return length;
}

/** No HEAD twin: a HEAD would run the whole transfer. */
const BYTES = { exposeHeadRoute: false } as const;

export default async function appleRoutes(app: FastifyInstance): Promise<void> {
  const bridge = app.bridge;

  app.get("/apple/bridge", async () => link.getLink(bridge));
  app.put("/apple/bridge", async (request) => link.saveLink(bridge, appleBridgeLinkInputSchema.parse(request.body)));
  app.delete("/apple/bridge", async (_request, reply) => {
    await link.removeLink(bridge);
    return reply.status(204).send();
  });

  app.get("/apple/status", async () => link.status(bridge));
  app.post("/apple/sign-in", async (request) => link.signIn(bridge, appleSignInInputSchema.parse(request.body)));
  app.post("/apple/sign-in/code", async (request) => link.submitCode(bridge, appleCodeInputSchema.parse(request.body)));
  app.post("/apple/sign-in/resend", async (request, reply) => {
    await link.resendCode(bridge, appleResendInputSchema.parse(request.body ?? {}));
    return reply.status(204).send();
  });
  app.post("/apple/sign-out", async (_request, reply) => {
    await link.signOut(bridge);
    return reply.status(204).send();
  });
  app.post("/apple/sync", async (request) => link.requestSync(bridge, appleSyncInputSchema.parse(request.body).service));

  app.get("/apple/reminders/lists", async () => reminders.listLists(bridge));
  app.get("/apple/reminders", async (request) => reminders.listReminders(bridge, appleReminderParamsSchema.parse(request.query)));
  app.get("/apple/reminders/:id", async (request) => reminders.getReminder(bridge, param(request.params)));
  app.post("/apple/reminders", async (request, reply) => reply.status(201).send(await reminders.createReminder(bridge, appleReminderCreateInputSchema.parse(request.body))));
  app.patch("/apple/reminders/:id", async (request) => reminders.updateReminder(bridge, param(request.params), appleReminderUpdateInputSchema.parse(request.body)));
  app.delete("/apple/reminders/:id", async (request, reply) => {
    await reminders.deleteReminder(bridge, param(request.params), appleReminderDeleteParamsSchema.parse(request.query).etag);
    return reply.status(204).send();
  });

  app.get("/apple/notes/folders", async () => notes.listFolders(bridge));
  app.get("/apple/notes", async (request) => notes.listNotes(bridge, appleNoteParamsSchema.parse(request.query)));
  app.get("/apple/notes/:id", async (request) => notes.getNote(bridge, param(request.params)));
  app.post("/apple/notes", async (request, reply) => reply.status(201).send(await notes.createNote(bridge, appleNoteCreateInputSchema.parse(request.body))));
  app.post("/apple/notes/:id/move", async (request) => notes.moveNote(bridge, param(request.params), appleNoteMoveInputSchema.parse(request.body)));
  app.post("/apple/notes/:id/trash", async (request) => notes.trashNote(bridge, param(request.params)));
  app.post("/apple/notes/:id/restore", async (request) => notes.restoreNote(bridge, param(request.params), appleNoteRestoreInputSchema.parse(request.body ?? {})));

  app.get("/apple/photos/counts", async () => photos.counts(bridge));
  app.get("/apple/photos", async (request) => photos.library(bridge, applePhotoParamsSchema.parse(request.query)));
  app.get("/apple/photos/albums/:id", async (request) => photos.album(bridge, param(request.params), applePhotoAlbumParamsSchema.parse(request.query)));
  const image = async (reply: FastifyReply, id: string, which: "thumb" | "full", size?: "s" | "m") => {
    const answer = await photos.photoBytes(bridge, id, which, browserGone(reply), size);
    return serveBytes(reply, answer, await inlineHeaders(answer, reply), "photo");
  };
  app.get("/apple/photos/:id/thumb", BYTES, async (request, reply) => {
    const { size } = applePhotoThumbParamsSchema.parse(request.query);
    return image(reply, photos.photoId(param(request.params)), "thumb", size);
  });
  app.get("/apple/photos/:id/full", BYTES, async (request, reply) => image(reply, param(request.params), "full"));
  app.get("/apple/photos/:id/original", BYTES, async (request, reply) => {
    const answer = await photos.photoBytes(bridge, param(request.params), "original", browserGone(reply));
    return serveBytes(reply, answer, downloadHeaders(answer), "photo");
  });

  app.get("/apple/drive/items", async (request) => drive.listFolder(bridge, appleDriveFolderParamsSchema.parse(request.query)));
  app.get("/apple/drive/recents", async () => drive.listLive(bridge, "recents"));
  app.get("/apple/drive/trash", async () => drive.listLive(bridge, "trash"));
  app.get("/apple/drive/storage", async () => drive.storage(bridge));
  app.get("/apple/drive/items/:id/download", BYTES, async (request, reply) => {
    const answer = await drive.download(bridge, param(request.params), browserGone(reply));
    return serveBytes(reply, answer, downloadHeaders(answer), "item");
  });
  app.post("/apple/drive/folders", async (request, reply) => reply.status(201).send(await drive.createFolder(bridge, appleDriveCreateFolderInputSchema.parse(request.body))));
  const done = (reply: FastifyReply) => reply.status(204).send();
  app.post("/apple/drive/items/:id/rename", async (request, reply) => {
    await drive.rename(bridge, param(request.params), appleDriveRenameInputSchema.parse(request.body));
    return done(reply);
  });
  app.post("/apple/drive/items/:id/move", async (request, reply) => {
    await drive.move(bridge, param(request.params), appleDriveMoveInputSchema.parse(request.body));
    return done(reply);
  });
  app.post("/apple/drive/items/:id/trash", async (request, reply) => {
    await drive.trash(bridge, param(request.params), appleDriveEtagInputSchema.parse(request.body));
    return done(reply);
  });
  app.post("/apple/drive/trash/:id/restore", async (request, reply) => {
    await drive.restore(bridge, param(request.params), appleDriveEtagInputSchema.parse(request.body));
    return done(reply);
  });

  // The upload's body is the file itself: left unread here, and passed on to the bridge as it arrives (this plugin only).
  app.addContentTypeParser("application/octet-stream", (_request, _payload, parsed) => parsed(null));
  const octetStream = async (request: FastifyRequest) => {
    // Before any parser: a JSON or form body here is refused, not parsed.
    if (mimeEssence(request.headers["content-type"] ?? "") !== "application/octet-stream") throw validationError("body", "Send the file as application/octet-stream");
  };
  app.post("/apple/drive/upload", { onRequest: octetStream }, async (request, reply) => {
    const { parent } = appleDriveUploadParamsSchema.parse(request.query);
    const name = uploadName(request.headers[APPLE_DRIVE_UPLOAD_NAME_HEADER]);
    const length = uploadLength(request.headers["content-length"]);
    return reply.status(201).send(await drive.upload(bridge, parent, name, length, request.raw));
  });
}
