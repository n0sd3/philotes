import { Alert, Stack, Typography } from "@mui/material";
import { appleServices, type AppleService, type AppleStatus } from "@philotes/shared";
import { useTranslation } from "react-i18next";
import { formatInstant } from "../dates/format";
import { useAccountTimeZone } from "../../app/auth";

/** One line per service: what the bridge's own copy is doing, and what Apple has not yet taken from here. */
export function SyncLines({ status }: { status: AppleStatus }) {
  const { t, i18n } = useTranslation();
  const timeZone = useAccountTimeZone();
  const line = (service: AppleService) => {
    const name = t(`apple.services.${service}`);
    if (status.state === "alive" && !status.offered[service]) return t("apple.sync.notOffered", { service: name });
    const sync = status.sync[service];
    if (!sync) return null;
    if (sync.phase === "first_sync") return t("apple.sync.first", { service: name });
    if (sync.phase === "syncing") return t("apple.sync.syncing", { service: name });
    return sync.lastOkAt
      ? t("apple.sync.ready", { service: name, when: formatInstant(sync.lastOkAt, i18n.language, timeZone, { dateStyle: "medium", timeStyle: "short" }) })
      : null;
  };
  return (
    <Stack spacing={1}>
      {appleServices.map((service) => {
        const text = line(service);
        const sync = status.sync[service];
        return (
          <div key={service}>
            {text && (
              <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: "anywhere" }}>
                {text}
              </Typography>
            )}
            {sync?.lastError && (
              <Typography variant="body2" sx={{ color: "warning.main", overflowWrap: "anywhere" }}>
                {t(`apple.sync.error.${sync.lastError}`, { service: t(`apple.services.${service}`) })}
              </Typography>
            )}
          </div>
        );
      })}
      {status.sync.reminders && status.sync.reminders.pending > 0 && (
        <Typography variant="body2" color="text.secondary">
          {t("apple.gate.pending", { count: status.sync.reminders.pending })}
        </Typography>
      )}
      {status.sync.reminders && status.sync.reminders.refused > 0 && <Alert severity="warning">{t("apple.gate.refused", { count: status.sync.reminders.refused })}</Alert>}
    </Stack>
  );
}
