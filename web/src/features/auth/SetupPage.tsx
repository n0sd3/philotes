import { type Account, type SetupInput, setupInputSchema } from "@philotes/shared";
import { Alert, Button, TextField } from "@mui/material";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type ChangeEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, useNavigate } from "react-router";
import { api } from "../../api/client";
import { browserLocale } from "../../i18n";
import { authKeys, useSetupStatus } from "../../app/auth";
import { apiErrorMessage } from "../../components/apiErrorMessage";
import { ErrorState } from "../../components/ErrorState";
import { invalidFields } from "../../components/formErrors";
import { LoadingState } from "../../components/LoadingState";
import { AuthLayout } from "./AuthLayout";

/** First run: creates the owner account, then signs in. */
export default function SetupPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const status = useSetupStatus();
  const [values, setValues] = useState({ displayName: "", email: "", password: "" });
  const [invalid, setInvalid] = useState<Partial<Record<string, true>>>({});
  const setup = useMutation({
    mutationFn: (input: SetupInput) => api.post<Account>("/setup", input),
    onSuccess: (account) => {
      queryClient.setQueryData(authKeys.status, { needsSetup: false });
      queryClient.setQueryData(authKeys.me, account);
      void navigate("/", { replace: true });
    },
  });

  if (status.isPending) return <LoadingState />;
  if (status.isError) return <ErrorState error={status.error} onRetry={() => void status.refetch()} />;
  if (!status.data.needsSetup && !setup.isSuccess) return <Navigate to="/login" replace />;

  const submit = () => {
    const parsed = setupInputSchema.safeParse({
      ...values,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      locale: browserLocale(),
    });
    setInvalid(parsed.success ? {} : invalidFields(parsed.error));
    if (parsed.success) setup.mutate(parsed.data);
  };
  const field = (name: keyof typeof values) => ({
    value: values[name],
    onChange: (e: ChangeEvent<HTMLInputElement>) => setValues({ ...values, [name]: e.target.value }),
    error: !!invalid[name],
    fullWidth: true,
    required: true,
  });

  return (
    <AuthLayout title={t("auth.setup.title")} intro={t("auth.setup.intro")} onSubmit={submit}>
      {setup.isError && <Alert severity="error">{apiErrorMessage(t, setup.error, "auth")}</Alert>}
      <TextField
        label={t("auth.fields.displayName")}
        autoComplete="name"
        helperText={invalid.displayName && t("auth.validation.displayName")}
        {...field("displayName")}
      />
      <TextField
        label={t("auth.fields.email")}
        type="email"
        autoComplete="email"
        helperText={invalid.email && t("auth.validation.email")}
        {...field("email")}
      />
      <TextField
        label={t("auth.fields.password")}
        type="password"
        autoComplete="new-password"
        helperText={t("auth.validation.password")}
        {...field("password")}
      />
      <Button type="submit" variant="contained" size="large" loading={setup.isPending}>
        {t("auth.setup.submit")}
      </Button>
    </AuthLayout>
  );
}
