import CancelIcon from "@mui/icons-material/Cancel";
import {
  createJournalEntryInputSchema,
  journalKinds,
  type JournalEntry,
  type JournalEntryPerson,
} from "@philotes/shared";
import { Box, Chip, MenuItem, TextField, Typography } from "@mui/material";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useAccountTimeZone } from "../../app/auth";
import { apiErrorMessage } from "../../components/apiErrorMessage";
import { FormDialog } from "../../components/FormDialog";
import { invalidFields } from "../../components/formErrors";
import { PersonPicker } from "../../components/PersonPicker";
import { todayIn } from "../dates/format";
import { useCreateJournalEntry, useUpdateJournalEntry } from "./api";

type Props = {
  /** The entry to edit, or null to create one. */
  entry: JournalEntry | null;
  /** People already linked when creating (e.g. from a person page). An empty name is shown as "this person". */
  initialPeople?: JournalEntryPerson[];
  onClose: () => void;
};

/** Create or edit an entry. Mount it only while open, so it starts from the entry's values. */
export function JournalEntryDialog({ entry, initialPeople = [], onClose }: Props) {
  const { t } = useTranslation();
  const timeZone = useAccountTimeZone();
  const create = useCreateJournalEntry();
  const update = useUpdateJournalEntry();
  const mutation = entry ? update : create;
  const [values, setValues] = useState({
    happenedOn: entry?.happenedOn ?? todayIn(timeZone),
    kind: entry?.kind ?? "note",
    title: entry?.title ?? "",
    body: entry?.body ?? "",
  });
  const [people, setPeople] = useState<JournalEntryPerson[]>(entry?.people ?? initialPeople);
  const [invalid, setInvalid] = useState<Partial<Record<string, true>>>({});

  const submit = () => {
    const parsed = createJournalEntryInputSchema.safeParse({ ...values, personIds: people.map((p) => p.id) });
    if (!parsed.success) return setInvalid(invalidFields(parsed.error));
    setInvalid({});
    const done = { onSuccess: onClose };
    if (entry) update.mutate({ id: entry.id, input: parsed.data }, done);
    else create.mutate(parsed.data, done);
  };

  return (
    <FormDialog
      open
      title={t(entry ? "journal.form.editTitle" : "journal.form.createTitle")}
      loading={mutation.isPending}
      error={mutation.isError ? apiErrorMessage(t, mutation.error, "journal") : undefined}
      onSubmit={submit}
      onClose={onClose}
    >
      <TextField
        type="date"
        label={t("journal.form.date")}
        value={values.happenedOn}
        onChange={(e) => setValues({ ...values, happenedOn: e.target.value })}
        error={!!invalid.happenedOn}
        helperText={invalid.happenedOn && t("journal.form.dateRequired")}
        slotProps={{ inputLabel: { shrink: true } }}
        required
        fullWidth
      />
      <TextField
        select
        label={t("journal.form.kind")}
        value={values.kind}
        onChange={(e) => setValues({ ...values, kind: e.target.value as typeof values.kind })}
        fullWidth
      >
        {journalKinds.map((kind) => (
          <MenuItem key={kind} value={kind}>
            {t(`journal.kinds.${kind}`)}
          </MenuItem>
        ))}
      </TextField>
      <TextField
        label={t("journal.form.title")}
        value={values.title}
        onChange={(e) => setValues({ ...values, title: e.target.value })}
        error={!!invalid.title}
        helperText={invalid.title && t("journal.form.contentRequired")}
        fullWidth
        autoFocus
      />
      <TextField
        label={t("journal.form.body")}
        value={values.body}
        onChange={(e) => setValues({ ...values, body: e.target.value })}
        multiline
        minRows={4}
        fullWidth
      />
      <Box>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
          {t("journal.form.people")}
        </Typography>
        {people.length > 0 && (
          <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.5, mb: 1.5 }}>
            {people.map((person) => {
              const label = person.displayName || t("journal.form.thisPerson");
              return (
                <Chip
                  key={person.id}
                  label={label}
                  onDelete={() => setPeople(people.filter((p) => p.id !== person.id))}
                  deleteIcon={<CancelIcon titleAccess={t("journal.form.removePerson", { name: label })} />}
                  sx={{ maxWidth: "100%" }}
                />
              );
            })}
          </Box>
        )}
        <PersonPicker
          label={t("journal.form.addPerson")}
          value={null}
          excludeIds={people.map((p) => p.id)}
          onChange={(person) => person && setPeople([...people, { id: person.id, displayName: person.displayName }])}
        />
      </Box>
    </FormDialog>
  );
}
