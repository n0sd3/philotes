import ChevronLeftIcon from "@mui/icons-material/ChevronLeft";
import ChevronRightIcon from "@mui/icons-material/ChevronRight";
import type { IcloudEvent } from "@philotes/shared";
import { Box, Button, IconButton, Typography, useMediaQuery, useTheme } from "@mui/material";
import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";
import { LoadingState } from "../../components/LoadingState";
import { MainContainer } from "../../components/MainContainer";
import { PageHeader } from "../../components/PageHeader";
import { useIcloudAccounts, useIcloudCalendars, useIcloudEvents } from "../icloud/api";
import { CalendarChooser } from "../icloud/CalendarChooser";
import { CalendarNotices } from "../icloud/CalendarNotices";
import { EventDialog, type EventTarget } from "../icloud/EventDialog";
import type { IcloudView } from "../icloud/EventLine";
import { useCalendar } from "./api";
import { CalendarAgenda } from "./CalendarAgenda";
import { CalendarGrid } from "./CalendarGrid";
import { formatMonth, shiftMonth } from "./format";

/** Month view of important dates and reminders: a grid on desktop, an agenda list on phones. */
export default function CalendarPage() {
  const { t, i18n } = useTranslation();
  const desktop = useMediaQuery(useTheme().breakpoints.up("md"));
  // null: the current month in the account timezone, as the server sees it.
  const [month, setMonth] = useState<string | null>(null);
  const calendar = useCalendar(month);
  const data = calendar.data;

  // Nothing of iCloud is asked, or shown, until an account exists: without one the page is what it always was.
  const queryClient = useQueryClient();
  const accounts = useIcloudAccounts();
  const accountList = useMemo(() => accounts.data?.items ?? [], [accounts.data]);
  const hasAccount = accountList.length > 0;
  const icloudCalendars = useIcloudCalendars(hasAccount);
  const icloudEvents = useIcloudEvents(data?.month, hasAccount);
  const calendarList = useMemo(() => icloudCalendars.data?.items ?? [], [icloudCalendars.data]);
  const [chooser, setChooser] = useState(false);
  const [dialog, setDialog] = useState<EventTarget | null>(null);
  const [gone, setGone] = useState(false);
  const canCreate = calendarList.some((c) => !c.readOnly);
  const icloud: IcloudView | undefined = useMemo(
    () =>
      hasAccount
        ? {
            events: icloudEvents.data?.items ?? [],
            calendars: new Map(calendarList.map((c) => [c.id, c])),
            onOpen: (event: IcloudEvent) => setDialog({ kind: "open", event }),
          }
        : undefined,
    [hasAccount, icloudEvents.data, calendarList],
  );
  const eventGone = useCallback(() => {
    setDialog(null);
    setGone(true);
    void queryClient.invalidateQueries({ queryKey: ["icloud", "events"] });
  }, [queryClient]);

  const navigation = data && (
    <Box sx={{ display: "flex", alignItems: "center", gap: 0.5 }}>
      <IconButton aria-label={t("dates.calendar.previous")} onClick={() => setMonth(shiftMonth(data.month, -1))}>
        <ChevronLeftIcon />
      </IconButton>
      <Typography component="h2" variant="subtitle1" sx={{ minWidth: 0, textAlign: "center" }}>
        {formatMonth(data.month, i18n.language)}
      </Typography>
      <IconButton aria-label={t("dates.calendar.next")} onClick={() => setMonth(shiftMonth(data.month, 1))}>
        <ChevronRightIcon />
      </IconButton>
      <Button variant="outlined" onClick={() => setMonth(data.today.slice(0, 7))} disabled={data.month === data.today.slice(0, 7)}>
        {t("dates.calendar.today")}
      </Button>
    </Box>
  );
  const actions = (
    <>
      {navigation}
      {hasAccount && (
        <Button variant="outlined" onClick={() => setChooser(true)}>
          {t("icloud.calendar.chooser")}
        </Button>
      )}
      {canCreate && (
        <Button variant="contained" onClick={() => setDialog({ kind: "create" })}>
          {t("icloud.calendar.newEvent")}
        </Button>
      )}
    </>
  );

  return (
    <MainContainer>
      <PageHeader title={t("dates.calendar.title")} actions={actions} />
      {hasAccount && (
        <CalendarNotices
          accounts={accountList}
          calendars={icloudCalendars}
          events={icloudEvents}
          gone={gone}
          onDismissGone={() => setGone(false)}
          onOpen={(event) => setDialog({ kind: "open", event })}
        />
      )}
      {calendar.isPending ? (
        <LoadingState />
      ) : calendar.isError ? (
        <ErrorState error={calendar.error} onRetry={() => void calendar.refetch()} />
      ) : desktop ? (
        <CalendarGrid month={calendar.data.month} items={calendar.data.items} today={calendar.data.today} icloud={icloud} />
      ) : calendar.data.items.length === 0 && (icloud?.events.length ?? 0) === 0 && !(hasAccount && icloudEvents.isPending) ? (
        <EmptyState title={t("dates.calendar.empty")} />
      ) : (
        <CalendarAgenda items={calendar.data.items} today={calendar.data.today} month={calendar.data.month} icloud={icloud} />
      )}
      {chooser && <CalendarChooser onClose={() => setChooser(false)} />}
      {dialog && <EventDialog target={dialog} calendars={calendarList} today={data?.today ?? ""} onClose={() => setDialog(null)} onGone={eventGone} />}
    </MainContainer>
  );
}
