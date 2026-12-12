import { Alert, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";
import { BaseModal } from "./BaseModal";

type Props = {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  /** Red confirm button, for deletions. */
  destructive?: boolean;
  loading?: boolean;
  /** Message shown when the confirmed action failed. */
  error?: string;
  onConfirm: () => void;
  onClose: () => void;
};

/** A question before an action; it stays a small centred dialog on every screen. */
export function ConfirmDialog({ open, title, message, confirmLabel, destructive, loading, error, onConfirm, onClose }: Props) {
  const { t } = useTranslation();
  return (
    <BaseModal
      open={open}
      title={title}
      confirmText={confirmLabel ?? t("common.confirm")}
      destructive={destructive}
      loading={loading}
      onConfirm={onConfirm}
      onClose={onClose}
      fullWidth={false}
      maxWidth="xs"
    >
      <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: "anywhere" }}>
        {message}
      </Typography>
      {error && (
        <Alert severity="error" sx={{ mt: 2 }}>
          {error}
        </Alert>
      )}
    </BaseModal>
  );
}
