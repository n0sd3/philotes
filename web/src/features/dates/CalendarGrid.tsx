import type { CalendarItem } from "@philotes/shared";
import { Box, Link as MuiLink, Paper, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { calendarItemHref, calendarItemText, calendarWeeks, formatDay, weekdayNames } from "./format";

const columns = { display: "grid", gridTemplateColumns: "repeat(7, minmax(0, 1fr))" } as const;

/** Desktop view of a month: seven equal columns that shrink with the page (no horizontal scrolling). */
export function CalendarGrid({ month, items, today }: { month: string; items: CalendarItem[]; today: string }) {
  const { t, i18n } = useTranslation();
  return (
    <Paper variant="outlined" sx={{ overflow: "hidden" }}>
      <Box sx={columns} aria-hidden>
        {weekdayNames(i18n.language).map((name) => (
          <Typography key={name} variant="caption" color="text.secondary" sx={{ p: 1, textAlign: "center" }}>
            {name}
          </Typography>
        ))}
      </Box>
      {calendarWeeks(month).map((week, w) => (
        <Box key={w} sx={{ ...columns, borderTop: 1, borderColor: "divider" }}>
          {week.map((day, d) => (
            <Box
              key={day ?? `empty-${d}`}
              role={day ? "group" : undefined}
              aria-label={day ? formatDay(day, i18n.language) : undefined}
              sx={{
                minWidth: 0,
                minHeight: 96,
                p: 0.5,
                borderLeft: d === 0 ? 0 : 1,
                borderColor: "divider",
                bgcolor: day ? undefined : "action.hover",
              }}
            >
              {day && (
                <>
                  <Typography
                    variant="caption"
                    sx={{
                      display: "inline-block",
                      minWidth: 24,
                      textAlign: "center",
                      borderRadius: 1,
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
                        noWrap
                        sx={{
                          display: "block",
                          color: item.type === "date" ? "primary.main" : "text.primary",
                          textDecoration: item.type === "reminder" && item.done ? "line-through" : undefined,
                        }}
                      >
                        {calendarItemText(t, item)}
                      </MuiLink>
                    ))}
                </>
              )}
            </Box>
          ))}
        </Box>
      ))}
    </Paper>
  );
}
