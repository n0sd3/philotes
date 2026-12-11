import type { Group, Person } from "@philotes/shared";
import { Autocomplete, TextField } from "@mui/material";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { apiErrorMessage } from "../../components/apiErrorMessage";
import { FormDialog } from "../../components/FormDialog";
import { useGroups } from "../groups/api";
import { useCreatePerson, useUpdatePerson } from "./api";
import { parsePersonForm, type PersonFormErrors, type PersonFormValues, toFormValues } from "./personForm";
import { ContactPointRows, FieldRows } from "./PersonFormRows";

type TextKey = "firstName" | "lastName" | "nickname" | "displayName" | "pronouns" | "howWeMet" | "notes";

/** Create (person = null) or edit a person. Mount it only while open, so it starts from the person's values. */
export function PersonFormDialog({
  person,
  onClose,
  onSaved,
}: {
  person: Person | null;
  onClose: () => void;
  onSaved?: (person: Person) => void;
}) {
  const { t } = useTranslation();
  const groups = useGroups();
  const create = useCreatePerson();
  const update = useUpdatePerson();
  const mutation = person ? update : create;
  const [values, setValues] = useState<PersonFormValues>(() => toFormValues(person));
  const [errors, setErrors] = useState<PersonFormErrors>(new Set());

  const submit = () => {
    const result = parsePersonForm(values);
    if ("errors" in result) return setErrors(result.errors);
    setErrors(new Set());
    const done = {
      onSuccess: (saved: Person) => {
        onClose();
        onSaved?.(saved);
      },
    };
    if (person) update.mutate({ id: person.id, input: result.input }, done);
    else create.mutate(result.input, done);
  };

  // The no-name error is shown on the first field.
  const nameError = errors.has("name");
  const text = (key: TextKey, extra: { multiline?: boolean; helperText?: string; autoFocus?: boolean } = {}) => (
    <TextField
      label={t(`people.form.${key}`)}
      value={values[key]}
      onChange={(e) => setValues({ ...values, [key]: e.target.value })}
      error={errors.has(key) || (nameError && key === "firstName")}
      fullWidth
      autoFocus={extra.autoFocus}
      helperText={nameError && key === "firstName" ? t("people.form.nameRequired") : extra.helperText}
      multiline={extra.multiline}
      minRows={extra.multiline ? 2 : undefined}
    />
  );

  const groupOptions = groups.data?.items ?? [];
  const selectedGroups = groupOptions.filter((g) => values.groupIds.includes(g.id));

  return (
    <FormDialog
      open
      title={t(person ? "people.form.editTitle" : "people.form.createTitle")}
      loading={mutation.isPending}
      error={mutation.isError ? apiErrorMessage(t, mutation.error, "people") : undefined}
      onSubmit={submit}
      onClose={onClose}
    >
      {text("firstName", { autoFocus: true })}
      {text("lastName")}
      {text("nickname")}
      {text("displayName", { helperText: t("people.form.displayNameHelp") })}
      {text("pronouns")}
      <ContactPointRows
        rows={values.contactPoints}
        errors={errors}
        onChange={(contactPoints) => setValues({ ...values, contactPoints })}
      />
      <FieldRows rows={values.fields} errors={errors} onChange={(fields) => setValues({ ...values, fields })} />
      <Autocomplete<Group, true>
        multiple
        options={groupOptions}
        value={selectedGroups}
        loading={groups.isPending}
        getOptionLabel={(g) => g.name}
        isOptionEqualToValue={(a, b) => a.id === b.id}
        onChange={(_, chosen) => setValues({ ...values, groupIds: chosen.map((g) => g.id) })}
        noOptionsText={t("people.form.noGroups")}
        renderInput={(params) => <TextField {...params} label={t("people.form.groups")} fullWidth />}
      />
      <TextField
        label={t("people.form.keepInTouchDays")}
        value={values.keepInTouchDays}
        onChange={(e) => setValues({ ...values, keepInTouchDays: e.target.value })}
        error={errors.has("keepInTouchDays")}
        helperText={errors.has("keepInTouchDays") ? t("people.form.keepInTouchInvalid") : t("people.form.keepInTouchHelp")}
        slotProps={{ htmlInput: { inputMode: "numeric" } }}
        fullWidth
      />
      {text("howWeMet", { multiline: true })}
      {text("notes", { multiline: true })}
    </FormDialog>
  );
}
