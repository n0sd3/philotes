// Every v0.1 page, lazy-loaded per feature. A feature fills its page files; this file stays as is.
import type { ComponentType } from "react";
import { createBrowserRouter, type RouteObject } from "react-router";
import AppShell from "./app/AppShell";
import { RequireOwner } from "./app/auth";
import RouteError from "./app/RouteError";
import { LoadingState } from "./components/LoadingState";
import RealtimeLayout from "./features/conversations/RealtimeLayout";

const page = (load: () => Promise<{ default: ComponentType }>): Pick<RouteObject, "lazy"> => ({
  lazy: async () => ({ Component: (await load()).default }),
});

export const routes: RouteObject[] = [
  {
    HydrateFallback: LoadingState,
    ErrorBoundary: RouteError,
    children: [
      { path: "/setup", ...page(() => import("./features/auth/SetupPage")) },
      { path: "/login", ...page(() => import("./features/auth/LoginPage")) },
      {
        Component: RequireOwner,
        children: [
          {
            // The event stream and the unread title live for the whole signed-in app.
            Component: RealtimeLayout,
            children: [
              {
                Component: AppShell,
                children: [
                  { index: true, ...page(() => import("./features/today/TodayPage")) },
                  { path: "/conversations", ...page(() => import("./features/conversations/ConversationsPage")) },
                  { path: "/conversations/:id", ...page(() => import("./features/conversations/ConversationsPage")) },
                  { path: "/email", ...page(() => import("./features/mail/MailPage")) },
                  { path: "/email/:accountId", ...page(() => import("./features/mail/MailPage")) },
                  { path: "/email/:accountId/:folderId", ...page(() => import("./features/mail/MailPage")) },
                  { path: "/email/:accountId/:folderId/:uidValidity/:uid", ...page(() => import("./features/mail/MailPage")) },
                  { path: "/connections", ...page(() => import("./features/connections/ConnectionsPage")) },
                  { path: "/people", ...page(() => import("./features/people/PeopleListPage")) },
                  { path: "/people/:id", ...page(() => import("./features/people/PersonPage")) },
                  { path: "/groups", ...page(() => import("./features/groups/GroupsPage")) },
                  { path: "/calendar", ...page(() => import("./features/dates/CalendarPage")) },
                  { path: "/reminders", ...page(() => import("./features/dates/RemindersPage")) },
                  { path: "/journal", ...page(() => import("./features/journal/JournalPage")) },
                  { path: "/notes", ...page(() => import("./features/apple/NotesPage")) },
                  { path: "/notes/:noteId", ...page(() => import("./features/apple/NotesPage")) },
                  { path: "/files", ...page(() => import("./features/apple/FilesPage")) },
                  { path: "/photos", ...page(() => import("./features/apple/PhotosPage")) },
                  { path: "/search", ...page(() => import("./features/search/SearchPage")) },
                  { path: "/trash", ...page(() => import("./features/trash/TrashPage")) },
                  { path: "/import-export", ...page(() => import("./features/transfer/TransferPage")) },
                  { path: "/duplicates", ...page(() => import("./features/merge/DuplicatesPage")) },
                  { path: "/settings", ...page(() => import("./features/settings/SettingsPage")) },
                  { path: "*", ...page(() => import("./app/NotFoundPage")) },
                ],
              },
            ],
          },
        ],
      },
    ],
  },
];

export const createRouter = () => createBrowserRouter(routes);
