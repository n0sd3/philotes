import CheckIcon from "@mui/icons-material/Check";
import { Alert, Button, List, ListItem, ListItemIcon, ListItemText, MenuItem, TextField, Typography } from "@mui/material";
import { appleReminderCreateInputSchema, appleReminderUpdateInputSchema, applePriorities, type AppleReminderDetail, type AppleReminderList } from "@philotes/shared";
import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ApiError } from "../../api/client";
import { apiErrorMessage } from "../../components/apiErrorMessage";
import { BaseModal } from "../../components/BaseModal";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { ErrorState } from "../../components/ErrorState";
import { FormDialog } from "../../components/FormDialog";
import { invalidFields } from "../../components/formErrors";
import { LoadingState } from "../../components/LoadingState";
import { appleKeys, useAppleReminder, useCreateAppleReminder, useDeleteAppleReminder, useUpdateAppleReminder } from "./api";
import { dueOf, newUuid, reminderChanges, valuesOf, type ReminderValues } from "./helpers";
import type { Notice } from "./notice";

const codeOf = (error: unknown) => (error instanceof ApiError ? error.code : null);

type FormProps = {
  detail: AppleReminderDetail | null;
  lists: AppleReminderList[];
  conflict: boolean;
  onConflict: () => void;
  onClose: () => void;
  onNotice: (notice: Notice) => void;
};

/** The form itself. In edit mode it is keyed on the reminder's etag: a reread after a conflict remounts it on the new values. */
function ReminderForm({ detail, lists, conflict, onConflict, onClose, onNotice }: FormProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  // The default list first: it is where a new reminder goes unless he picks another.
  const real = lists.filter((l) => !l.smart).sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
  const defaultListId = (real.find((l) => l.isDefault) ?? real[0])?.id ?? "";
  const [values, setValues] = useState<ReminderValues>(() => valuesOf(detail, defaultListId));
  const [invalid, setInvalid] = useState<Partial<Record<string, true>>>({});
  // One ref per dialog, reused by every retry: the bridge never creates twice for the same one.
  const [clientRef, setClientRef] = useState(newUuid);
  const [asking, setAsking] = useState(false);
  const set = (change: Partial<ReminderValues>) => setValues({ ...values, ...change });
  const gone = () => {
    onNotice({ severity: "info", text: t("apple.reminders.gone") });
    onClose();
  };

  const create = useCreateAppleReminder(() => {
    onNotice({ severity: "success", text: t("apple.reminders.created") });
    onClose();
  }, (error) => codeOf(error) === "APPLE_REMINDER_GONE" && setClientRef(newUuid()));
  const update = useUpdateAppleReminder(
    () => {
      onNotice({ severity: "success", text: t("apple.reminders.saved") });
      onClose();
    },
    (error) => {
      const code = codeOf(error);
      if (code === "APPLE_REMINDER_CHANGED") onConflict();
      if (code === "APPLE_NOT_FOUND") gone();
      // No answer: the write may have gone through. Read it again; the form is keyed on the etag and remounts on what is there.
      if (code === "APPLE_UNCONFIRMED" && detail) void queryClient.invalidateQueries({ queryKey: appleKeys.reminder(detail.id) });
    },
  );
  const remove = useDeleteAppleReminder(
    () => {
      onNotice({ severity: "success", text: t("apple.reminders.deleted") });
      onClose();
    },
    (error) => {
      const code = codeOf(error);
      if (code === "APPLE_NOT_FOUND") gone();
      if (code === "APPLE_REMINDER_CHANGED") {
        setAsking(false);
        onConflict();
      }
    },
  );
  const save = detail ? update : create;
  const error = save.error;
  const errorText = !error
    ? undefined
    : codeOf(error) === "APPLE_UNCONFIRMED" && !detail
      ? t("apple.reminders.unconfirmedCreate")
      : codeOf(error) === "APPLE_REMINDER_CHANGED" || codeOf(error) === "APPLE_NOT_FOUND"
        ? undefined
        : apiErrorMessage(t, error, "apple");

  const submit = () => {
    if (detail) {
      const changes = reminderChanges(detail, values);
      if (!changes) return onClose();
      const parsed = appleReminderUpdateInputSchema.safeParse(changes);
      if (!parsed.success) return setInvalid(invalidFields(parsed.error));
      setInvalid({});
      return update.mutate({ id: detail.id, input: parsed.data });
    }
    const parsed = appleReminderCreateInputSchema.safeParse({
      clientRef,
      listId: values.listId,
      title: values.title,
      notes: values.notes.trim() || undefined,
      due: dueOf(values) ?? undefined,
      priority: values.priority,
    });
    if (!parsed.success) return setInvalid(invalidFields(parsed.error));
    setInvalid({});
    create.mutate(parsed.data);
  };

  return (
    <>
      <FormDialog
        open
        title={t(detail ? "apple.reminders.editTitle" : "apple.reminders.newTitle")}
        loading={save.isPending}
        error={errorText}
        dirty={JSON.stringify(values) !== JSON.stringify(valuesOf(detail, defaultListId))}
        onSubmit={submit}
        onClose={onClose}
        startAction={
          detail && (
            <Button variant="outlined" color="error" onClick={() => setAsking(true)}>
              {t("common.delete")}
            </Button>
          )
        }
      >
        {conflict && <Alert severity="warning">{t("apple.reminders.conflict")}</Alert>}
        {!detail && (
          <TextField select label={t("apple.reminders.list")} value={values.listId} onChange={(e) => set({ listId: e.target.value })} error={!!invalid.listId} fullWidth>
            {real.map((l) => (
              <MenuItem key={l.id} value={l.id} sx={{ whiteSpace: "normal", overflowWrap: "anywhere" }}>
                {l.name}
              </MenuItem>
            ))}
          </TextField>
        )}
        <TextField
          label={t("apple.reminders.titleField")}
          value={values.title}
          onChange={(e) => set({ title: e.target.value })}
          error={!!invalid.title}
          helperText={invalid.title ? t("apple.reminders.titleRequired") : undefined}
          slotProps={{ htmlInput: { maxLength: 2000 } }}
          required
          fullWidth
          autoFocus
        />
        <TextField label={t("apple.reminders.notes")} value={values.notes} onChange={(e) => set({ notes: e.target.value })} multiline minRows={2} fullWidth />
        <TextField
          type="date"
          label={t("apple.reminders.dueDate")}
          value={values.date}
          onChange={(e) => set({ date: e.target.value, ...(e.target.value === "" && { time: "" }) })}
          slotProps={{ inputLabel: { shrink: true } }}
          fullWidth
        />
        <TextField
          type="time"
          label={t("apple.reminders.dueTime")}
          value={values.time}
          onChange={(e) => set({ time: e.target.value })}
          disabled={values.date === ""}
          helperText={values.date === "" ? t("apple.reminders.timeNeedsDate") : undefined}
          slotProps={{ inputLabel: { shrink: true } }}
          fullWidth
        />
        <TextField select label={t("apple.reminders.priorityField")} value={values.priority} onChange={(e) => set({ priority: applePriorities.find((p) => p === e.target.value) ?? "none" })} fullWidth>
          {applePriorities.map((p) => (
            <MenuItem key={p} value={p}>
              {t(`apple.reminders.priority.${p}`)}
            </MenuItem>
          ))}
        </TextField>
        {detail?.flagged && (
          <Typography variant="caption" color="text.secondary">
            {t("apple.reminders.flagged")}
          </Typography>
        )}
        {detail && detail.subtasks.length > 0 && (
          <div>
            <Typography variant="subtitle2">{t("apple.reminders.subtasks")}</Typography>
            <List dense aria-label={t("apple.reminders.subtasks")}>
              {detail.subtasks.map((s) => (
                <ListItem key={s.id} disableGutters>
                  {s.completed && (
                    <ListItemIcon sx={{ minWidth: "32px" }}>
                      <CheckIcon fontSize="small" titleAccess={t("apple.reminders.completed")} />
                    </ListItemIcon>
                  )}
                  <ListItemText primary={s.title || t("apple.reminders.noTitle")} slotProps={{ primary: { sx: { overflowWrap: "anywhere" } } }} />
                </ListItem>
              ))}
            </List>
            <Typography variant="caption" color="text.secondary">
              {t("apple.reminders.subtasksHint")}
            </Typography>
          </div>
        )}
      </FormDialog>
      {detail && (
        <ConfirmDialog
          open={asking}
          title={t("apple.reminders.deleteTitle")}
          message={t("apple.reminders.deleteMessage") + (detail.hasSubtasks ? ` ${t("apple.reminders.deleteSubtasks")}` : "")}
          confirmLabel={t("common.delete")}
          destructive
          loading={remove.isPending}
          error={remove.error ? apiErrorMessage(t, remove.error, "apple") : undefined}
          onConfirm={() => detail.etag && remove.mutate({ id: detail.id, etag: detail.etag })}
          onClose={() => {
            setAsking(false);
            remove.reset();
          }}
        />
      )}
    </>
  );
}

