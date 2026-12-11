import { type Reminder, reminderCreateInputSchema, reminderRecurrenceSchema } from "@philotes/shared";
import { MenuItem, TextField } from "@mui/material";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { apiErrorMessage } from "../../components/apiErrorMessage";
import { FormDialog } from "../../components/FormDialog";
import { invalidFields } from "../../components/formErrors";
import { PersonPicker, type PersonOption } from "../../components/PersonPicker";
import { useSaveReminder } from "./api";

/** Create (reminder = null) or edit a free reminder. Mount it only while open. */
export function ReminderFormDialog({ reminder, onClose }: { reminder: Reminder | null; onClose: () => void }) {
  const { t } = useTranslation();
  const save = useSaveReminder();
  const [values, setValues] = useState({
    title: reminder?.title ?? "",
    notes: reminder?.notes ?? "",
    dueOn: reminder?.dueOn ?? "",
    recurrence: reminder?.recurrence ?? "none",
  });
  const [person, setPerson] = useState<PersonOption | null>(reminder?.person ?? null);
  const [invalid, setInvalid] = useState<Partial<Record<string, true>>>({});
  const set = (change: Partial<typeof values>) => setValues({ ...values, ...change });

  const submit = () => {
    const parsed = reminderCreateInputSchema.safeParse({ ...values, notes: values.notes || null, personId: person?.id ?? null });
    if (!parsed.success) return setInvalid(invalidFields(parsed.error));
    setInvalid({});
    save.mutate({ id: reminder?.id ?? null, input: parsed.data }, { onSuccess: onClose });
  };

  return (
    <FormDialog
      open
      title={t(reminder ? "dates.reminders.form.editTitle" : "dates.reminders.form.createTitle")}
      loading={save.isPending}
      error={save.isError ? apiErrorMessage(t, save.error, "dates") : undefined}
      onSubmit={submit}
      onClose={onClose}
    >
      <TextField
        label={t("dates.reminders.form.title")}
        value={values.title}
        onChange={(e) => set({ title: e.target.value })}
        error={!!invalid.title}
        helperText={invalid.title && t("dates.reminders.form.titleRequired")}
        required
        fullWidth
        autoFocus
      />
      <TextField
        type="date"
        label={t("dates.reminders.form.dueOn")}
        value={values.dueOn}
        onChange={(e) => set({ dueOn: e.target.value })}
        error={!!invalid.dueOn}
        helperText={invalid.dueOn && t("dates.reminders.form.dueOnRequired")}
        slotProps={{ inputLabel: { shrink: true } }}
        required
        fullWidth
      />
      <TextField
        select
        label={t("dates.reminders.form.recurrence")}
        value={values.recurrence}
        onChange={(e) => set({ recurrence: reminderRecurrenceSchema.parse(e.target.value) })}
        fullWidth
      >
        {reminderRecurrenceSchema.options.map((recurrence) => (
          <MenuItem key={recurrence} value={recurrence}>
            {t(`dates.reminders.recurrence.${recurrence}`)}
          </MenuItem>
        ))}
      </TextField>
      <PersonPicker label={t("dates.reminders.form.person")} value={person} onChange={setPerson} />
      <TextField
        label={t("dates.reminders.form.notes")}
        value={values.notes}
        onChange={(e) => set({ notes: e.target.value })}
        error={!!invalid.notes}
        multiline
        minRows={2}
        fullWidth
      />
    </FormDialog>
  );
}
