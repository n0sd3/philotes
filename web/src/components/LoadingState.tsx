import { Box, CircularProgress } from "@mui/material";
import { useTranslation } from "react-i18next";

export function LoadingState() {
  const { t } = useTranslation();
  return (
    <Box sx={{ display: "flex", justifyContent: "center", py: 6 }}>
      <CircularProgress aria-label={t("common.loading")} />
    </Box>
  );
}
