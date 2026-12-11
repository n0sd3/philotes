import { relationshipTypeCreateInputSchema, relationshipTypeUpdateInputSchema, type RelationshipType } from "@philotes/shared";
import { FormControlLabel, Switch, TextField } from "@mui/material";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { apiErrorMessage } from "../../components/apiErrorMessage";
import { FormDialog } from "../../components/FormDialog";
import { useCreateRelationshipType, useRenameRelationshipType } from "./api";

/** Create (type = null) or rename a custom type. Mount only while open. */
export function TypeFormDialog({ type, onClose }: { type: RelationshipType | null; onClose: () => void }) {
  const { t } = useTranslation();
  const create = useCreateRelationshipType();
  const rename = useRenameRelationshipType();
  const mutation = type ? rename : create;
  const [name, setName] = useState(type?.name ?? "");
  const [hasInverse, setHasInverse] = useState(false);
  const [inverseName, setInverseName] = useState("");
  const [invalid, setInvalid] = useState<"name" | "inverseName" | null>(null);

  const submit = () => {
    const done = { onSuccess: onClose };
    if (type) {
      const parsed = relationshipTypeUpdateInputSchema.safeParse({ name });
      if (!parsed.success) return setInvalid("name");
      return rename.mutate({ id: type.id, name: parsed.data.name }, done);
    }
    const parsed = relationshipTypeCreateInputSchema.safeParse({ name, inverseName: hasInverse ? inverseName : null });
    if (!parsed.success) return setInvalid(parsed.error.issues[0]?.path[0] === "inverseName" ? "inverseName" : "name");
    setInvalid(null);
    create.mutate(parsed.data, done);
  };

  return (
    <FormDialog
      open
      title={t(type ? "relationships.types.renameTitle" : "relationships.types.createTitle")}
      loading={mutation.isPending}
      error={mutation.isError ? apiErrorMessage(t, mutation.error, "relationships") : undefined}
      onSubmit={submit}
      onClose={onClose}
    >
      <TextField
        label={t("relationships.types.name")}
        value={name}
        onChange={(e) => setName(e.target.value)}
        error={invalid === "name"}
        helperText={invalid === "name" ? t("relationships.types.nameRequired") : undefined}
        required
        fullWidth
        autoFocus
      />
      {!type && (
        <>
          <FormControlLabel
            control={<Switch checked={hasInverse} onChange={(e) => setHasInverse(e.target.checked)} />}
            label={t("relationships.types.hasInverse")}
          />
          {hasInverse && (
            <TextField
              label={t("relationships.types.inverseName")}
              value={inverseName}
              onChange={(e) => setInverseName(e.target.value)}
              error={invalid === "inverseName"}
              helperText={invalid === "inverseName" ? t("relationships.types.nameRequired") : t("relationships.types.inverseHelp")}
              required
              fullWidth
            />
          )}
        </>
      )}
    </FormDialog>
  );
}
