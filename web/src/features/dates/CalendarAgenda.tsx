import CakeOutlinedIcon from "@mui/icons-material/CakeOutlined";
import NotificationsNoneIcon from "@mui/icons-material/NotificationsNone";
import type { CalendarItem } from "@philotes/shared";
import { Box, List, ListItemButton, ListItemIcon, ListItemText, ListSubheader, Paper } from "@mui/material";
import { Fragment } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { useAccountTimeZone } from "../../app/auth";
import { CalendarDot } from "../icloud/CalendarDot";
import type { IcloudView } from "../icloud/EventLine";
import { eventDays, eventsOnDay, eventTimeText } from "../icloud/events";
import { calendarItemHref, calendarItemText, formatDay } from "./format";

/** Phone view of a month: the days that have something, as a list. */
export function CalendarAgenda({ items, today, month, icloud }: { items: CalendarItem[]; today: string; month: string; icloud?: IcloudView }) {
  const { t, i18n } = useTranslation();
  const timeZone = useAccountTimeZone();
  const days = [...new Set([...items.map((item) => item.date), ...(icloud ? eventDays(icloud.events, month) : [])])].sort();
  return (
    <Paper>
      <List aria-label={t("dates.calendar.title")} sx={{ p: 0.5 }}>
        {days.map((day) => (
          <Fragment key={day}>
            <ListSubheader sx={{ color: day === today ? "brand.text" : undefined }}>
              {formatDay(day, i18n.language, { weekday: "long", day: "numeric", month: "long" })}
            </ListSubheader>
            {items
              .filter((item) => item.date === day)
              .map((item) => (
                <ListItemButton
                  key={item.type === "date" ? item.importantDateId : item.reminderId}
                  component={Link}
                  to={calendarItemHref(item)}
                >
                  <ListItemIcon sx={{ minWidth: "36px" }}>
                    {item.type === "date" ? <CakeOutlinedIcon fontSize="small" /> : <NotificationsNoneIcon fontSize="small" />}
                  </ListItemIcon>
                  <ListItemText
                    primary={calendarItemText(t, item)}
                    slotProps={{ primary: { sx: { overflowWrap: "anywhere" } } }}
                  />
                </ListItemButton>
              ))}
            {icloud &&
              eventsOnDay(icloud.events, day).map((event) => {
                const calendar = icloud.calendars.get(event.calendarId);
                const when = eventTimeText(event, i18n.language, timeZone, t("icloud.allDay"));
                return (
                  <ListItemButton key={event.key} onClick={() => icloud.onOpen(event)}>
                    <ListItemIcon sx={{ minWidth: "36px" }}>
                      <Box sx={{ display: "flex", justifyContent: "center", width: "20px" }}>
                        <CalendarDot color={calendar?.color} />
                      </Box>
                    </ListItemIcon>
                    <ListItemText
                      primary={event.title || t("icloud.noTitle")}
                      secondary={`${when} · ${calendar?.name ?? t("icloud.calendar.calendarFallback")}`}
                      slotProps={{ primary: { sx: { overflowWrap: "anywhere" } }, secondary: { sx: { overflowWrap: "anywhere" } } }}
                    />
                  </ListItemButton>
                );
              })}
          </Fragment>
        ))}
      </List>
    </Paper>
  );
}
