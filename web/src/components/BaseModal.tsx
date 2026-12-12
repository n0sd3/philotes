import CloseIcon from "@mui/icons-material/Close";
import { Box, Button, Dialog, DialogActions, DialogContent, IconButton, type PaperProps, Typography } from "@mui/material";
import { type FormEvent, type ReactNode, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import tokens from "../theme/tokens.json";

type Props = {
  open: boolean;
  title: string;
  /** Icon shown in the brand-coloured tile before the title. */
  icon?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  /** Label of the confirming button; without onConfirm or onSubmit there is only a Close button. */
  confirmText?: string;
  onConfirm?: () => void;
  /** Makes the dialog a form: Enter and the confirming button submit it. */
  onSubmit?: () => void;
  /** An action is running: nothing closes and the confirming button shows progress. */
  loading?: boolean;
  /** There are unsaved changes: closing asks before discarding them. */
  dirty?: boolean;
  /** The confirming action destroys something (red button). */
  destructive?: boolean;
  /** The confirming button cannot be used yet (what it acts on is not loaded). */
  confirmDisabled?: boolean;
  /** Form dialogs are full width (full screen below 600px); confirmations stay small and centred. */
  fullWidth?: boolean;
  maxWidth?: "xs" | "sm" | "md";
  /** A secondary action at the start of the action bar, away from Cancel and the confirming button (a destructive Delete). */
  startAction?: ReactNode;
};

/** Every dialog: neutral header (icon tile, title, close), a scrolling body and the action bar. */
export function BaseModal({
  open,
  title,
  icon,
  onClose,
  children,
  confirmText,
  onConfirm,
  onSubmit,
  loading = false,
  dirty = false,
  destructive = false,
  confirmDisabled = false,
  fullWidth = true,
  maxWidth = "sm",
  startAction,
}: Props) {
  const { t } = useTranslation();
  const titleId = useId();
  const [askDiscard, setAskDiscard] = useState(false);
  const confirming = onConfirm ?? onSubmit;

  const requestClose = () => {
    if (loading) return;
    if (dirty) setAskDiscard(true);
    else onClose();
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!loading) onSubmit?.();
  };

  return (
    <Dialog
      open={open}
      onClose={requestClose}
      fullWidth={fullWidth}
      maxWidth={maxWidth}
      aria-labelledby={titleId}
      // The paper becomes the <form>, so the action bar's submit button belongs to it. MUI does not type `component` here.
      slotProps={{ paper: onSubmit ? ({ component: "form", noValidate: true, onSubmit: submit } as PaperProps) : undefined }}
    >
      <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, pt: 2, pr: 2, pb: 1, pl: 2.5 }}>
        {icon && (
          <Box
            aria-hidden
            sx={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
              width: "36px",
              height: "36px",
              borderRadius: `${tokens.radius.md}px`,
              bgcolor: "primary.main",
              color: "primary.contrastText",
            }}
          >
            {icon}
          </Box>
        )}
        <Typography id={titleId} variant="h3" component="h2" sx={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>
          {title}
        </Typography>
        <IconButton aria-label={t("common.close")} onClick={requestClose} disabled={loading} sx={{ flexShrink: 0 }}>
          <CloseIcon />
        </IconButton>
      </Box>
      <DialogContent>{children}</DialogContent>
      <DialogActions>
        {confirming ? (
          <>
            {startAction && <Box sx={{ mr: "auto" }}>{startAction}</Box>}
            {/* The theme pushes the first button of its type to the left; with a start action that is the action's job (inline style beats the theme's selector). */}
            <Button variant="outlined" onClick={requestClose} disabled={loading} style={startAction ? { marginRight: 0 } : undefined}>
              {t("common.cancel")}
            </Button>
            <Button
              variant="contained"
              color={destructive ? "error" : "primary"}
              loading={loading}
              disabled={confirmDisabled}
              type={onSubmit ? "submit" : "button"}
              onClick={onSubmit ? undefined : onConfirm}
            >
              {confirmText ?? t("common.save")}
            </Button>
          </>
        ) : (
          <Button variant="outlined" onClick={requestClose}>
            {t("common.close")}
          </Button>
        )}
      </DialogActions>

      <Dialog open={askDiscard} onClose={() => setAskDiscard(false)} maxWidth="xs" aria-labelledby={`${titleId}-discard`}>
        <DialogContent>
          <Typography id={`${titleId}-discard`} variant="h4" component="h2" sx={{ mb: 1 }}>
            {t("common.discard.title")}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {t("common.discard.message")}
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button variant="outlined" onClick={() => setAskDiscard(false)}>
            {t("common.discard.keepEditing")}
          </Button>
          <Button
            variant="contained"
            color="error"
            onClick={() => {
              setAskDiscard(false);
              onClose();
            }}
          >
            {t("common.discard.confirm")}
          </Button>
        </DialogActions>
      </Dialog>
    </Dialog>
  );
}
