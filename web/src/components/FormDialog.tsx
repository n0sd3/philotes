import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, useMediaQuery, useTheme } from "@mui/material";
import type { FormEvent, ReactNode } from "react";
import { useTranslation } from "react-i18next";

type Props = {
  open: boolean;
  title: string;
  submitLabel?: string;
  loading?: boolean;
  /** Message of a failed submit (field errors go on the fields). */
  error?: string;
  onSubmit: () => void;
  onClose: () => void;
  children: ReactNode;
};

/** Dialog wrapping a form: fields stacked, Enter submits, full screen on phones. */
export function FormDialog({ open, title, submitLabel, loading, error, onSubmit, onClose, children }: Props) {
  const { t } = useTranslation();
  const fullScreen = useMediaQuery(useTheme().breakpoints.down("sm"));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSubmit();
  };
  return (
    <Dialog open={open} onClose={loading ? undefined : onClose} fullWidth maxWidth="sm" fullScreen={fullScreen}>
      {/* The form is a flex column so DialogContent keeps scrolling between title and actions. */}
      <Box
        component="form"
        noValidate
        onSubmit={submit}
        sx={{ display: "flex", flexDirection: "column", minHeight: 0, flex: 1 }}
      >
        <DialogTitle>{title}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ pt: 1 }}>
            {error && <Alert severity="error">{error}</Alert>}
            {children}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={loading}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" variant="contained" loading={loading}>
            {submitLabel ?? t("common.save")}
          </Button>
        </DialogActions>
      </Box>
    </Dialog>
  );
}
