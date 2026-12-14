import type { FastifyInstance } from "fastify";
import ai from "./ai/routes.js";
import apple from "./apple/routes.js";
import auth from "./auth/routes.js";
import components from "./components/routes.js";
import connections from "./connections/routes.js";
import conversations from "./conversations/routes.js";
import dates from "./dates/routes.js";
import events from "./events/routes.js";
import groups from "./groups/routes.js";
import icloud from "./icloud/routes.js";
import journal from "./journal/routes.js";
import mail from "./mail/routes.js";
import media from "./media/routes.js";
import merge from "./merge/routes.js";
import people from "./people/routes.js";
import relationships from "./relationships/routes.js";
import search from "./search/routes.js";
import settings from "./settings/routes.js";
import system from "./system/routes.js";
import today from "./today/routes.js";
import transfer from "./transfer/routes.js";
import trash from "./trash/routes.js";

/** Every module, mounted under /api/v1. Each module declares its own paths (`/groups`, `/people/:id`...). */
export async function registerModules(app: FastifyInstance): Promise<void> {
  await app.register(auth);
  await app.register(settings);
  await app.register(people);
  await app.register(groups);
  await app.register(relationships);
  await app.register(dates);
  await app.register(journal);
  await app.register(today);
  await app.register(search);
  await app.register(trash);
  await app.register(transfer);
  await app.register(merge);
  await app.register(connections);
  await app.register(conversations);
  await app.register(media);
  await app.register(mail);
  await app.register(icloud);
  await app.register(apple);
  await app.register(events);
  await app.register(system);
  await app.register(components);
  await app.register(ai);
}
