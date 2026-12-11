import AddIcon from "@mui/icons-material/Add";
import type { JournalEntry } from "@philotes/shared";
import { Box, Button, Paper, Typography } from "@mui/material";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link as RouterLink } from "react-router";
import { apiErrorMessage } from "../../components/apiErrorMessage";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { ErrorState } from "../../components/ErrorState";
import { LoadingState } from "../../components/LoadingState";
import { usePerson } from "../people/api";
import { useDeleteJournalEntry, usePersonJournal } from "./api";
import { JournalEntryCard } from "./JournalEntryCard";
import { JournalEntryDialog } from "./JournalEntryDialog";

const LATEST = 5;

/** Section of the Person page: the latest entries with this person, a quick add and a link to the full journal. */
export default function PersonSection({ personId }: { personId: string }) {
  const { t } = useTranslation();
  const journal = usePersonJournal(personId, LATEST);
  const remove = useDeleteJournalEntry();
  const [editing, setEditing] = useState<JournalEntry | "new" | null>(null);
  const [deleting, setDeleting] = useState<JournalEntry | null>(null);
  const items = journal.data?.items ?? [];
  // Already cached by the Person page.
  const knownName = usePerson(personId).data?.displayName ?? "";

  const closeDelete = () => {
    setDeleting(null);
    remove.reset();
  };

  return (
    <Paper variant="outlined" component="section" aria-labelledby="journal-section-title" sx={{ p: 2 }}>
      <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 1, mb: 1 }}>
        <Typography variant="h6" component="h2" id="journal-section-title" sx={{ flex: "1 1 auto" }}>
          {t("journal.personSection.title")}
        </Typography>
        <Button size="small" startIcon={<AddIcon />} onClick={() => setEditing("new")}>
          {t("journal.new")}
        </Button>
      </Box>
      {journal.isPending ? (
        <LoadingState />
      ) : journal.isError ? (
        <ErrorState error={journal.error} onRetry={() => void journal.refetch()} />
      ) : items.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          {t("journal.personSection.empty")}
        </Typography>
      ) : (
        <>
          <Box component="ul" sx={{ m: 0, p: 0 }}>
            {items.map((entry) => (
              <JournalEntryCard key={entry.id} entry={entry} onEdit={setEditing} onDelete={setDeleting} />
            ))}
          </Box>
          <Button component={RouterLink} to={`/journal?personId=${personId}`} size="small" sx={{ mt: 1 }}>
            {t("journal.personSection.viewAll", { count: journal.data.total })}
          </Button>
        </>
      )}

      {editing && (
        <JournalEntryDialog
          entry={editing === "new" ? null : editing}
          initialPeople={[{ id: personId, displayName: knownName }]}
          onClose={() => setEditing(null)}
        />
      )}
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
    </Paper>
  );
}
