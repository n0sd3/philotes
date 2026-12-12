import { Alert, Stack } from "@mui/material";
import type { ReactNode } from "react";
import { BaseModal } from "./BaseModal";

type Props = {
  open: boolean;
  title: string;
  submitLabel?: string;
  loading?: boolean;
  /** Message of a failed submit (field errors go on the fields). */
  error?: string;
  /** Unsaved changes: closing asks before discarding them. */
  dirty?: boolean;
  onSubmit: () => void;
  onClose: () => void;
  /** A form with many fields (a message) takes the wider dialog. */
  maxWidth?: "sm" | "md";
  /** Shown at the start of the action bar (see BaseModal). */
  startAction?: ReactNode;
  children: ReactNode;
};

/** Dialog wrapping a form: fields stacked at full width, Enter submits, full screen on phones. */
export function FormDialog({ open, title, submitLabel, loading, error, dirty, onSubmit, onClose, maxWidth, startAction, children }: Props) {
  return (
    <BaseModal open={open} title={title} confirmText={submitLabel} loading={loading} dirty={dirty} onSubmit={onSubmit} onClose={onClose} maxWidth={maxWidth} startAction={startAction}>
      <Stack spacing={2} sx={{ pt: 1 }}>
        {error && <Alert severity="error">{error}</Alert>}
        {children}
      </Stack>
    </BaseModal>
  );
}
