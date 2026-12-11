import DownloadIcon from "@mui/icons-material/Download";
import { Button, Paper, Stack, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";

const EXPORTS = [
  { key: "vcard", href: "/api/v1/transfer/export/vcard" },
  { key: "json", href: "/api/v1/transfer/export/json" },
] as const;

/** Two downloads. They are plain links: the session cookie goes with them and the server names the file. */
export function ExportSection() {
  const { t } = useTranslation();
  return (
    <section>
      <Typography variant="h6" component="h2" sx={{ mb: 2 }}>
        {t("transfer.export.title")}
      </Typography>
      <Stack direction={{ xs: "column", md: "row" }} spacing={2} useFlexGap>
        {EXPORTS.map(({ key, href }) => (
          <Paper key={key} variant="outlined" sx={{ p: 2, flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
            <Typography variant="subtitle1" component="h3">
              {t(`transfer.export.${key}.title`)}
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ flexGrow: 1 }}>
              {t(`transfer.export.${key}.description`)}
            </Typography>
            <Button component="a" href={href} download variant="outlined" startIcon={<DownloadIcon />} sx={{ alignSelf: "flex-start" }}>
              {t(`transfer.export.${key}.button`)}
            </Button>
          </Paper>
        ))}
      </Stack>
    </section>
  );
}
