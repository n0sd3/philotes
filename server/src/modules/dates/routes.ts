// Routes of the "dates" module: important dates, free reminders, upcoming list, month view, notifications.
// "Today" is always the account's calendar date, so every service receives the request time.
import {
  calendarParamsSchema,
  importantDateCreateInputSchema,
  importantDateUpdateInputSchema,
  notificationListParamsSchema,
  reminderCreateInputSchema,
  reminderListParamsSchema,
  reminderUpdateInputSchema,
  upcomingParamsSchema,
} from "@philotes/shared";
import type { FastifyInstance } from "fastify";
import { readId } from "../../lib/ids.js";
import { getCalendarMonth } from "./calendar.js";
import * as notifications from "./notifications.js";
import * as reminders from "./reminders.js";
import * as service from "./service.js";

export default async function datesRoutes(app: FastifyInstance): Promise<void> {
  const dateId = (params: unknown) => readId(params, "id", "Important date");
  const reminderId = (params: unknown) => readId(params, "id", "Reminder");

  app.get("/people/:id/dates", async (request) =>
    service.listPersonDates(app.db, readId(request.params, "id", "Person"), new Date()),
  );

  app.post("/people/:id/dates", async (request, reply) => {
    const personId = readId(request.params, "id", "Person");
    const date = await service.createDate(app.db, personId, importantDateCreateInputSchema.parse(request.body), new Date());
    return reply.status(201).send(date);
  });

  app.get("/dates/upcoming", async (request) =>
    service.listUpcoming(app.db, upcomingParamsSchema.parse(request.query), new Date()),
  );

  app.patch("/dates/:id", async (request) =>
    service.updateDate(app.db, dateId(request.params), importantDateUpdateInputSchema.parse(request.body), new Date()),
  );

  app.delete("/dates/:id", async (request, reply) => {
    await service.deleteDate(app.db, dateId(request.params));
    return reply.status(204).send();
  });

  app.get("/reminders", async (request) =>
    reminders.listReminders(app.db, reminderListParamsSchema.parse(request.query), new Date()),
  );

  app.post("/reminders", async (request, reply) => {
    const reminder = await reminders.createReminder(app.db, reminderCreateInputSchema.parse(request.body), new Date());
    return reply.status(201).send(reminder);
  });

  app.patch("/reminders/:id", async (request) =>
    reminders.updateReminder(app.db, reminderId(request.params), reminderUpdateInputSchema.parse(request.body), new Date()),
  );

  app.delete("/reminders/:id", async (request, reply) => {
    await reminders.deleteReminder(app.db, reminderId(request.params), new Date());
    return reply.status(204).send();
  });

  app.post("/reminders/:id/done", async (request) =>
    reminders.completeReminder(app.db, reminderId(request.params), new Date()),
  );

  app.post("/reminders/:id/reopen", async (request) =>
    reminders.reopenReminder(app.db, reminderId(request.params), new Date()),
  );

  app.get("/calendar", async (request) => getCalendarMonth(app.db, calendarParamsSchema.parse(request.query), new Date()));

  app.get("/notifications", async (request) =>
    notifications.listNotifications(app.db, notificationListParamsSchema.parse(request.query)),
  );

  app.post("/notifications/:id/read", async (request, reply) => {
    await notifications.markRead(app.db, readId(request.params, "id", "Notification"));
    return reply.status(204).send();
  });

  app.post("/notifications/read-all", async (_request, reply) => {
    await notifications.markAllRead(app.db);
    return reply.status(204).send();
  });
}
