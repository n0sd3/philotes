import AddIcon from "@mui/icons-material/Add";
import DeleteOutlinedIcon from "@mui/icons-material/DeleteOutlined";
import LockResetIcon from "@mui/icons-material/LockReset";
import NetworkCheckIcon from "@mui/icons-material/NetworkCheck";
import type { MailAccount, MailAccountStatus } from "@philotes/shared";
import { Alert, Box, Button, List, ListItem, ListItemText, Paper, Typography } from "@mui/material";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";
import { LoadingState } from "../../components/LoadingState";
import { RowActionIconButton } from "../../components/RowActionIconButton";
import { AccountDialog } from "./AccountDialog";
import { useDeleteAccount, useMailAccounts, useTestAccount } from "./api";
import { mailErrorMessage } from "./errors";
import { LoginTestResult } from "./LoginTestResult";

const STATUS_COLOR: Record<MailAccountStatus, string> = { active: "success.main", auth_error: "warning.main" };

/** The e-mail accounts, under the connections of the Connections page. */
export default function AccountsSection() {
  const { t } = useTranslation();
  const accounts = useMailAccounts();
  const test = useTestAccount();
  const remove = useDeleteAccount();
  const [dialog, setDialog] = useState<"add" | MailAccount | null>(null);
  const [removing, setRemoving] = useState<MailAccount | null>(null);
  const [tested, setTested] = useState<string | null>(null);
  const providers = accounts.data?.providers ?? [];

  const closeRemove = () => {
    setRemoving(null);
    remove.reset();
  };

  return (
    <Box component="section" aria-labelledby="mail-accounts-title" sx={{ mt: 4 }}>
      <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 1, mb: 2 }}>
        <Typography id="mail-accounts-title" variant="h6" component="h2" sx={{ flex: "1 1 200px", minWidth: 0 }}>
          {t("mail.accounts.title")}
        </Typography>
        <Button variant="contained" startIcon={<AddIcon />} onClick={() => setDialog("add")} disabled={providers.length === 0}>
          {t("mail.accounts.add")}
        </Button>
      </Box>
      {test.isError && (
        <Alert severity="error" onClose={() => test.reset()} sx={{ mb: 2 }}>
          {mailErrorMessage(t, test.error)}
        </Alert>
      )}
      {test.data && tested && (
        <Alert severity={test.data.imap.ok && test.data.smtp.ok ? "success" : "error"} onClose={() => test.reset()} sx={{ mb: 2 }}>
          <Typography variant="body2" sx={{ mb: 1, overflowWrap: "anywhere" }}>
            {t("mail.accounts.testResult", { address: tested })}
          </Typography>
          <LoginTestResult test={test.data} />
        </Alert>
      )}
      {accounts.isPending ? (
        <LoadingState />
      ) : accounts.isError ? (
        <ErrorState error={accounts.error} message={mailErrorMessage(t, accounts.error)} onRetry={() => void accounts.refetch()} />
      ) : accounts.data.items.length === 0 ? (
        <Paper>
          <EmptyState title={t("mail.accounts.empty.title")} description={t("mail.accounts.empty.description")} />
        </Paper>
      ) : (
        <Paper>
          <List aria-label={t("mail.accounts.title")}>
            {accounts.data.items.map((a) => (
              <ListItem key={a.id} sx={{ flexWrap: "wrap", gap: 1 }}>
                <ListItemText
                  sx={{ flex: "1 1 200px", minWidth: 0 }}
                  primary={a.address}
                  secondary={
                    <>
                      <Typography component="span" variant="body2" sx={{ color: STATUS_COLOR[a.status], fontWeight: 600 }}>
                        {t(`mail.accounts.status.${a.status}`)}
                      </Typography>
                      {` · ${t(`mail.providers.${a.provider}`)}`}
                      {a.status === "auth_error" && a.lastErrorCode && ` · ${t([`mail.failure.${a.lastErrorCode}`, "mail.failure.UNKNOWN"])}`}
                    </>
                  }
                  slotProps={{ primary: { sx: { overflowWrap: "anywhere" } }, secondary: { sx: { overflowWrap: "anywhere" } } }}
                />
                <Box sx={{ display: "flex", flexShrink: 0 }}>
                  <RowActionIconButton
                    aria-label={t("mail.accounts.test", { address: a.address })}
                    disabled={test.isPending}
                    onClick={() => {
                      setTested(a.address);
                      test.mutate(a.id);
                    }}
                  >
                    <NetworkCheckIcon />
                  </RowActionIconButton>
                  <RowActionIconButton aria-label={t("mail.accounts.updatePassword", { address: a.address })} onClick={() => setDialog(a)}>
                    <LockResetIcon />
                  </RowActionIconButton>
                  <RowActionIconButton aria-label={t("mail.accounts.remove", { address: a.address })} onClick={() => setRemoving(a)}>
                    <DeleteOutlinedIcon />
                  </RowActionIconButton>
                </Box>
              </ListItem>
            ))}
          </List>
        </Paper>
      )}
      {dialog === "add" && <AccountDialog mode="add" providers={providers} onClose={() => setDialog(null)} />}
      {dialog && dialog !== "add" && <AccountDialog mode="password" account={dialog} onClose={() => setDialog(null)} />}
      <ConfirmDialog
        open={removing !== null}
        title={t("mail.accounts.removeTitle", { address: removing?.address ?? "" })}
        message={t("mail.accounts.removeMessage")}
        confirmLabel={t("mail.accounts.removeConfirm")}
        destructive
        loading={remove.isPending}
        error={remove.isError ? mailErrorMessage(t, remove.error) : undefined}
        onConfirm={() => removing && remove.mutate(removing.id, { onSuccess: closeRemove })}
        onClose={closeRemove}
      />
    </Box>
  );
}
