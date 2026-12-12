import { createGroupInputSchema, type Group } from "@philotes/shared";
import { Box, TextField, ToggleButton, ToggleButtonGroup, Typography } from "@mui/material";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiError } from "../../api/client";
import { apiErrorMessage } from "../../components/apiErrorMessage";
import { FormDialog } from "../../components/FormDialog";
import { invalidFields } from "../../components/formErrors";
import { useCreateGroup, useUpdateGroup } from "./api";

// Group colours are user data, not UI colours, so they are fixed values.
const COLORS = [
  { name: "red", value: "#e53935" },
  { name: "orange", value: "#fb8c00" },
  { name: "yellow", value: "#fdd835" },
  { name: "green", value: "#43a047" },
  { name: "teal", value: "#00897b" },
  { name: "blue", value: "#1e88e5" },
  { name: "purple", value: "#8e24aa" },
  { name: "brown", value: "#6d4c41" },
];
const NO_COLOR = "none";

/** Create (group = null) or edit a group. Mount it only while open, so it starts from the group's values. */
export function GroupFormDialog({ group, onClose }: { group: Group | null; onClose: () => void }) {
  const { t } = useTranslation();
  const create = useCreateGroup();
  const update = useUpdateGroup();
  const mutation = group ? update : create;
  const [values, setValues] = useState({
    name: group?.name ?? "",
    color: group?.color ?? null,
    description: group?.description ?? "",
  });
  const [invalid, setInvalid] = useState<Partial<Record<string, true>>>({});

  const submit = () => {
    const parsed = createGroupInputSchema.safeParse({ ...values, description: values.description || null });
    if (!parsed.success) return setInvalid(invalidFields(parsed.error));
    setInvalid({});
    const done = { onSuccess: onClose };
    if (group) update.mutate({ id: group.id, input: parsed.data }, done);
    else create.mutate(parsed.data, done);
  };

  const nameTaken = mutation.error instanceof ApiError && mutation.error.code === "GROUP_NAME_TAKEN";
  return (
    <FormDialog
      open
      title={t(group ? "groups.form.editTitle" : "groups.form.createTitle")}
      loading={mutation.isPending}
      error={mutation.isError && !nameTaken ? apiErrorMessage(t, mutation.error, "groups") : undefined}
      onSubmit={submit}
      onClose={onClose}
    >
      <TextField
        label={t("groups.form.name")}
        value={values.name}
        onChange={(e) => setValues({ ...values, name: e.target.value })}
        error={!!invalid.name || nameTaken}
        helperText={
          nameTaken ? apiErrorMessage(t, mutation.error, "groups") : invalid.name && t("groups.form.nameRequired")
        }
        required
        fullWidth
        autoFocus
      />
      <Box>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }} id="group-color-label">
          {t("groups.form.color")}
        </Typography>
        <ToggleButtonGroup
          exclusive
          aria-labelledby="group-color-label"
          value={values.color ?? NO_COLOR}
          onChange={(_, color: string | null) => color && setValues({ ...values, color: color === NO_COLOR ? null : color })}
          sx={{ flexWrap: "wrap" }}
        >
          <ToggleButton value={NO_COLOR} aria-label={t("groups.form.noColor")} sx={{ px: 1.5 }}>
            {t("groups.form.noColor")}
          </ToggleButton>
          {COLORS.map(({ name, value }) => (
            <ToggleButton key={value} value={value} aria-label={t(`groups.form.colorNames.${name}`)}>
              <Box sx={{ width: "20px", height: "20px", borderRadius: "50%", bgcolor: value }} />
            </ToggleButton>
          ))}
        </ToggleButtonGroup>
      </Box>
      <TextField
        label={t("groups.form.description")}
        value={values.description}
        onChange={(e) => setValues({ ...values, description: e.target.value })}
        error={!!invalid.description}
        helperText={invalid.description && t("groups.form.descriptionTooLong")}
        multiline
        minRows={2}
        fullWidth
      />
    </FormDialog>
  );
}
