import { type ImportantDate, importantDateCreateInputSchema, importantDateKindSchema } from "@philotes/shared";
import { FormControlLabel, FormHelperText, MenuItem, Stack, Switch, TextField } from "@mui/material";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiError } from "../../api/client";
import { apiErrorMessage } from "../../components/apiErrorMessage";
import { FormDialog } from "../../components/FormDialog";
import { invalidFields } from "../../components/formErrors";
import { useSaveImportantDate } from "./api";
import { monthNames } from "./format";

const DAYS = Array.from({ length: 31 }, (_, i) => i + 1);
const toNumber = (text: string) => (text.trim() === "" ? null : Number(text));

/** Create (date = null) or edit an important date of a person. Mount it only while open. */
export function ImportantDateFormDialog({ personId, date, onClose }: { personId: string; date: ImportantDate | null; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const save = useSaveImportantDate(personId);
  const [values, setValues] = useState({
    kind: date?.kind ?? "birthday",
    label: date?.label ?? "",
    month: date?.month ?? 1,
    day: date?.day ?? 1,
    year: date?.year?.toString() ?? "",
    recurring: date?.recurring ?? true,
    remindDaysBefore: date?.remindDaysBefore?.toString() ?? "",
    notes: date?.notes ?? "",
  });
  const [invalid, setInvalid] = useState<Partial<Record<string, true>>>({});
  const set = (change: Partial<typeof values>) => setValues({ ...values, ...change });

  const submit = () => {
    const parsed = importantDateCreateInputSchema.safeParse({
      ...values,
      label: values.kind === "custom" ? values.label : null,
      year: toNumber(values.year),
      remindDaysBefore: toNumber(values.remindDaysBefore),
      notes: values.notes || null,
    });
    if (!parsed.success) return setInvalid(invalidFields(parsed.error));
    setInvalid({});
    save.mutate({ id: date?.id ?? null, input: parsed.data }, { onSuccess: onClose });
  };

  const birthdayTaken = save.error instanceof ApiError && save.error.code === "BIRTHDAY_EXISTS";
  return (
    <FormDialog
      open
      title={t(date ? "dates.form.editTitle" : "dates.form.createTitle")}
      loading={save.isPending}
      error={save.isError && !birthdayTaken ? apiErrorMessage(t, save.error, "dates") : undefined}
      onSubmit={submit}
      onClose={onClose}
    >
      <TextField
        select
        label={t("dates.form.kind")}
        value={values.kind}
        onChange={(e) => set({ kind: importantDateKindSchema.parse(e.target.value) })}
        error={birthdayTaken}
        helperText={birthdayTaken && apiErrorMessage(t, save.error, "dates")}
        fullWidth
      >
        {importantDateKindSchema.options.map((kind) => (
          <MenuItem key={kind} value={kind}>
            {t(`dates.kinds.${kind}`)}
          </MenuItem>
        ))}
      </TextField>
      {values.kind === "custom" && (
        <TextField
          label={t("dates.form.label")}
          value={values.label}
          onChange={(e) => set({ label: e.target.value })}
          error={!!invalid.label}
          helperText={invalid.label && t("dates.form.labelRequired")}
          required
          fullWidth
        />
      )}
      <Stack direction="row" spacing={2}>
        <TextField
          select
          label={t("dates.form.month")}
          value={values.month}
          onChange={(e) => set({ month: Number(e.target.value) })}
          sx={{ flex: 2, minWidth: 0 }}
        >
          {monthNames(i18n.language).map((name, i) => (
            <MenuItem key={name} value={i + 1}>
              {name}
            </MenuItem>
          ))}
        </TextField>
        <TextField
          select
          label={t("dates.form.day")}
          value={values.day}
          onChange={(e) => set({ day: Number(e.target.value) })}
          error={!!invalid.day}
          sx={{ flex: 1, minWidth: 0 }}
        >
          {DAYS.map((day) => (
            <MenuItem key={day} value={day}>
              {day}
            </MenuItem>
          ))}
        </TextField>
      </Stack>
      {invalid.day && <FormHelperText error>{t("dates.form.dayInvalid")}</FormHelperText>}
      <TextField
        label={t("dates.form.year")}
        value={values.year}
        onChange={(e) => set({ year: e.target.value })}
        error={!!invalid.year}
        helperText={invalid.year && t("dates.form.yearInvalid")}
        slotProps={{ htmlInput: { inputMode: "numeric" } }}
        fullWidth
      />
      <FormControlLabel
        control={<Switch checked={values.recurring} onChange={(e) => set({ recurring: e.target.checked })} />}
        label={t("dates.form.recurring")}
      />
      <TextField
        label={t("dates.form.remindDaysBefore")}
        value={values.remindDaysBefore}
        onChange={(e) => set({ remindDaysBefore: e.target.value })}
        error={!!invalid.remindDaysBefore}
        helperText={invalid.remindDaysBefore ? t("dates.form.remindInvalid") : t("dates.form.remindHelp")}
        slotProps={{ htmlInput: { inputMode: "numeric" } }}
        fullWidth
      />
      <TextField
        label={t("dates.form.notes")}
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
