import AddIcon from "@mui/icons-material/Add";
import type { JournalEntry } from "@philotes/shared";
import { Box, Button, Paper, Typography } from "@mui/material";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router";
import { apiErrorMessage } from "../../components/apiErrorMessage";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";
import { LoadingState } from "../../components/LoadingState";
import { MainContainer } from "../../components/MainContainer";
import { PageHeader } from "../../components/PageHeader";
import type { PersonOption } from "../../components/PersonPicker";
import { usePerson } from "../people/api";
import { useDebouncedValue } from "../people/useDebouncedValue";
import { useDeleteJournalEntry, useJournalTimeline, type JournalFilters as Filters } from "./api";
import { formatMonth } from "../dates/format";
import { groupByMonth } from "./dates";
import { JournalEntryCard } from "./JournalEntryCard";
import { JournalEntryDialog } from "./JournalEntryDialog";
import { JournalFilters } from "./JournalFilters";

/** The journal: a timeline grouped by month, with filters, "load more" and add/edit/delete. */
export default function JournalPage() {
  const { t, i18n } = useTranslation();
  const [searchParams, setSearchParams] = useSearchParams();
  const personId = searchParams.get("personId") ?? undefined;
  // `?q=` arrives from a journal result of the global search.
  const [filters, setFilters] = useState<Omit<Filters, "personId">>(() => ({ q: searchParams.get("q") ?? undefined }));
  const [picked, setPicked] = useState<PersonOption | null>(null);
  const [editing, setEditing] = useState<JournalEntry | "new" | null>(null);
  const [deleting, setDeleting] = useState<JournalEntry | null>(null);
  const remove = useDeleteJournalEntry();

  const applied = { ...filters, q: useDebouncedValue(filters.q), personId };
  const timeline = useJournalTimeline(applied);
  const entries = timeline.data?.pages.flatMap((page) => page.items) ?? [];
  const hasFilters = Object.values({ ...filters, personId }).some(Boolean);

  // A person arriving only through the URL (Person page, links) gets the name from the people query.
  const linked = usePerson(personId ?? "");
  const person: PersonOption | null = !personId
    ? null
    : picked?.id === personId
      ? picked
      : { id: personId, displayName: linked.data?.displayName ?? "" };

  const closeDelete = () => {
    setDeleting(null);
    remove.reset();
  };

  return (
    <MainContainer>
      <PageHeader
        title={t("journal.title")}
        actions={
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => setEditing("new")}>
            {t("journal.new")}
          </Button>
        }
      />
      <JournalFilters
        filters={{ ...filters, personId }}
        person={person}
        onChange={({ personId: _ignored, ...rest }) => setFilters(rest)}
        onPersonChange={(next) => {
          setPicked(next);
          setSearchParams(next ? { personId: next.id } : {}, { replace: true });
        }}
      />
      {timeline.isPending ? (
        <LoadingState />
      ) : timeline.isError ? (
        <ErrorState error={timeline.error} onRetry={() => void timeline.refetch()} />
      ) : entries.length === 0 ? (
        <EmptyState
          title={t(hasFilters ? "journal.empty.filteredTitle" : "journal.empty.title")}
          description={t(hasFilters ? "journal.empty.filteredDescription" : "journal.empty.description")}
        />
      ) : (
        <Box sx={{ display: "grid", gap: 3 }}>
          {groupByMonth(entries).map((group) => (
            <Box component="section" key={group.month} aria-labelledby={`journal-month-${group.month}`}>
              <Typography variant="subtitle2" component="h2" color="text.secondary" id={`journal-month-${group.month}`} sx={{ mb: 1 }}>
                {formatMonth(group.month, i18n.language)}
              </Typography>
              <Paper>
                <Box component="ul" sx={{ m: 0, p: 0, display: "grid", gap: 0.5 }}>
                  {group.entries.map((entry) => (
                    <JournalEntryCard key={entry.id} entry={entry} onEdit={setEditing} onDelete={setDeleting} />
                  ))}
                </Box>
              </Paper>
            </Box>
          ))}
          {timeline.hasNextPage && (
            <Button variant="outlined" onClick={() => void timeline.fetchNextPage()} loading={timeline.isFetchingNextPage} sx={{ justifySelf: "center" }}>
              {t("journal.loadMore")}
            </Button>
          )}
        </Box>
      )}

      {editing && <JournalEntryDialog entry={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
      <ConfirmDialog
        open={deleting !== null}
        title={t("journal.delete.title")}
        message={t("journal.delete.message")}
        confirmLabel={t("common.delete")}
        destructive
        loading={remove.isPending}
        error={remove.isError ? apiErrorMessage(t, remove.error, "journal") : undefined}
        onConfirm={() => deleting && remove.mutate(deleting.id, { onSuccess: closeDelete })}
        onClose={closeDelete}
      />
    </MainContainer>
  );
}
