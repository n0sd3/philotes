import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import { Badge, Box, Button, List, ListItemButton, ListItemIcon, ListItemText, MenuItem, Skeleton, TextField } from "@mui/material";
import type { MailAccount, MailFolder } from "@philotes/shared";
import { useTranslation } from "react-i18next";
import { Link as RouterLink } from "react-router";
import { ErrorState } from "../../components/ErrorState";
import { folderDepth, folderIcon, useFolderName } from "./folders";
import { mailErrorMessage } from "./errors";
import { mailPath } from "./paths";

type Props = {
  accounts: MailAccount[];
  account: MailAccount;
  folders: MailFolder[] | undefined;
  loading: boolean;
  error: unknown;
  onRetry: () => void;
  folderId: string;
  onAccount: (id: string) => void;
  onCompose: () => void;
  /** A folder was chosen: the drawer that holds this pane closes. */
  onNavigate?: () => void;
};

/** Accounts (when there are several), Write, and the account's folders with their unread counts. */
export function FolderPane({ accounts, account, folders, loading, error, onRetry, folderId, onAccount, onCompose, onNavigate }: Props) {
  const { t } = useTranslation();
  const folderName = useFolderName();
  return (
    <Box component="nav" aria-label={t("mail.folders.label")} sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
      {accounts.length > 1 && (
        <TextField select fullWidth label={t("mail.accounts.switch")} value={account.id} onChange={(e) => onAccount(e.target.value)}>
          {accounts.map((a) => (
            <MenuItem key={a.id} value={a.id} sx={{ whiteSpace: "normal", overflowWrap: "anywhere" }}>
              {a.address}
            </MenuItem>
          ))}
        </TextField>
      )}
      <Button variant="contained" startIcon={<EditOutlinedIcon />} onClick={onCompose} fullWidth>
        {t("mail.compose.write")}
      </Button>
      {loading ? (
        <Box role="status" aria-label={t("common.loading")} aria-busy sx={{ display: "grid", gap: 1 }}>
          {[0, 1, 2, 3, 4].map((row) => (
            <Skeleton key={row} variant="rounded" height={40} />
          ))}
        </Box>
      ) : error || !folders ? (
        <ErrorState error={error} message={mailErrorMessage(t, error)} onRetry={onRetry} />
      ) : (
        <List aria-label={t("mail.folders.label")} disablePadding>
          {folders.map((f) => {
            const selected = f.id === folderId;
            return (
              <ListItemButton
                key={f.id}
                component={RouterLink}
                to={mailPath(account.id, f.id)}
                selected={selected}
                aria-current={selected ? "page" : undefined}
                onClick={onNavigate}
                sx={{ pl: `${16 + folderDepth(f) * 16}px`, gap: 1 }}
              >
                <ListItemIcon sx={{ minWidth: "32px" }}>{folderIcon(f.role)}</ListItemIcon>
                <ListItemText primary={folderName(f)} slotProps={{ primary: { sx: { overflowWrap: "anywhere", fontWeight: f.unseen ? 600 : undefined } } }} />
                {f.unseen ? (
                  <Badge badgeContent={f.unseen} max={999} color="primary" sx={{ mr: 2 }} slotProps={{ badge: { "aria-label": t("mail.folders.unread", { count: f.unseen }) } }} />
                ) : null}
              </ListItemButton>
            );
          })}
        </List>
      )}
    </Box>
  );
}
