// Routes of the owner's Apple Reminders and Notes through the iCloud bridge (v0.6 contract in docs/ARCHITECTURE.md).
// Every path is behind the session and every write needs the request header, as for the rest of /api/v1.
import {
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
import type { FastifyInstance } from "fastify";
import * as link from "./link.js";
import * as notes from "./notes.js";
import * as reminders from "./reminders.js";

const param = (params: unknown) => String((params as Record<string, unknown>).id ?? "");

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
}
