import VisibilityIcon from "@mui/icons-material/Visibility";
import VisibilityOffIcon from "@mui/icons-material/VisibilityOff";
import { mailAddressSchema, type IcloudAccount, type IcloudProvider } from "@philotes/shared";
import { Alert, Box, IconButton, InputAdornment, Link, List, ListItemButton, ListItemText, TextField, Typography } from "@mui/material";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { FormDialog } from "../../components/FormDialog";
import tokens from "../../theme/tokens.json";
import { loginTestOf, useCreateIcloudAccount, useUpdateIcloudPassword } from "./api";
import { icloudErrorMessage } from "./errors";
import { LoginTestResult } from "./LoginTestResult";

const HELP_LINK = "https://support.apple.com/en-us/102654";

function Help({ provider }: { provider: IcloudProvider }) {
  const { t } = useTranslation();
  const lines = provider === "dev" ? ["dev"] : ["p1", "p2", "p3", "p4", "p5"];
  return (
    <Box sx={{ display: "grid", gap: 1 }}>
      {lines.map((key) => (
        <Typography key={key} variant="body2" color="text.secondary" sx={{ overflowWrap: "anywhere" }}>
          {t(`icloud.help.${key}`)}
        </Typography>
      ))}
      {provider === "icloud" && (
        <Typography variant="body2" sx={{ overflowWrap: "anywhere" }}>
          <Link href={HELP_LINK} target="_blank" rel="noopener noreferrer">
            {t("icloud.help.link")}
          </Link>
        </Typography>
      )}
    </Box>
  );
}

type Props = { mode: "add"; providers: IcloudProvider[]; onClose: () => void } | { mode: "password"; account: IcloudAccount; onClose: () => void };

/** Adds an iCloud account or replaces the app-specific password of one. The password lives in this dialog's state alone: never shown back, stored or cached. */
export function AccountDialog(props: Props) {
  const { t } = useTranslation();
  const account = props.mode === "password" ? props.account : null;
  const providers = props.mode === "add" ? props.providers : [];
  const [provider, setProvider] = useState<IcloudProvider>(account?.provider ?? providers[0] ?? "icloud");
  const [appleId, setAppleId] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [touched, setTouched] = useState(false);
  const done = () => {
    setPassword("");
    props.onClose();
  };
  const create = useCreateIcloudAccount(done);
  const update = useUpdateIcloudPassword(account?.id ?? "", done);
  const action = account ? update : create;
  const appleIdOk = account !== null || mailAddressSchema.safeParse(appleId.trim()).success;
  const passwordOk = password.length > 0;
  const test = loginTestOf(action.error);

  return (
    <FormDialog
      open
      title={account ? t("icloud.accounts.passwordTitle", { appleId: account.appleId }) : t("icloud.accounts.addTitle")}
      submitLabel={account ? t("icloud.accounts.passwordSubmit") : t("icloud.accounts.addSubmit")}
      loading={action.isPending}
      dirty={appleId !== "" || password !== ""}
      error={action.error && !test ? icloudErrorMessage(t, action.error) : undefined}
      onSubmit={() => {
        setTouched(true);
        if (!appleIdOk || !passwordOk) return;
        if (account) update.mutate({ password });
        else create.mutate({ provider, appleId: appleId.trim(), password });
      }}
      onClose={() => {
        setPassword("");
        props.onClose();
      }}
    >
      {!account && providers.length > 1 && (
        <List role="radiogroup" aria-label={t("icloud.accounts.provider")} disablePadding sx={{ display: "grid", gap: "8px" }}>
          {providers.map((p) => (
            <ListItemButton
              key={p}
              role="radio"
              aria-checked={provider === p}
              selected={provider === p}
              onClick={() => setProvider(p)}
              sx={{ bgcolor: "action.hover", borderRadius: `${tokens.radius.md}px` }}
            >
              <ListItemText primary={t(`icloud.providers.${p}`)} />
            </ListItemButton>
          ))}
        </List>
      )}
      {!account && (
        <TextField
          type="email"
          label={t("icloud.accounts.appleId")}
          value={appleId}
          onChange={(e) => setAppleId(e.target.value)}
          error={touched && !appleIdOk}
          helperText={touched && !appleIdOk ? t("icloud.accounts.appleIdInvalid") : undefined}
          autoComplete="off"
          slotProps={{ htmlInput: { maxLength: 254, spellCheck: false, autoCapitalize: "none" } }}
          fullWidth
          autoFocus
        />
      )}
      <TextField
        type={show ? "text" : "password"}
        label={t("icloud.accounts.password")}
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        error={touched && !passwordOk}
        helperText={touched && !passwordOk ? t("icloud.accounts.passwordRequired") : t("icloud.accounts.passwordHelp")}
        // An app-specific password is never remembered by the browser or the app.
        autoComplete="new-password"
        slotProps={{
          htmlInput: { maxLength: 512, spellCheck: false, autoCapitalize: "none" },
          input: {
            endAdornment: (
              <InputAdornment position="end">
                <IconButton aria-label={t(show ? "icloud.accounts.hidePassword" : "icloud.accounts.showPassword")} aria-pressed={show} onClick={() => setShow(!show)} edge="end">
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
            {t("icloud.errors.ICLOUD_LOGIN_FAILED")}
          </Typography>
          <LoginTestResult test={test} />
        </Alert>
      )}
      <Help provider={provider} />
    </FormDialog>
  );
}
