// Notifications created by the reminderNotifications job. The `title` column stores the message key
// (`notificationMessageSchema`) and `body` its parameters as JSON; the web translates them. The person's
// name is never stored: it is read live through `person_id`.
import {
  type Notification,
  type NotificationList,
  type NotificationListParams,
  notificationMessageSchema,
  notificationParamsSchema,
} from "@philotes/shared";
import { and, desc, eq, isNull, or, sql } from "drizzle-orm";
import type { Db } from "../../db/client.js";
import { notifications, people } from "../../db/schema.js";
import { notFound } from "../../lib/errors.js";

// Notifications about a person in the trash are hidden.
const visible = or(isNull(notifications.personId), isNull(people.deletedAt));

type Row = { notification: typeof notifications.$inferSelect; personId: string | null; personName: string | null };

function toNotification({ notification: n, personId, personName }: Row): Notification {
  return {
    id: n.id,
    kind: n.kind as Notification["kind"],
    message: notificationMessageSchema.parse(n.title),
    params: n.body ? notificationParamsSchema.parse(JSON.parse(n.body)) : {},
    person: personId && personName !== null ? { id: personId, displayName: personName } : null,
    dueOn: n.dueOn,
    readAt: n.readAt?.toISOString() ?? null,
    createdAt: n.createdAt.toISOString(),
  };
}

function countWhere(db: Db, where: ReturnType<typeof and>) {
  return db
    .select({ n: sql<number>`count(*)`.mapWith(Number) })
    .from(notifications)
    .leftJoin(people, eq(people.id, notifications.personId))
    .where(where)
    .then(([row]) => row?.n ?? 0);
}

/** Newest first, with the number of unread notifications. */
export async function listNotifications(db: Db, params: NotificationListParams): Promise<NotificationList> {
  const unreadWhere = and(visible, isNull(notifications.readAt));
  const where = params.unread ? unreadWhere : visible;
  const [rows, total, unread] = await Promise.all([
    db
      .select({ notification: notifications, personId: people.id, personName: people.displayName })
      .from(notifications)
      .leftJoin(people, eq(people.id, notifications.personId))
      .where(where)
      .orderBy(desc(notifications.createdAt), desc(notifications.id))
      .limit(params.limit)
      .offset(params.offset),
    countWhere(db, where),
    countWhere(db, unreadWhere),
  ]);
  return { items: rows.map(toNotification), total, unread };
}

/** Marks one notification read; reading it again keeps the first read time. */
export async function markRead(db: Db, id: string): Promise<void> {
  const [found] = await db
    .select({ id: notifications.id, readAt: notifications.readAt })
    .from(notifications)
    .leftJoin(people, eq(people.id, notifications.personId))
    .where(and(eq(notifications.id, id), visible));
  if (!found) throw notFound("Notification");
  if (!found.readAt) await db.update(notifications).set({ readAt: new Date() }).where(eq(notifications.id, id));
}

export async function markAllRead(db: Db): Promise<void> {
  await db.update(notifications).set({ readAt: new Date() }).where(isNull(notifications.readAt));
}
