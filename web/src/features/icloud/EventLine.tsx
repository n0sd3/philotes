import type { IcloudCalendar, IcloudEvent } from "@philotes/shared";
import { Box, Link as MuiLink } from "@mui/material";
import { useTranslation } from "react-i18next";
import { useAccountTimeZone } from "../../app/auth";
import { CalendarDot } from "./CalendarDot";
import { eventTimeText, startTimeText } from "./events";

/** What the calendar page hands to the grid and the agenda to show iCloud events. */
export type IcloudView = {
  events: IcloudEvent[];
  calendars: ReadonlyMap<string, IcloudCalendar>;
  onOpen: (event: IcloudEvent) => void;
};

/** A line of an iCloud event in a day cell of the grid: dot, start time, title. It opens the event. */
export function EventLine({ event, day, view }: { event: IcloudEvent; day: string; view: IcloudView }) {
  const { t, i18n } = useTranslation();
  const timeZone = useAccountTimeZone();
  const calendar = view.calendars.get(event.calendarId);
  const title = event.title || t("icloud.noTitle");
  const time = startTimeText(event, day, i18n.language, timeZone);
  const label = t("icloud.calendar.eventLabel", {
    title,
    when: eventTimeText(event, i18n.language, timeZone, t("icloud.allDay")),
    calendar: calendar?.name ?? t("icloud.calendar.calendarFallback"),
  });
  return (
    <MuiLink
      component="button"
      type="button"
      variant="caption"
      underline="hover"
      aria-label={label}
      title={label}
      onClick={() => view.onOpen(event)}
      sx={{ display: "flex", alignItems: "flex-start", justifyContent: "flex-start", gap: "4px", width: "100%", minWidth: 0, textAlign: "left", color: "text.primary" }}
    >
      <Box component="span" sx={{ mt: "5px", display: "flex" }}>
        <CalendarDot color={calendar?.color} />
      </Box>
      {time && <Box component="span" sx={{ flexShrink: 0 }}>{time}</Box>}
      {/* One line, cut with an ellipsis; the full title stays in the accessible name. */}
      <Box component="span" sx={{ minWidth: 0, flex: "1 1 0", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", textAlign: "left" }}>
        {title}
      </Box>
    </MuiLink>
  );
}
