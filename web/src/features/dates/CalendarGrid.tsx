import type { CalendarItem } from "@philotes/shared";
import { Box, Link as MuiLink, Paper, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { px } from "../../theme/px";
import { EventLine, type IcloudView } from "../icloud/EventLine";
import { eventsOnDay } from "../icloud/events";
import tokens from "../../theme/tokens.json";
import { calendarItemHref, calendarItemText, calendarWeeks, formatDay, weekdayNames } from "./format";

const columns = { display: "grid", gridTemplateColumns: "repeat(7, minmax(0, 1fr))" } as const;

/** Desktop view of a month: seven equal columns that shrink with the page (no horizontal scrolling). */
export function CalendarGrid({ month, items, today, icloud }: { month: string; items: CalendarItem[]; today: string; icloud?: IcloudView }) {
  const { t, i18n } = useTranslation();
  return (
    <Paper sx={{ overflow: "hidden" }}>
      <Box sx={columns} aria-hidden>
        {weekdayNames(i18n.language).map((name) => (
          <Typography key={name} variant="caption" color="text.secondary" sx={{ p: 1, textAlign: "center" }}>
            {name}
          </Typography>
        ))}
      </Box>
      {calendarWeeks(month).map((week, w) => (
        <Box key={w} sx={{ ...columns, borderTop: (theme) => `1px solid ${theme.palette.divider}` }}>
          {week.map((day, d) => (
            <Box
              key={day ?? `empty-${d}`}
              role={day ? "group" : undefined}
              aria-label={day ? formatDay(day, i18n.language) : undefined}
              sx={{
                minWidth: 0,
                minHeight: "96px",
                p: 0.5,
                borderLeft: (theme) => (d === 0 ? "none" : `1px solid ${theme.palette.divider}`),
                bgcolor: day ? undefined : "action.hover",
              }}
            >
              {day && (
                <>
                  <Typography
                    variant="caption"
                    sx={{
                      display: "inline-block",
                      minWidth: "24px",
                      textAlign: "center",
                      borderRadius: px(tokens.radius.sm),
                      ...(day === today && { bgcolor: "primary.main", color: "primary.contrastText" }),
                    }}
                  >
                    {Number(day.slice(8))}
                  </Typography>
                  {items
                    .filter((item) => item.date === day)
                    .map((item) => (
                      <MuiLink
                        key={item.type === "date" ? item.importantDateId : item.reminderId}
                        component={Link}
                        to={calendarItemHref(item)}
                        variant="caption"
                        underline="hover"
                        title={calendarItemText(t, item)}
                        sx={{
                          display: "block",
                          overflowWrap: "anywhere",
                          color: item.type === "date" ? "brand.text" : "text.primary",
                          textDecoration: item.type === "reminder" && item.done ? "line-through" : undefined,
                        }}
                      >
                        {calendarItemText(t, item)}
                      </MuiLink>
                    ))}
                  {icloud && eventsOnDay(icloud.events, day).map((event) => <EventLine key={event.key} event={event} day={day} view={icloud} />)}
                </>
              )}
            </Box>
          ))}
        </Box>
      ))}
    </Paper>
  );
}
