import type { IcloudAccount, IcloudCalendar, IcloudCalendarList, IcloudEvent, IcloudEventList, IcloudPartFailure } from "@philotes/shared";
import type { UseQueryResult } from "@tanstack/react-query";
import { Alert, Box, Button, Link as MuiLink, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { icloudErrorMessage } from "./errors";

type Props = {
  accounts: IcloudAccount[];
  calendars: UseQueryResult<IcloudCalendarList>;
  events: UseQueryResult<IcloudEventList>;
  /** The event the owner had open is gone from iCloud. */
  gone: boolean;
  onDismissGone: () => void;
  onOpen: (event: IcloudEvent) => void;
};

const AUTH = new Set(["ICLOUD_ACCOUNT_AUTH_ERROR", "ICLOUD_AUTH_FAILED"]);

/** What the calendar page says about iCloud: loading, a failed read, parts that failed, repeating events it could not place. */
export function CalendarNotices({ accounts, calendars, events, gone, onDismissGone, onOpen }: Props) {
  const { t } = useTranslation();
  const calendarList: IcloudCalendar[] = calendars.data?.items ?? [];
  const failures = [...(calendars.data?.failures ?? []), ...(events.data?.failures ?? [])].filter(
    (f, i, all) => all.findIndex((o) => o.accountId === f.accountId && o.calendarId === f.calendarId && o.code === f.code) === i,
  );
  const name = (f: IcloudPartFailure) =>
    calendarList.find((c) => c.id === f.calendarId)?.name ?? accounts.find((a) => a.id === f.accountId)?.appleId ?? t("icloud.calendar.calendarFallback");
  const reason = (f: IcloudPartFailure) => (f.failure ? t([`icloud.failure.${f.failure}`, "icloud.failure.UNKNOWN"]) : t([`icloud.errors.${f.code}`, "icloud.errors.ICLOUD_UNAVAILABLE"]));
  const failed = events.isError ? events : calendars.isError ? calendars : null;
  const loading = events.isPending && events.fetchStatus !== "idle";
  const retry = (
    <Button
      color="inherit"
      size="small"
      onClick={() => {
        void calendars.refetch();
        void events.refetch();
      }}
    >
      {t("icloud.calendar.retry")}
    </Button>
  );

  return (
    <Box sx={{ display: "grid", gap: 1, mb: 2 }}>
      {loading && (
        <Typography variant="caption" color="text.secondary" aria-live="polite">
          {t("icloud.calendar.loading")}
        </Typography>
      )}
      {gone && (
        <Alert severity="info" onClose={onDismissGone}>
          {t("icloud.calendar.gone")}
        </Alert>
      )}
      {failed && (
        <Alert severity="warning" action={retry}>
          {icloudErrorMessage(t, failed.error)}
        </Alert>
      )}
      {failures.length > 0 && (
        <Alert severity="warning" action={retry}>
          {failures.map((f) => (
            <Box key={`${f.accountId}/${f.calendarId}/${f.code}`} sx={{ overflowWrap: "anywhere" }}>
              {AUTH.has(f.code) ? (
                <>
                  {t("icloud.calendar.refusedPassword", { name: name(f) })}{" "}
                  <MuiLink component={Link} to="/connections">
                    {t("icloud.calendar.fixInConnections")}
                  </MuiLink>
                </>
              ) : (
                t("icloud.calendar.couldNotRead", { name: name(f), reason: reason(f) })
              )}
            </Box>
          ))}
        </Alert>
      )}
      {(events.data?.unplaced.length ?? 0) > 0 && (
        <Alert severity="info">
          <Typography variant="body2">{t("icloud.calendar.unplaced")}</Typography>
          <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1, mt: 1 }}>
            {events.data?.unplaced.map((e) => (
              <Button key={e.key} size="small" onClick={() => onOpen(e)} sx={{ maxWidth: "100%", overflowWrap: "anywhere", textAlign: "left" }}>
                {e.title || t("icloud.noTitle")}
              </Button>
            ))}
          </Box>
        </Alert>
      )}
    </Box>
  );
}
