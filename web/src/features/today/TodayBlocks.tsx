import CheckCircleOutlineIcon from "@mui/icons-material/CheckCircleOutlined";
import PhoneCallbackOutlinedIcon from "@mui/icons-material/PhoneCallbackOutlined";
import type { Today } from "@philotes/shared";
import { Chip, IconButton, Link, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";
import { apiErrorMessage } from "../../components/apiErrorMessage";
import { Link as RouterLink } from "react-router";
import { formatDay, importantDateTitle, whenText, yearsText } from "../dates/format";
import { useReminderAction } from "../dates/api";
import { useContactedToday } from "./api";
import { TodayCard, TodayRow } from "./TodayCard";

const personPath = (id: string) => `/people/${id}`;

function PersonLink({ id, name }: { id: string; name: string }) {
  return (
    <Link component={RouterLink} to={personPath(id)} underline="hover">
      {name}
    </Link>
  );
}

export function UpcomingDatesCard({ items }: { items: Today["upcomingDates"] }) {
  const { t } = useTranslation();
  return (
    <TodayCard
      title={t("today.dates.title")}
      emptyText={t("today.dates.empty")}
      empty={items.length === 0}
      more={{ to: "/calendar", label: t("today.dates.more") }}
    >
      {items.map((item) => (
        <TodayRow key={`${item.importantDateId}:${item.date}`}>
          <PersonLink id={item.person.id} name={item.person.displayName} />
          <Typography variant="body2" color="text.secondary">
            {[importantDateTitle(t, item), yearsText(t, item.kind, item.years), whenText(t, item.daysUntil)]
              .filter(Boolean)
              .join(" · ")}
          </Typography>
        </TodayRow>
      ))}
    </TodayCard>
  );
}

export function RemindersCard({ items }: { items: Today["reminders"] }) {
  const { t, i18n } = useTranslation();
  const action = useReminderAction();
  return (
    <TodayCard
      title={t("today.reminders.title")}
      emptyText={t("today.reminders.empty")}
      empty={items.length === 0}
      more={{ to: "/reminders", label: t("today.reminders.more") }}
      error={action.isError ? apiErrorMessage(t, action.error, "dates") : undefined}
    >
      {items.map((reminder) => (
        <TodayRow
          key={reminder.id}
          action={
            <IconButton
              aria-label={t("today.reminders.markDone", { title: reminder.title })}
              disabled={action.isPending}
              onClick={() => action.mutate({ id: reminder.id, action: "done" })}
            >
              <CheckCircleOutlineIcon />
            </IconButton>
          }
        >
          <Typography variant="body1">{reminder.title}</Typography>
          <Typography variant="body2" color="text.secondary" component="div">
            {reminder.overdue && <Chip size="small" color="error" label={t("today.reminders.overdue")} sx={{ mr: 1 }} />}
            {formatDay(reminder.dueOn, i18n.language, { dateStyle: "medium" })}
            {reminder.person && (
              <>
                {" · "}
                <PersonLink id={reminder.person.id} name={reminder.person.displayName} />
              </>
            )}
          </Typography>
        </TodayRow>
      ))}
    </TodayCard>
  );
}

export function KeepInTouchCard({ items }: { items: Today["keepInTouch"] }) {
  const { t } = useTranslation();
  const contacted = useContactedToday();
  return (
    <TodayCard
      title={t("today.keepInTouch.title")}
      emptyText={t("today.keepInTouch.empty")}
      empty={items.length === 0}
      more={{ to: "/people", label: t("today.keepInTouch.more") }}
      error={contacted.error ? apiErrorMessage(t, contacted.error, "people") : undefined}
    >
      {items.map((person) => (
        <TodayRow
          key={person.id}
          action={
            <IconButton
              aria-label={t("today.keepInTouch.markContacted", { name: person.displayName })}
              disabled={contacted.isPending}
              onClick={() => contacted.mark(person.id)}
            >
              <PhoneCallbackOutlinedIcon />
            </IconButton>
          }
        >
          <PersonLink id={person.id} name={person.displayName} />
          <Typography variant="body2" color="text.secondary">
            {person.daysOverdue === 0
              ? t("today.keepInTouch.dueToday")
              : t("today.keepInTouch.overdueDays", { count: person.daysOverdue })}
          </Typography>
        </TodayRow>
      ))}
    </TodayCard>
  );
}

export function RecentJournalCard({ items }: { items: Today["recentJournal"] }) {
  const { t, i18n } = useTranslation();
  return (
    <TodayCard
      title={t("today.journal.title")}
      emptyText={t("today.journal.empty")}
      empty={items.length === 0}
      more={{ to: "/journal", label: t("today.journal.more") }}
    >
      {items.map((entry) => (
        <TodayRow key={entry.id}>
          {/* A preview: the title in full, or the first two lines of the body. */}
          <Typography
            variant="body1"
            sx={{ overflowWrap: "anywhere", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}
          >
            {entry.title ?? entry.body}
          </Typography>
          <Typography variant="body2" color="text.secondary" component="div">
            {formatDay(entry.happenedOn, i18n.language, { dateStyle: "medium" })}
            {entry.people.map((person) => (
              <span key={person.id}>
                {" · "}
                <PersonLink id={person.id} name={person.displayName} />
              </span>
            ))}
          </Typography>
        </TodayRow>
      ))}
    </TodayCard>
  );
}
