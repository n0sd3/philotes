import AddIcon from "@mui/icons-material/Add";
import { Box, Button } from "@mui/material";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link as RouterLink, useNavigate } from "react-router";
import { useMe } from "../../app/auth";
import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";
import { LoadingState } from "../../components/LoadingState";
import { MainContainer } from "../../components/MainContainer";
import { PageHeader } from "../../components/PageHeader";
import { JournalEntryDialog } from "../journal/JournalEntryDialog";
import { PersonFormDialog } from "../people/PersonFormDialog";
import { useToday } from "./api";
import { KeepInTouchCard, RecentJournalCard, RemindersCard, UpcomingDatesCard } from "./TodayBlocks";

type Dialog = "person" | "journal" | null;

/** Home screen: what needs attention today, in one column on phones and two from the medium breakpoint. */
export default function TodayPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const me = useMe();
  const today = useToday();
  const [dialog, setDialog] = useState<Dialog>(null);
  const name = me.data?.displayName;
  const addPerson = (
    <Button variant="contained" startIcon={<AddIcon />} onClick={() => setDialog("person")}>
      {t("today.addPerson")}
    </Button>
  );

  return (
    <MainContainer>
      <PageHeader
        keepVisible
        title={name ? t("today.greeting", { name }) : t("today.title")}
        subtitle={t("today.subtitle")}
        actions={
          today.data && today.data.peopleTotal > 0 ? (
            <>
              <Button variant="outlined" startIcon={<AddIcon />} onClick={() => setDialog("journal")}>
                {t("today.addJournal")}
              </Button>
              {addPerson}
            </>
          ) : undefined
        }
      />
      {today.isPending ? (
        <LoadingState />
      ) : today.isError ? (
        <ErrorState error={today.error} onRetry={() => void today.refetch()} />
      ) : today.data.peopleTotal === 0 ? (
        <EmptyState
          title={t("today.firstSteps.title")}
          description={t("today.firstSteps.description")}
          action={
            <Box sx={{ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: 1 }}>
              <Button variant="outlined" component={RouterLink} to="/import-export">
                {t("today.firstSteps.import")}
              </Button>
              {addPerson}
            </Box>
          }
        />
      ) : (
        <Box sx={{ display: "grid", gridTemplateColumns: { xs: "minmax(0, 1fr)", md: "repeat(2, minmax(0, 1fr))" }, gap: 2 }}>
          <UpcomingDatesCard items={today.data.upcomingDates} />
          <RemindersCard items={today.data.reminders} />
          <KeepInTouchCard items={today.data.keepInTouch} />
          <RecentJournalCard items={today.data.recentJournal} />
        </Box>
      )}
      {dialog === "person" && (
        <PersonFormDialog person={null} onClose={() => setDialog(null)} onSaved={(person) => navigate(`/people/${person.id}`)} />
      )}
      {dialog === "journal" && <JournalEntryDialog entry={null} onClose={() => setDialog(null)} />}
    </MainContainer>
  );
}
