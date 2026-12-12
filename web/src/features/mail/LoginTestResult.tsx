import CheckCircleOutlineIcon from "@mui/icons-material/CheckCircleOutlined";
import ErrorOutlinedIcon from "@mui/icons-material/ErrorOutlined";
import type { MailLoginTest, MailProbe } from "@philotes/shared";
import { Box, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";

function Line({ label, probe }: { label: string; probe: MailProbe }) {
  const { t } = useTranslation();
  const detail = probe.ok
    ? t("mail.test.ok")
    : [t([`mail.failure.${probe.code ?? "UNKNOWN"}`, "mail.failure.UNKNOWN"]), probe.hint && t(`mail.hint.${probe.hint}`, { defaultValue: "" })].filter(Boolean).join(" ");
  return (
    <Box sx={{ display: "flex", alignItems: "flex-start", gap: 1 }}>
      {probe.ok ? <CheckCircleOutlineIcon fontSize="small" color="success" /> : <ErrorOutlinedIcon fontSize="small" />}
      <Typography variant="body2" sx={{ minWidth: 0, overflowWrap: "anywhere" }}>
        <strong>{label}:</strong> {detail}
      </Typography>
    </Box>
  );
}

/** One line per service of a login test: receiving (IMAP) and sending (SMTP). */
export function LoginTestResult({ test }: { test: MailLoginTest }) {
  const { t } = useTranslation();
  return (
    <Box sx={{ display: "grid", gap: 0.5 }}>
      <Line label={t("mail.test.imap")} probe={test.imap} />
      <Line label={t("mail.test.smtp")} probe={test.smtp} />
    </Box>
  );
}
