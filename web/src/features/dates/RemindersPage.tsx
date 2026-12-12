import AddIcon from "@mui/icons-material/Add";
import CheckCircleOutlineIcon from "@mui/icons-material/CheckCircleOutlined";
import DeleteOutlinedIcon from "@mui/icons-material/DeleteOutlined";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import ReplayIcon from "@mui/icons-material/Replay";
import type { Reminder, ReminderStatus } from "@philotes/shared";
import { Box, Button, Chip, Link as MuiLink, List, ListItem, ListItemText, Paper, Tab, Tabs } from "@mui/material";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router";
import { apiErrorMessage } from "../../components/apiErrorMessage";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";
import { LoadingState } from "../../components/LoadingState";
import { MainContainer } from "../../components/MainContainer";
import { PageHeader } from "../../components/PageHeader";
import { RowActionIconButton } from "../../components/RowActionIconButton";
import { AppleRemindersPanel } from "../apple/AppleRemindersPanel";
import { useAppleBridge } from "../apple/api";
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
  // Apple Reminders (through the iCloud bridge) get their own source, shown only once a bridge is linked.
  const bridge = useAppleBridge();
  const [search, setSearch] = useSearchParams();
  const hasBridge = !!bridge.data?.link;
  const source = hasBridge && search.get("source") === "apple" ? "apple" : "philotes";
  const [creatingApple, setCreatingApple] = useState(false);

  const closeDelete = () => {
    setDeleting(null);
    remove.reset();
  };

  const newButton = (
    <Button variant="contained" startIcon={<AddIcon />} onClick={() => (source === "apple" ? setCreatingApple(true) : setEditing("new"))}>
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
    <MainContainer>
      <PageHeader title={t("dates.reminders.title")} actions={newButton} />
      {hasBridge && (
        <Tabs
          value={source}
          onChange={(_, value: typeof source) =>
            setSearch((old) => {
              const next = new URLSearchParams(old);
              if (value === "apple") next.set("source", "apple");
              else next.delete("source");
              return next;
            })
          }
          aria-label={t("apple.source.label")}
          sx={{ mb: 2 }}
        >
          <Tab value="philotes" label={t("apple.source.philotes")} />
          <Tab value="apple" label={t("apple.source.apple")} />
        </Tabs>
      )}
      {source === "apple" ? (
        <AppleRemindersPanel creating={creatingApple} onCreateClose={() => setCreatingApple(false)} />
      ) : (
        <>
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
        <Paper>
          <List aria-label={t("dates.reminders.title")} sx={{ p: 0.5 }}>
            {reminders.data.items.map((reminder) => {
              const title = reminder.title;
              return (
                <ListItem key={reminder.id} sx={{ gap: 1, pr: 1 }}>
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
                    sx={{ minWidth: 0 }}
                  />
                  <Box sx={{ display: "flex", flexShrink: 0 }}>
                    {reminder.doneAt ? (
                      <RowActionIconButton aria-label={t("dates.reminders.reopen", { title })} onClick={() => action.mutate({ id: reminder.id, action: "reopen" })}>
                        <ReplayIcon />
                      </RowActionIconButton>
                    ) : (
                      <RowActionIconButton aria-label={t("dates.reminders.markDone", { title })} onClick={() => action.mutate({ id: reminder.id, action: "done" })}>
                        <CheckCircleOutlineIcon />
                      </RowActionIconButton>
                    )}
                    <RowActionIconButton aria-label={t("dates.reminders.editNamed", { title })} onClick={() => setEditing(reminder)}>
                      <EditOutlinedIcon />
                    </RowActionIconButton>
                    <RowActionIconButton aria-label={t("dates.reminders.deleteNamed", { title })} onClick={() => setDeleting(reminder)}>
                      <DeleteOutlinedIcon />
                    </RowActionIconButton>
                  </Box>
                </ListItem>
              );
            })}
          </List>
        </Paper>
      )}

        </>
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
    </MainContainer>
  );
}
