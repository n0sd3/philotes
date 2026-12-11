import { type Account, locales, updateSettingsInputSchema } from "@philotes/shared";
import { Alert, Autocomplete, Button, MenuItem, Stack, TextField } from "@mui/material";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { apiErrorMessage } from "../../components/apiErrorMessage";
import { invalidFields } from "../../components/formErrors";
import { useUpdateSettings } from "./api";

const TIME_ZONES = Intl.supportedValuesOf("timeZone");
const THEMES = ["system", "light", "dark"] as const;

export function ProfileForm({ account }: { account: Account }) {
  const { t } = useTranslation();
  const save = useUpdateSettings();
  const [values, setValues] = useState({
    displayName: account.displayName,
    email: account.email,
    locale: account.locale,
    timezone: account.timezone,
    theme: account.theme,
  });
  const [invalid, setInvalid] = useState<Partial<Record<string, true>>>({});

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const parsed = updateSettingsInputSchema.safeParse(values);
    setInvalid(parsed.success ? {} : invalidFields(parsed.error));
    if (parsed.success) save.mutate(parsed.data);
  };

  return (
    <Stack component="form" noValidate onSubmit={submit} spacing={2}>
      {save.isError && <Alert severity="error">{apiErrorMessage(t, save.error, "settings")}</Alert>}
      {save.isSuccess && <Alert severity="success">{t("settings.saved")}</Alert>}
      <TextField
        label={t("settings.fields.displayName")}
        value={values.displayName}
        onChange={(e) => setValues({ ...values, displayName: e.target.value })}
        error={!!invalid.displayName}
        helperText={invalid.displayName && t("settings.validation.displayName")}
        fullWidth
      />
      <TextField
        label={t("settings.fields.email")}
        type="email"
        value={values.email}
        onChange={(e) => setValues({ ...values, email: e.target.value })}
        error={!!invalid.email}
        helperText={invalid.email && t("settings.validation.email")}
        fullWidth
      />
      <TextField
        select
        label={t("settings.fields.locale")}
        value={values.locale}
        onChange={(e) => setValues({ ...values, locale: e.target.value as Account["locale"] })}
        fullWidth
      >
        {locales.map((locale) => (
          <MenuItem key={locale} value={locale}>
            {t(`settings.locales.${locale}`)}
          </MenuItem>
        ))}
      </TextField>
      <Autocomplete
        options={TIME_ZONES}
        value={values.timezone}
        onChange={(_, timezone) => timezone && setValues({ ...values, timezone })}
        disableClearable
        renderInput={(params) => <TextField {...params} label={t("settings.fields.timezone")} />}
      />
      <TextField
        select
        label={t("settings.fields.theme")}
        value={values.theme}
        onChange={(e) => setValues({ ...values, theme: e.target.value as Account["theme"] })}
        fullWidth
      >
        {THEMES.map((theme) => (
          <MenuItem key={theme} value={theme}>
            {t(`settings.themes.${theme}`)}
          </MenuItem>
        ))}
      </TextField>
      <div>
        <Button type="submit" variant="contained" loading={save.isPending}>
          {t("common.save")}
        </Button>
      </div>
    </Stack>
  );
}
