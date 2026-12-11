import { Alert, Button } from "@mui/material";
import { useTranslation } from "react-i18next";
import { apiErrorMessage } from "./apiErrorMessage";

/** Shown instead of a list or page whose data failed to load. */
export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const { t } = useTranslation();
  return (
    <Alert
      severity="error"
      action={
        onRetry && (
          <Button color="inherit" size="small" onClick={onRetry}>
            {t("common.retry")}
          </Button>
        )
      }
    >
      {apiErrorMessage(t, error)}
    </Alert>
  );
}
