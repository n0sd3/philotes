import AddIcon from "@mui/icons-material/Add";
import DeleteOutlinedIcon from "@mui/icons-material/DeleteOutlined";
import ImportContactsIcon from "@mui/icons-material/ImportContacts";
import LockResetIcon from "@mui/icons-material/LockReset";
import NetworkCheckIcon from "@mui/icons-material/NetworkCheck";
import type { IcloudAccount, IcloudAccountStatus } from "@philotes/shared";
import { Alert, Box, Button, List, ListItem, ListItemText, Paper, Typography } from "@mui/material";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";
import { LoadingState } from "../../components/LoadingState";
import { RowActionIconButton } from "../../components/RowActionIconButton";
import { AccountDialog } from "./AccountDialog";
import { useDeleteIcloudAccount, useIcloudAccounts, useTestIcloudAccount } from "./api";
import { icloudErrorMessage } from "./errors";
import { LoginTestResult } from "./LoginTestResult";

const STATUS_COLOR: Record<IcloudAccountStatus, string> = { active: "success.main", auth_error: "warning.main" };

/** The iCloud accounts (calendar and contacts), under the e-mail accounts of the Connections page. */
export default function AccountsSection() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const accounts = useIcloudAccounts();
  const test = useTestIcloudAccount();
  const remove = useDeleteIcloudAccount();
  const [dialog, setDialog] = useState<"add" | IcloudAccount | null>(null);
  const [removing, setRemoving] = useState<IcloudAccount | null>(null);
  const [tested, setTested] = useState<string | null>(null);
  const providers = accounts.data?.providers ?? [];

  const closeRemove = () => {
    setRemoving(null);
    remove.reset();
  };

  return (
    <Box component="section" aria-labelledby="icloud-accounts-title" sx={{ mt: 4 }}>
      <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 1, mb: 2 }}>
        <Typography id="icloud-accounts-title" variant="h6" component="h2" sx={{ flex: "1 1 200px", minWidth: 0 }}>
          {t("icloud.accounts.title")}
        </Typography>
        <Button variant="contained" startIcon={<AddIcon />} onClick={() => setDialog("add")} disabled={providers.length === 0}>
          {t("icloud.accounts.add")}
        </Button>
      </Box>
      {test.isError && (
        <Alert severity="error" onClose={() => test.reset()} sx={{ mb: 2 }}>
          {icloudErrorMessage(t, test.error)}
        </Alert>
      )}
      {test.data && tested && (
        <Alert severity={test.data.caldav.ok && test.data.carddav.ok ? "success" : "error"} onClose={() => test.reset()} sx={{ mb: 2 }}>
          <Typography variant="body2" sx={{ mb: 1, overflowWrap: "anywhere" }}>
            {t("icloud.accounts.testResult", { appleId: tested })}
          </Typography>
          <LoginTestResult test={test.data} />
        </Alert>
      )}
      {accounts.isPending ? (
        <LoadingState />
      ) : accounts.isError ? (
        <ErrorState error={accounts.error} message={icloudErrorMessage(t, accounts.error)} onRetry={() => void accounts.refetch()} />
      ) : accounts.data.items.length === 0 ? (
        <Paper>
          <EmptyState title={t("icloud.accounts.empty.title")} description={t("icloud.accounts.empty.description")} />
        </Paper>
      ) : (
        <Paper>
          <List aria-label={t("icloud.accounts.title")}>
            {accounts.data.items.map((a) => (
              <ListItem key={a.id} sx={{ flexWrap: "wrap", gap: 1 }}>
                <ListItemText
                  sx={{ flex: "1 1 200px", minWidth: 0 }}
                  primary={a.appleId}
                  secondary={
                    <>
                      <Typography component="span" variant="body2" sx={{ color: STATUS_COLOR[a.status], fontWeight: 600 }}>
                        {t(`icloud.accounts.status.${a.status}`)}
                      </Typography>
                      {` · ${t(`icloud.providers.${a.provider}`)}`}
                      {a.status === "auth_error" && a.lastErrorCode && ` · ${t(`icloud.accounts.problem.${a.lastErrorCode}`)}`}
                    </>
                  }
                  slotProps={{ primary: { sx: { overflowWrap: "anywhere" } }, secondary: { sx: { overflowWrap: "anywhere" } } }}
                />
                <Box sx={{ display: "flex", flexShrink: 0 }}>
                  <RowActionIconButton
                    aria-label={t("icloud.accounts.test", { appleId: a.appleId })}
                    disabled={test.isPending}
                    onClick={() => {
                      setTested(a.appleId);
                      test.mutate(a.id);
                    }}
                  >
                    <NetworkCheckIcon />
                  </RowActionIconButton>
                  <RowActionIconButton aria-label={t("icloud.accounts.updatePassword", { appleId: a.appleId })} onClick={() => setDialog(a)}>
                    <LockResetIcon />
                  </RowActionIconButton>
                  <RowActionIconButton aria-label={t("icloud.accounts.importContacts", { appleId: a.appleId })} onClick={() => void navigate("/import-export#icloud")}>
                    <ImportContactsIcon />
                  </RowActionIconButton>
                  <RowActionIconButton aria-label={t("icloud.accounts.remove", { appleId: a.appleId })} onClick={() => setRemoving(a)}>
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
        title={t("icloud.accounts.removeTitle", { appleId: removing?.appleId ?? "" })}
        message={t("icloud.accounts.removeMessage")}
        confirmLabel={t("icloud.accounts.removeConfirm")}
        destructive
        loading={remove.isPending}
        error={remove.isError ? icloudErrorMessage(t, remove.error) : undefined}
        onConfirm={() => removing && remove.mutate(removing.id, { onSuccess: closeRemove })}
        onClose={closeRemove}
      />
    </Box>
  );
}
