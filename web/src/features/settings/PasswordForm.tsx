import { changePasswordInputSchema } from "@philotes/shared";
import { Alert, Button, Stack, TextField } from "@mui/material";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { apiErrorMessage } from "../../components/apiErrorMessage";
import { invalidFields } from "../../components/formErrors";
import { useChangePassword } from "./api";

export function PasswordForm() {
  const { t } = useTranslation();
  const change = useChangePassword();
  const [values, setValues] = useState({ currentPassword: "", newPassword: "" });
  const [invalid, setInvalid] = useState<Partial<Record<string, true>>>({});

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const parsed = changePasswordInputSchema.safeParse(values);
    setInvalid(parsed.success ? {} : invalidFields(parsed.error));
    if (parsed.success) change.mutate(parsed.data, { onSuccess: () => setValues({ currentPassword: "", newPassword: "" }) });
  };

  return (
    <Stack component="form" noValidate onSubmit={submit} spacing={2}>
      {change.isError && <Alert severity="error">{apiErrorMessage(t, change.error, "settings")}</Alert>}
      {change.isSuccess && <Alert severity="success">{t("settings.password.changed")}</Alert>}
      <TextField
        label={t("settings.password.current")}
        type="password"
        autoComplete="current-password"
        value={values.currentPassword}
        onChange={(e) => setValues({ ...values, currentPassword: e.target.value })}
        error={!!invalid.currentPassword}
        fullWidth
      />
      <TextField
        label={t("settings.password.new")}
        type="password"
        autoComplete="new-password"
        value={values.newPassword}
        onChange={(e) => setValues({ ...values, newPassword: e.target.value })}
        error={!!invalid.newPassword}
        helperText={t("auth.validation.password")}
        fullWidth
      />
      <div>
        <Button type="submit" variant="contained" loading={change.isPending}>
          {t("settings.password.submit")}
        </Button>
      </div>
    </Stack>
  );
}
