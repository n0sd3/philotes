import { Box, Skeleton } from "@mui/material";
import { useTranslation } from "react-i18next";
import tokens from "../theme/tokens.json";

/** Placeholder rows while a list or page loads; announced as "Loading". */
export function LoadingState() {
  const { t } = useTranslation();
  return (
    <Box role="status" aria-label={t("common.loading")} aria-busy sx={{ display: "grid", gap: 1, py: 1 }}>
      {[0, 1, 2].map((row) => (
        <Skeleton key={row} variant="rounded" height={tokens.control.row} />
      ))}
    </Box>
  );
}
