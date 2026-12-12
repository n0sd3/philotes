import CheckCircleOutlineIcon from "@mui/icons-material/CheckCircleOutlined";
import ErrorOutlinedIcon from "@mui/icons-material/ErrorOutlined";
import type { IcloudLoginTest, IcloudProbe } from "@philotes/shared";
import { Box, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";

function Line({ label, probe }: { label: string; probe: IcloudProbe }) {
  const { t } = useTranslation();
  const detail = probe.ok ? t("icloud.test.ok") : t([`icloud.failure.${probe.code ?? "UNKNOWN"}`, "icloud.failure.UNKNOWN"]);
  return (
    <Box sx={{ display: "flex", alignItems: "flex-start", gap: 1 }}>
      {probe.ok ? <CheckCircleOutlineIcon fontSize="small" color="success" /> : <ErrorOutlinedIcon fontSize="small" />}
      <Typography variant="body2" sx={{ minWidth: 0, overflowWrap: "anywhere" }}>
        <strong>{label}:</strong> {detail}
      </Typography>
    </Box>
  );
}

/** One line per service of a login test: calendar (CalDAV) and contacts (CardDAV). */
export function LoginTestResult({ test }: { test: IcloudLoginTest }) {
  const { t } = useTranslation();
  return (
    <Box sx={{ display: "grid", gap: 0.5 }}>
      <Line label={t("icloud.test.caldav")} probe={test.caldav} />
      <Line label={t("icloud.test.carddav")} probe={test.carddav} />
    </Box>
  );
}
