import VisibilityIcon from "@mui/icons-material/Visibility";
import VisibilityOffIcon from "@mui/icons-material/VisibilityOff";
import { mailAddressSchema, type MailAccount, type MailProvider } from "@philotes/shared";
import { Alert, Box, IconButton, InputAdornment, Link, List, ListItemButton, ListItemText, TextField, Typography } from "@mui/material";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { FormDialog } from "../../components/FormDialog";
import tokens from "../../theme/tokens.json";
import { loginTestOf, useCreateAccount, useUpdateAccountPassword } from "./api";
import { mailErrorMessage } from "./errors";
import { LoginTestResult } from "./LoginTestResult";

const HELP_LINK: Record<MailProvider, string | null> = {
  icloud: "https://support.apple.com/en-us/102654",
  gmail: "https://myaccount.google.com/apppasswords",
  dev: null,
};

/** Where to create an app password and what it needs, for the provider chosen. */
function ProviderHelp({ provider }: { provider: MailProvider }) {
  const { t } = useTranslation();
  const href = HELP_LINK[provider];
  const lines = provider === "dev" ? ["p1"] : ["p1", "p2", "p3", "p4"];
  return (
    <Box sx={{ display: "grid", gap: 1 }}>
      {lines.map((key) => (
        <Typography key={key} variant="body2" color="text.secondary" sx={{ overflowWrap: "anywhere" }}>
          {t(`mail.help.${provider}.${key}`)}
        </Typography>
      ))}
      {href && (
        <Typography variant="body2" sx={{ overflowWrap: "anywhere" }}>
          <Link href={href} target="_blank" rel="noopener noreferrer">
            {t(`mail.help.${provider}.link`)}
          </Link>
        </Typography>
      )}
    </Box>
  );
}

type Props = { mode: "add"; providers: MailProvider[]; onClose: () => void } | { mode: "password"; account: MailAccount; onClose: () => void };

/** Adds an account or replaces the app password of one. The password lives in this dialog's state alone: it is never shown back, stored or cached. */
export function AccountDialog(props: Props) {
  const { t } = useTranslation();
  const account = props.mode === "password" ? props.account : null;
  const providers = props.mode === "add" ? props.providers : [];
  const [provider, setProvider] = useState<MailProvider>(account?.provider ?? providers[0] ?? "icloud");
  const [address, setAddress] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [touched, setTouched] = useState(false);
  const done = () => {
    setPassword("");
    props.onClose();
  };
  const create = useCreateAccount(done);
  const update = useUpdateAccountPassword(account?.id ?? "", done);
  const action = account ? update : create;
  const addressOk = account !== null || mailAddressSchema.safeParse(address.trim()).success;
  const passwordOk = password.length > 0;
  const test = loginTestOf(action.error);

  return (
    <FormDialog
      open
      title={account ? t("mail.accounts.passwordTitle", { address: account.address }) : t("mail.accounts.addTitle")}
      submitLabel={account ? t("mail.accounts.passwordSubmit") : t("mail.accounts.addSubmit")}
      loading={action.isPending}
      dirty={address !== "" || password !== ""}
      error={action.error && !test ? mailErrorMessage(t, action.error) : undefined}
      onSubmit={() => {
        setTouched(true);
        if (!addressOk || !passwordOk) return;
        if (account) update.mutate({ password });
        else create.mutate({ provider, address: address.trim(), password });
      }}
      onClose={() => {
        setPassword("");
        props.onClose();
      }}
    >
      {!account && providers.length > 1 && (
        <List role="radiogroup" aria-label={t("mail.accounts.provider")} disablePadding sx={{ display: "grid", gap: "8px" }}>
          {providers.map((p) => (
            <ListItemButton
              key={p}
              role="radio"
              aria-checked={provider === p}
              selected={provider === p}
              onClick={() => setProvider(p)}
              sx={{ bgcolor: "action.hover", borderRadius: `${tokens.radius.md}px` }}
            >
              <ListItemText primary={t(`mail.providers.${p}`)} />
            </ListItemButton>
          ))}
        </List>
      )}
      {!account && (
        <TextField
          type="email"
          label={t("mail.accounts.address")}
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          error={touched && !addressOk}
          helperText={touched && !addressOk ? t("mail.accounts.addressInvalid") : undefined}
          autoComplete="off"
          slotProps={{ htmlInput: { maxLength: 254, spellCheck: false, autoCapitalize: "none" } }}
          fullWidth
          autoFocus
        />
      )}
      <TextField
        type={show ? "text" : "password"}
        label={t("mail.accounts.password")}
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        error={touched && !passwordOk}
        helperText={touched && !passwordOk ? t("mail.accounts.passwordRequired") : t("mail.accounts.passwordHelp")}
        // An app password is never remembered by the browser or the app.
        autoComplete="new-password"
        slotProps={{
          htmlInput: { maxLength: 512, spellCheck: false, autoCapitalize: "none" },
          input: {
            endAdornment: (
              <InputAdornment position="end">
                <IconButton aria-label={t(show ? "mail.accounts.hidePassword" : "mail.accounts.showPassword")} aria-pressed={show} onClick={() => setShow(!show)} edge="end">
                  {show ? <VisibilityOffIcon /> : <VisibilityIcon />}
                </IconButton>
              </InputAdornment>
            ),
          },
        }}
        fullWidth
        autoFocus={account !== null}
      />
      {test && (
        <Alert severity="error">
          <Typography variant="body2" sx={{ mb: 1 }}>
            {t("mail.errors.MAIL_LOGIN_FAILED")}
          </Typography>
          <LoginTestResult test={test} />
        </Alert>
      )}
      <ProviderHelp provider={provider} />
    </FormDialog>
  );
}
