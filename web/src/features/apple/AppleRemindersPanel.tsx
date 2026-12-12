import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import DeleteOutlinedIcon from "@mui/icons-material/DeleteOutlined";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import FlagOutlinedIcon from "@mui/icons-material/FlagOutlined";
import RadioButtonUncheckedIcon from "@mui/icons-material/RadioButtonUnchecked";
import { Box, Button, Chip, List, ListItem, ListItemText, MenuItem, Paper, TextField } from "@mui/material";
import { appleReminderParamsSchema, appleReminderViews, type AppleReminder, type AppleReminderParams } from "@philotes/shared";
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ApiError } from "../../api/client";
import { apiErrorMessage } from "../../components/apiErrorMessage";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { EmptyState } from "../../components/EmptyState";
import { LoadingState } from "../../components/LoadingState";
import { RowActionIconButton } from "../../components/RowActionIconButton";
import { useDebouncedValue } from "../people/useDebouncedValue";
import { ActionSnackbar } from "./ActionSnackbar";
import { AppleGate, DataError } from "./AppleGate";
import { AppleReminderDialog } from "./AppleReminderDialog";
import { useAppleReminderLists, useAppleReminders, useDeleteAppleReminder, useUpdateAppleReminder } from "./api";
import { CalendarDot } from "../icloud/CalendarDot";
import { dueText, nestRows, priorityMarks } from "./helpers";
import type { Notice } from "./notice";

const codeOf = (error: unknown) => (error instanceof ApiError ? error.code : null);

/** "view:today" or "list:<id>": one select for Apple's views and the owner's lists. */
function paramsOf(choice: string, q: string): AppleReminderParams {
  const [kind, ...rest] = choice.split(":");
  const id = rest.join(":");
  return appleReminderParamsSchema.parse({ ...(kind === "list" ? { list: id } : { view: id }), ...(q && { q }) });
}

type Props = { creating: boolean; onCreateClose: () => void };

