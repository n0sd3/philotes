import { relationshipCreateInputSchema, type Relationship } from "@philotes/shared";
import { FormHelperText, MenuItem, TextField } from "@mui/material";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { apiErrorMessage } from "../../components/apiErrorMessage";
import { FormDialog } from "../../components/FormDialog";
import { PersonPicker, type PersonOption } from "../../components/PersonPicker";
import { relationshipTypeLabel, useCreateRelationship, useRelationshipTypes, useUpdateRelationship } from "./api";

type Props = {
  personId: string;
  /** null adds a relationship; an existing one edits only its notes. Mount only while open. */
  relationship: Relationship | null;
  onClose: () => void;
};

export function RelationshipFormDialog({ personId, relationship, onClose }: Props) {
  const { t } = useTranslation();
  const types = useRelationshipTypes();
  const create = useCreateRelationship();
  const update = useUpdateRelationship();
  const mutation = relationship ? update : create;
  const [other, setOther] = useState<PersonOption | null>(null);
  const [typeId, setTypeId] = useState("");
  const [notes, setNotes] = useState(relationship?.notes ?? "");
  const [invalid, setInvalid] = useState(false);

  const submit = () => {
    const done = { onSuccess: onClose };
    if (relationship) return update.mutate({ id: relationship.id, input: { notes: notes || null } }, done);
    // The relationship is stored from this person: the picked person "is <type> of" this person.
    const parsed = relationshipCreateInputSchema.safeParse({
      fromPersonId: personId,
      toPersonId: other?.id,
      typeId,
      notes: notes || null,
    });
    if (!parsed.success) return setInvalid(true);
    setInvalid(false);
    create.mutate(parsed.data, done);
  };

  return (
    <FormDialog
      open
      title={t(relationship ? "relationships.form.editTitle" : "relationships.form.createTitle")}
      loading={mutation.isPending}
      error={mutation.isError ? apiErrorMessage(t, mutation.error, "relationships") : undefined}
      onSubmit={submit}
      onClose={onClose}
    >
      {!relationship && (
        <>
          <PersonPicker label={t("relationships.form.person")} value={other} onChange={setOther} excludeIds={[personId]} />
          <TextField
            select
            label={t("relationships.form.type")}
            helperText={t("relationships.form.typeHelp")}
            value={typeId}
            onChange={(e) => setTypeId(e.target.value)}
            error={invalid && !typeId}
            required
            fullWidth
          >
            {(types.data?.items ?? []).map((type) => (
              <MenuItem key={type.id} value={type.id}>
                {relationshipTypeLabel(t, type)}
              </MenuItem>
            ))}
          </TextField>
        </>
      )}
      {invalid && !other && !relationship && <FormHelperText error>{t("relationships.form.personRequired")}</FormHelperText>}
      <TextField
        label={t("relationships.form.notes")}
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
        multiline
        minRows={2}
        fullWidth
      />
    </FormDialog>
  );
}
