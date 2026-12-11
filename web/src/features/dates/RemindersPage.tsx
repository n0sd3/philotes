import AddIcon from "@mui/icons-material/Add";
import CheckCircleOutlineIcon from "@mui/icons-material/CheckCircleOutlined";
import DeleteOutlinedIcon from "@mui/icons-material/DeleteOutlined";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import ReplayIcon from "@mui/icons-material/Replay";
import type { Reminder, ReminderStatus } from "@philotes/shared";
import { Box, Button, Chip, IconButton, Link as MuiLink, List, ListItem, ListItemText, Paper, Tab, Tabs } from "@mui/material";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { apiErrorMessage } from "../../components/apiErrorMessage";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";
import { LoadingState } from "../../components/LoadingState";
import { PageHeader } from "../../components/PageHeader";
import { useReminderAction, useReminders } from "./api";
import { formatDay } from "./format";
import { ReminderFormDialog } from "./ReminderFormDialog";

/** Free reminders: open and done tabs, overdue highlighted, add/edit, mark done, reopen, delete. */
export default function RemindersPage() {
  const { t, i18n } = useTranslation();
  const [status, setStatus] = useState<Exclude<ReminderStatus, "all">>("open");
  const reminders = useReminders(status);
  const action = useReminderAction();
  const remove = useReminderAction();
  const [editing, setEditing] = useState<Reminder | "new" | null>(null);
  const [deleting, setDeleting] = useState<Reminder | null>(null);

  const closeDelete = () => {
    setDeleting(null);
    remove.reset();
  };

  const newButton = (
    <Button variant="contained" startIcon={<AddIcon />} onClick={() => setEditing("new")}>
      {t("dates.reminders.new")}
    </Button>
  );

  const secondary = (reminder: Reminder) => (
    <>
      {[
        t("dates.reminders.due", { date: formatDay(reminder.dueOn, i18n.language) }),
        reminder.recurrence !== "none" && t(`dates.reminders.recurrence.${reminder.recurrence}`),
        reminder.notes,
      ]
        .filter(Boolean)
        .join(" · ")}
      {reminder.person && (
        <>
          {" · "}
          <MuiLink component={Link} to={`/people/${reminder.person.id}`}>
            {reminder.person.displayName}
          </MuiLink>
        </>
      )}
    </>
  );

  return (
    <>
      <PageHeader title={t("dates.reminders.title")} actions={newButton} />
      <Tabs value={status} onChange={(_, value: typeof status) => setStatus(value)} aria-label={t("dates.reminders.tabs.label")} sx={{ mb: 2 }}>
        <Tab value="open" label={t("dates.reminders.tabs.open")} />
        <Tab value="done" label={t("dates.reminders.tabs.done")} />
      </Tabs>
      {action.isError && (
        <Box sx={{ mb: 2 }}>
          <ErrorState error={action.error} />
        </Box>
      )}
      {reminders.isPending ? (
        <LoadingState />
      ) : reminders.isError ? (
        <ErrorState error={reminders.error} onRetry={() => void reminders.refetch()} />
      ) : reminders.data.items.length === 0 ? (
        status === "open" ? (
          <EmptyState title={t("dates.reminders.empty.open")} description={t("dates.reminders.empty.openDescription")} />
        ) : (
          <EmptyState title={t("dates.reminders.empty.done")} />
        )
      ) : (
        <Paper variant="outlined">
          <List aria-label={t("dates.reminders.title")}>
            {reminders.data.items.map((reminder) => {
              const title = reminder.title;
              return (
                <ListItem
                  key={reminder.id}
                  divider
                  secondaryAction={
                    <Box sx={{ display: "flex" }}>
                      {reminder.doneAt ? (
                        <IconButton aria-label={t("dates.reminders.reopen", { title })} onClick={() => action.mutate({ id: reminder.id, action: "reopen" })}>
                          <ReplayIcon />
                        </IconButton>
                      ) : (
                        <IconButton aria-label={t("dates.reminders.markDone", { title })} onClick={() => action.mutate({ id: reminder.id, action: "done" })}>
                          <CheckCircleOutlineIcon />
                        </IconButton>
                      )}
                      <IconButton aria-label={t("dates.reminders.editNamed", { title })} onClick={() => setEditing(reminder)}>
                        <EditOutlinedIcon />
                      </IconButton>
                      <IconButton edge="end" aria-label={t("dates.reminders.deleteNamed", { title })} onClick={() => setDeleting(reminder)}>
                        <DeleteOutlinedIcon />
                      </IconButton>
                    </Box>
                  }
                  sx={{ pr: 18 }}
                >
                  <ListItemText
                    primary={
                      <>
                        {title}
                        {reminder.overdue && <Chip label={t("dates.reminders.overdue")} color="error" size="small" variant="outlined" sx={{ ml: 1 }} />}
                      </>
                    }
                    secondary={secondary(reminder)}
                    slotProps={{
                      primary: { sx: { overflowWrap: "anywhere" } },
                      secondary: { sx: { overflowWrap: "anywhere", color: reminder.overdue ? "error.main" : undefined } },
                    }}
                  />
                </ListItem>
              );
            })}
          </List>
        </Paper>
      )}

      {editing && <ReminderFormDialog reminder={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
      <ConfirmDialog
        open={deleting !== null}
        title={t("dates.reminders.delete.title")}
        message={t("dates.reminders.delete.message", { title: deleting?.title })}
        confirmLabel={t("common.delete")}
        destructive
        loading={remove.isPending}
        error={remove.isError ? apiErrorMessage(t, remove.error, "dates") : undefined}
        onConfirm={() => deleting && remove.mutate({ id: deleting.id, action: "delete" }, { onSuccess: closeDelete })}
        onClose={closeDelete}
      />
    </>
  );
}
