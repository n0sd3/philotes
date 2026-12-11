import AddIcon from "@mui/icons-material/Add";
import DeleteOutlinedIcon from "@mui/icons-material/DeleteOutlined";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import type { ImportantDate } from "@philotes/shared";
import { Box, Button, IconButton, List, ListItem, ListItemText, Paper, Typography } from "@mui/material";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { apiErrorMessage } from "../../components/apiErrorMessage";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";
import { LoadingState } from "../../components/LoadingState";
import { useDeleteImportantDate, usePersonDates } from "./api";
import { formatMonthDay, importantDateTitle, whenText, yearsText } from "./format";
import { ImportantDateFormDialog } from "./ImportantDateFormDialog";

/** Important dates of a person on the Person page: next occurrence, age, add/edit/delete. */
export default function PersonSection({ personId }: { personId: string }) {
  const { t, i18n } = useTranslation();
  const dates = usePersonDates(personId);
  const remove = useDeleteImportantDate();
  const [editing, setEditing] = useState<ImportantDate | "new" | null>(null);
  const [deleting, setDeleting] = useState<ImportantDate | null>(null);

  const closeDelete = () => {
    setDeleting(null);
    remove.reset();
  };

  const describe = (date: ImportantDate) =>
    [
      formatMonthDay(date.month, date.day, date.year, i18n.language),
      whenText(t, date.daysUntil),
      yearsText(t, date.kind, date.years),
    ]
      .filter(Boolean)
      .join(" · ");

  return (
    <Paper variant="outlined" component="section" sx={{ p: 2 }}>
      <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 1, mb: 1 }}>
        <Typography variant="h6" component="h2" sx={{ flex: 1, minWidth: 0 }}>
          {t("dates.personSection.title")}
        </Typography>
        <Button startIcon={<AddIcon />} onClick={() => setEditing("new")}>
          {t("dates.personSection.add")}
        </Button>
      </Box>
      {dates.isPending ? (
        <LoadingState />
      ) : dates.isError ? (
        <ErrorState error={dates.error} onRetry={() => void dates.refetch()} />
      ) : dates.data.items.length === 0 ? (
        <EmptyState title={t("dates.personSection.empty")} />
      ) : (
        <List aria-label={t("dates.personSection.title")} disablePadding>
          {dates.data.items.map((date) => {
            const name = importantDateTitle(t, date);
            return (
              <ListItem
                key={date.id}
                divider
                disableGutters
                secondaryAction={
                  <Box sx={{ display: "flex" }}>
                    <IconButton aria-label={t("dates.personSection.editNamed", { name })} onClick={() => setEditing(date)}>
                      <EditOutlinedIcon />
                    </IconButton>
                    <IconButton
                      edge="end"
                      aria-label={t("dates.personSection.deleteNamed", { name })}
                      onClick={() => setDeleting(date)}
                    >
                      <DeleteOutlinedIcon />
                    </IconButton>
                  </Box>
                }
                sx={{ pr: 11 }}
              >
                <ListItemText
                  primary={name}
                  secondary={[describe(date), date.notes].filter(Boolean).join(" — ")}
                  slotProps={{ primary: { sx: { overflowWrap: "anywhere" } }, secondary: { sx: { overflowWrap: "anywhere" } } }}
                />
              </ListItem>
            );
          })}
        </List>
      )}

      {editing && (
        <ImportantDateFormDialog personId={personId} date={editing === "new" ? null : editing} onClose={() => setEditing(null)} />
      )}
      <ConfirmDialog
        open={deleting !== null}
        title={t("dates.personSection.delete.title")}
        message={t("dates.personSection.delete.message", { name: deleting ? importantDateTitle(t, deleting) : "" })}
        confirmLabel={t("common.delete")}
        destructive
        loading={remove.isPending}
        error={remove.isError ? apiErrorMessage(t, remove.error, "dates") : undefined}
        onConfirm={() => deleting && remove.mutate(deleting.id, { onSuccess: closeDelete })}
        onClose={closeDelete}
      />
    </Paper>
  );
}