function Body({ creating, onCreateClose }: Props) {
  const { t, i18n } = useTranslation();
  const [choice, setChoice] = useState("view:all");
  const [text, setText] = useState("");
  const q = useDebouncedValue(text.trim());
  const params = useMemo(() => paramsOf(choice, q), [choice, q]);
  const lists = useAppleReminderLists();
  const reminders = useAppleReminders(params);
  const [editing, setEditing] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<AppleReminder | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  // What the owner just did, shown at once while the bridge answers: id -> completed.
  const [shown, setShown] = useState<Record<string, boolean>>({});
  const undoing = useRef(false);

  const listItems = lists.data?.items ?? [];
  const listName = (id: string | null) => listItems.find((l) => l.id === id)?.name;
  const items = reminders.data?.pages.flatMap((p) => p.items) ?? [];
  const rows = nestRows(items);
  const listSelected = params.list !== undefined;

  // A fresh list from the bridge is the truth again.
  useEffect(() => setShown({}), [reminders.dataUpdatedAt]);

  const update = useUpdateAppleReminder(
    (result, { id, input }) => {
      const isUndo = undoing.current;
      undoing.current = false;
      if (isUndo) return setNotice(null);
      if (result.advanced) return setNotice({ severity: "info", text: t("apple.reminders.advanced") });
      if (input.completed === undefined) return;
      const back = !input.completed;
      setNotice({
        severity: "success",
        text: t(input.completed ? "apple.reminders.completedDone" : "apple.reminders.reopenedDone"),
        undo: () => {
          undoing.current = true;
          setShown((s) => ({ ...s, [id]: back }));
          update.mutate({ id, input: { baseEtag: result.etag, completed: back } });
        },
      });
    },
    (error) => {
      undoing.current = false;
      setShown({});
      const code = codeOf(error);
      setNotice({ severity: code === "APPLE_REMINDER_CHANGED" ? "warning" : "error", text: code === "APPLE_REMINDER_CHANGED" ? t("apple.reminders.changedList") : code === "APPLE_NOT_FOUND" ? t("apple.reminders.gone") : apiErrorMessage(t, error, "apple") });
    },
  );
  const remove = useDeleteAppleReminder(
    () => {
      setDeleting(null);
      setNotice({ severity: "success", text: t("apple.reminders.deleted") });
    },
    (error) => {
      if (codeOf(error) === "APPLE_NOT_FOUND") {
        setDeleting(null);
        setNotice({ severity: "info", text: t("apple.reminders.gone") });
      }
    },
  );

  const toggle = (r: AppleReminder) => {
    // One write at a time: the undo bookkeeping (`undoing`) belongs to the one request in flight.
    if (!r.etag || update.isPending) return;
    setNotice(null); // an Undo of an earlier change must not race this one
    const completed = !(shown[r.id] ?? r.completed);
    setShown((s) => ({ ...s, [r.id]: completed }));
    update.mutate({ id: r.id, input: { baseEtag: r.etag, completed } });
  };

  const secondary = (r: AppleReminder, done: boolean) => {
    const due = dueText(r, i18n.language);
    const firstNote = r.notes.split("\n").find((l) => l.trim() !== "");
    const parts: ReactNode[] = [
      due && (
        <Box key="due" component="span" sx={{ color: r.overdue && !done ? "error.main" : undefined }}>
          {due}
        </Box>
      ),
      !listSelected && listName(r.listId),
      r.recurring && t("apple.reminders.repeats"),
      r.priority !== "none" && (
        <Box key="prio" component="span" role="img" aria-label={t(`apple.reminders.priority.${r.priority}`)}>
          {priorityMarks(r.priority)}
        </Box>
      ),
      r.flagged && <FlagOutlinedIcon key="flag" titleAccess={t("apple.reminders.flaggedIcon")} sx={{ fontSize: "1rem", verticalAlign: "text-bottom" }} />,
      r.parentId && !r.editable && t("apple.reminders.subtask"),
      firstNote,
    ].filter(Boolean);
    return parts.map((p, i) => (
      <Fragment key={i}>
        {i > 0 && " · "}
        {p}
      </Fragment>
    ));
  };

  // The lists feed the select and the new-reminder dialog: without them the controls would be empty, not honest.
  if (lists.isPending) return <LoadingState />;
  if (lists.isError) return <DataError error={lists.error} service="reminders" onRetry={() => void lists.refetch()} />;

  return (
    <>
      <Box sx={{ display: "flex", flexWrap: "wrap", gap: 2, mb: 2 }}>
        <TextField select label={t("apple.reminders.show")} value={choice} onChange={(e) => setChoice(e.target.value)} sx={{ flex: "1 1 240px", minWidth: 0 }}>
          {appleReminderViews.map((v) => (
            <MenuItem key={v} value={`view:${v}`}>
              {t(`apple.reminders.view.${v}`)}
            </MenuItem>
          ))}
          {listItems.map((l) => (
            <MenuItem key={l.id} value={`list:${l.id}`} sx={{ gap: 1, whiteSpace: "normal", overflowWrap: "anywhere" }}>
              <CalendarDot color={l.color} />
              {l.name}
              {!l.smart && ` (${l.openCount})`}
            </MenuItem>
          ))}
        </TextField>
        <TextField
          type="search"
          label={t("apple.reminders.search")}
          value={text}
          onChange={(e) => setText(e.target.value)}
          slotProps={{ htmlInput: { maxLength: 200 } }}
          sx={{ flex: "1 1 240px", minWidth: 0 }}
        />
      </Box>
      {reminders.isPending ? (
        <LoadingState />
      ) : reminders.isError ? (
        <DataError error={reminders.error} service="reminders" onRetry={() => void reminders.refetch()} />
      ) : rows.length === 0 ? (
        <Paper>
          <EmptyState title={t(q ? "apple.reminders.emptySearch" : "apple.reminders.empty")} />
        </Paper>
      ) : (
        <Paper>
          <List aria-label={t("apple.reminders.listLabel")} sx={{ p: 0.5 }}>
            {rows.map(({ reminder: r, depth }) => {
              const done = shown[r.id] ?? r.completed;
              const title = r.title || t("apple.reminders.noTitle");
              return (
                <ListItem key={r.id} sx={{ gap: 1, pr: 1, pl: depth === 1 ? 6 : undefined }}>
                  {r.editable && (
                    <RowActionIconButton aria-label={t(done ? "apple.reminders.reopen" : "apple.reminders.complete", { title })} disabled={update.isPending} onClick={() => toggle(r)}>
                      {done ? <CheckCircleIcon color="primary" /> : <RadioButtonUncheckedIcon />}
                    </RowActionIconButton>
                  )}
                  <ListItemText
                    primary={
                      <>
                        {title}
                        {r.overdue && !done && <Chip label={t("apple.reminders.overdue")} color="error" size="small" variant="outlined" sx={{ ml: 1 }} />}
                      </>
                    }
                    secondary={secondary(r, done)}
                    slotProps={{
                      primary: { sx: { overflowWrap: "anywhere", textDecoration: done ? "line-through" : undefined, color: done ? "text.secondary" : undefined } },
                      secondary: { sx: { overflowWrap: "anywhere" } },
                    }}
                    sx={{ minWidth: 0 }}
                  />
                  {r.editable && (
                    <Box sx={{ display: "flex", flexShrink: 0 }}>
                      <RowActionIconButton aria-label={t("apple.reminders.editNamed", { title })} onClick={() => setEditing(r.id)}>
                        <EditOutlinedIcon />
                      </RowActionIconButton>
                      <RowActionIconButton aria-label={t("apple.reminders.deleteNamed", { title })} onClick={() => setDeleting(r)}>
                        <DeleteOutlinedIcon />
                      </RowActionIconButton>
                    </Box>
                  )}
                </ListItem>
              );
            })}
          </List>
        </Paper>
      )}
      {reminders.hasNextPage && (
        <Box sx={{ mt: 2, textAlign: "center" }}>
          <Button variant="outlined" loading={reminders.isFetchingNextPage} onClick={() => void reminders.fetchNextPage()}>
            {t("apple.loadMore")}
          </Button>
        </Box>
      )}

      {(creating || editing !== null) && (
        <AppleReminderDialog
          id={creating ? null : editing}
          lists={listItems}
          onClose={() => (creating ? onCreateClose() : setEditing(null))}
          onNotice={setNotice}
        />
      )}
      <ConfirmDialog
        open={deleting !== null}
        title={t("apple.reminders.deleteTitle")}
        message={t("apple.reminders.deleteMessage") + (deleting?.hasSubtasks ? ` ${t("apple.reminders.deleteSubtasks")}` : "")}
        confirmLabel={t("common.delete")}
        destructive
        loading={remove.isPending}
        error={remove.error ? apiErrorMessage(t, remove.error, "apple") : undefined}
        onConfirm={() => deleting?.etag && remove.mutate({ id: deleting.id, etag: deleting.etag })}
        onClose={() => {
          setDeleting(null);
          remove.reset();
        }}
      />
      <ActionSnackbar notice={notice} onClose={() => setNotice(null)} />
    </>
  );
}

/** The owner's Apple lists and reminders, live from the bridge: separate from Philotes' own reminders about people. */
export function AppleRemindersPanel(props: Props) {
  return (
    <AppleGate service="reminders">
      <Body {...props} />
    </AppleGate>
  );
}
