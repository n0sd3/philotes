// Routes of the owner's iCloud calendar and contacts (v0.5 contract in docs/ARCHITECTURE.md). Every path is behind
// the session and every write needs the request header, as for the rest of /api/v1.
import {
  icloudAccountCreateInputSchema,
  icloudAccountPasswordInputSchema,
  icloudCalendarUpdateInputSchema,
  icloudContactsImportInputSchema,
  icloudEventCreateInputSchema,
  icloudEventDeleteParamsSchema,
  icloudEventsParamsSchema,
  icloudEventUpdateInputSchema,
} from "@philotes/shared";
import type { FastifyInstance } from "fastify";
import { readId } from "../../lib/ids.js";
import * as accounts from "./accounts.js";
import * as calendars from "./calendars.js";
import * as contacts from "./contacts.js";
import * as events from "./events.js";

const accountId = (params: unknown) => readId(params, "id", "iCloud account");
const calendarId = (params: unknown) => readId(params, "calendarId", "Calendar");
// Validated (and a malformed one answered 404) by the service, which decodes it.
const resource = (params: unknown) => String((params as Record<string, unknown>).resource ?? "");

export default async function icloudRoutes(app: FastifyInstance): Promise<void> {
  const dav = app.dav;
  const event = "/icloud/calendars/:calendarId/events/:resource";

  app.get("/icloud/accounts", async () => accounts.listAccounts(dav));

  app.post("/icloud/accounts", async (request, reply) => reply.status(201).send(await accounts.addAccount(dav, icloudAccountCreateInputSchema.parse(request.body))));

  app.patch("/icloud/accounts/:id", async (request) => accounts.updatePassword(dav, accountId(request.params), icloudAccountPasswordInputSchema.parse(request.body)));

  app.post("/icloud/accounts/:id/test", async (request) => accounts.testAccount(dav, accountId(request.params)));

  app.delete("/icloud/accounts/:id", async (request, reply) => {
    await accounts.removeAccount(dav, accountId(request.params));
    return reply.status(204).send();
  });

  app.get("/icloud/calendars", async () => calendars.listAllCalendars(dav));

  app.patch("/icloud/calendars/:calendarId", async (request) => calendars.updateCalendar(dav, calendarId(request.params), icloudCalendarUpdateInputSchema.parse(request.body)));

  app.get("/icloud/events", async (request) => events.monthEvents(dav, icloudEventsParamsSchema.parse(request.query).month));

  app.get(event, async (request) => events.getSeries(dav, calendarId(request.params), resource(request.params)));

  app.post("/icloud/calendars/:calendarId/events", async (request, reply) => {
    const { ref, created } = await events.createEvent(dav, calendarId(request.params), icloudEventCreateInputSchema.parse(request.body));
    return reply.status(created ? 201 : 200).send(ref);
  });

  app.patch(event, async (request) => events.updateEvent(dav, calendarId(request.params), resource(request.params), icloudEventUpdateInputSchema.parse(request.body)));

  app.delete(event, async (request, reply) => {
    await events.deleteEvent(dav, calendarId(request.params), resource(request.params), icloudEventDeleteParamsSchema.parse(request.query));
    return reply.status(204).send();
  });

  app.post("/icloud/accounts/:id/contacts/preview", async (request) => contacts.previewContacts(dav, accountId(request.params)));

  app.post("/icloud/accounts/:id/contacts/import", async (request) =>
    contacts.importContacts(dav, accountId(request.params), icloudContactsImportInputSchema.parse(request.body)),
  );
}
