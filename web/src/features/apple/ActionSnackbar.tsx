import { Alert, Button, Snackbar } from "@mui/material";
import { useTranslation } from "react-i18next";
import { useNavSurface } from "../../app/navigation";
import tokens from "../../theme/tokens.json";
import type { Notice } from "./notice";

const { pillHeight, pillMargin } = tokens.nav;
/** Above the floating pill of the phone navigation. */
const ABOVE_PILL = `calc(${pillHeight + pillMargin + 16}px + env(safe-area-inset-bottom))`;

/** The outcome of an action, with Undo when it can be taken back. */
export function ActionSnackbar({ notice, onClose }: { notice: Notice | null; onClose: () => void }) {
  const { t } = useTranslation();
  const narrow = useNavSurface() === "pill";
  return (
    <Snackbar
      open={notice !== null}
      autoHideDuration={notice?.undo ? 10_000 : 8000}
      onClose={(_, reason) => reason !== "clickaway" && onClose()}
      anchorOrigin={{ vertical: "bottom", horizontal: "center" }}
      sx={narrow ? { bottom: ABOVE_PILL } : undefined}
    >
      {notice ? (
        <Alert
          severity={notice.severity}
          onClose={onClose}
          sx={{ width: "100%" }}
          action={
            notice.undo && (
              <Button
                color="inherit"
                size="small"
                onClick={() => {
                  notice.undo?.();
                  onClose();
                }}
              >
                {t("apple.undo")}
              </Button>
            )
          }
        >
          {notice.text}
        </Alert>
      ) : undefined}
    </Snackbar>
  );
}
