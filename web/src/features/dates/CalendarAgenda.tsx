import CakeOutlinedIcon from "@mui/icons-material/CakeOutlined";
import NotificationsNoneIcon from "@mui/icons-material/NotificationsNone";
import type { CalendarItem } from "@philotes/shared";
import { List, ListItemButton, ListItemIcon, ListItemText, ListSubheader, Paper } from "@mui/material";
import { Fragment } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { calendarItemHref, calendarItemText, formatDay } from "./format";

/** Phone view of a month: the days that have something, as a list. */
export function CalendarAgenda({ items, today }: { items: CalendarItem[]; today: string }) {
  const { t, i18n } = useTranslation();
  const days = [...new Set(items.map((item) => item.date))];
  return (
    <Paper variant="outlined">
      <List aria-label={t("dates.calendar.title")} disablePadding>
        {days.map((day) => (
          <Fragment key={day}>
            <ListSubheader sx={{ color: day === today ? "primary.main" : undefined, lineHeight: 2.5 }}>
              {formatDay(day, i18n.language, { weekday: "long", day: "numeric", month: "long" })}
            </ListSubheader>
            {items
              .filter((item) => item.date === day)
              .map((item) => (
                <ListItemButton
                  key={item.type === "date" ? item.importantDateId : item.reminderId}
                  component={Link}
                  to={calendarItemHref(item)}
                  divider
                >
                  <ListItemIcon sx={{ minWidth: 36 }}>
                    {item.type === "date" ? <CakeOutlinedIcon fontSize="small" /> : <NotificationsNoneIcon fontSize="small" />}
                  </ListItemIcon>
                  <ListItemText
                    primary={calendarItemText(t, item)}
                    slotProps={{ primary: { sx: { overflowWrap: "anywhere" } } }}
                  />
                </ListItemButton>
              ))}
          </Fragment>
        ))}
      </List>
    </Paper>
  );
}
