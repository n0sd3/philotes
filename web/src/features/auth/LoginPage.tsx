import { type Account, loginInputSchema } from "@philotes/shared";
import { Alert, Button, TextField } from "@mui/material";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, useLocation, useNavigate } from "react-router";
import { api } from "../../api/client";
import { authKeys, useAuth } from "../../app/auth";
import { apiErrorMessage } from "../../components/apiErrorMessage";
import { ErrorState } from "../../components/ErrorState";
import { invalidFields } from "../../components/formErrors";
import { LoadingState } from "../../components/LoadingState";
import { AuthLayout } from "./AuthLayout";

export default function LoginPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const auth = useAuth();
  const [values, setValues] = useState({ email: "", password: "" });
  const [invalid, setInvalid] = useState<Partial<Record<string, true>>>({});
  const from = (location.state as { from?: string } | null)?.from ?? "/";
  const login = useMutation({
    mutationFn: (input: typeof values) => api.post<Account>("/auth/login", input),
    onSuccess: (account) => {
      queryClient.setQueryData(authKeys.me, account);
      void navigate(from, { replace: true });
    },
  });

  if (auth.kind === "loading") return <LoadingState />;
  if (auth.kind === "error") return <ErrorState error={auth.error} onRetry={auth.retry} />;
  if (auth.kind === "needsSetup") return <Navigate to="/setup" replace />;
  if (auth.kind === "signedIn" && !login.isSuccess) return <Navigate to={from} replace />;

  const submit = () => {
    const parsed = loginInputSchema.safeParse(values);
    setInvalid(parsed.success ? {} : invalidFields(parsed.error));
    if (parsed.success) login.mutate(parsed.data);
  };

  return (
    <AuthLayout title={t("auth.login.title")} onSubmit={submit}>
      {login.isError && <Alert severity="error">{apiErrorMessage(t, login.error, "auth")}</Alert>}
      <TextField
        label={t("auth.fields.email")}
        type="email"
        autoComplete="username"
        value={values.email}
        onChange={(e) => setValues({ ...values, email: e.target.value })}
        error={!!invalid.email}
        helperText={invalid.email && t("auth.validation.email")}
        required
        fullWidth
      />
      <TextField
        label={t("auth.fields.password")}
        type="password"
        autoComplete="current-password"
        value={values.password}
        onChange={(e) => setValues({ ...values, password: e.target.value })}
        error={!!invalid.password}
        helperText={invalid.password && t("auth.validation.required")}
        required
        fullWidth
      />
      <Button type="submit" variant="contained" size="large" loading={login.isPending}>
        {t("auth.login.submit")}
      </Button>
    </AuthLayout>
  );
}