type Props = { id: string | null; lists: AppleReminderList[]; onClose: () => void; onNotice: (notice: Notice) => void };

/** Create (`id` null) or edit an Apple reminder. Mount it only while open. */
export function AppleReminderDialog({ id, lists, onClose, onNotice }: Props) {
  const { t } = useTranslation();
  const detail = useAppleReminder(id ?? "", id !== null);
  const [conflict, setConflict] = useState(false);
  const failedCode = codeOf(detail.error);

  useEffect(() => {
    if (failedCode === "APPLE_NOT_FOUND") {
      onNotice({ severity: "info", text: t("apple.reminders.gone") });
      onClose();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [failedCode]);

  if (id === null) return <ReminderForm detail={null} lists={lists} conflict={false} onConflict={() => undefined} onClose={onClose} onNotice={onNotice} />;
  // After a conflict the cached detail is stale: if the reread fails, the form must not stay usable on the old etag.
  if (detail.isPending || !detail.data || (conflict && detail.isError)) {
    return (
      <BaseModal open title={t("apple.reminders.editTitle")} onClose={onClose}>
        {detail.isError ? <ErrorState error={detail.error} message={apiErrorMessage(t, detail.error, "apple")} onRetry={() => void detail.refetch()} /> : <LoadingState />}
      </BaseModal>
    );
  }
  if (!detail.data.etag) {
    return (
      <BaseModal open title={t("apple.reminders.editTitle")} onClose={onClose}>
        <ErrorState error={null} message={t("apple.reminders.notEditable")} onRetry={() => void detail.refetch()} />
      </BaseModal>
    );
  }
  return (
    <ReminderForm
      key={detail.data.etag}
      detail={detail.data}
      lists={lists}
      conflict={conflict}
      onConflict={() => {
        setConflict(true);
        void detail.refetch();
      }}
      onClose={onClose}
      onNotice={onNotice}
    />
  );
}
