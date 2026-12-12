import ChevronLeftIcon from "@mui/icons-material/ChevronLeft";
import ChevronRightIcon from "@mui/icons-material/ChevronRight";
import { Box, Button, IconButton, Typography, useMediaQuery, useTheme } from "@mui/material";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";
import { LoadingState } from "../../components/LoadingState";
import { MainContainer } from "../../components/MainContainer";
import { PageHeader } from "../../components/PageHeader";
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

  return (
    <MainContainer>
      <PageHeader title={t("dates.calendar.title")} actions={navigation} />
      {calendar.isPending ? (
        <LoadingState />
      ) : calendar.isError ? (
        <ErrorState error={calendar.error} onRetry={() => void calendar.refetch()} />
      ) : desktop ? (
        <CalendarGrid month={calendar.data.month} items={calendar.data.items} today={calendar.data.today} />
      ) : calendar.data.items.length === 0 ? (
        <EmptyState title={t("dates.calendar.empty")} />
      ) : (
        <CalendarAgenda items={calendar.data.items} today={calendar.data.today} />
      )}
    </MainContainer>
  );
}
