import RefreshIcon from "@mui/icons-material/Refresh";
import type { IcloudCalendar } from "@philotes/shared";
import { Alert, Box, Chip, FormControlLabel, List, ListItem, Radio, RadioGroup, Switch, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";
import { BaseModal } from "../../components/BaseModal";
import { RowActionIconButton } from "../../components/RowActionIconButton";
import { useIcloudAccounts, useIcloudCalendars, useUpdateIcloudCalendar } from "./api";
import { CalendarDot } from "./CalendarDot";
import { icloudErrorMessage } from "./errors";

/** Which iCloud calendars the calendar page shows, and which one receives new events. Each change is saved at once. */
export function CalendarChooser({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const accounts = useIcloudAccounts();
  const calendars = useIcloudCalendars();
  const update = useUpdateIcloudCalendar();
  const items = calendars.data?.items ?? [];
  const defaultId = items.find((c) => c.isDefault)?.id ?? "";
  const apple = (id: string) => accounts.data?.items.find((a) => a.id === id)?.appleId ?? t("icloud.providers.icloud");
  const groups = [...new Set(items.map((c) => c.accountId))];

  const row = (c: IcloudCalendar) => (
    <ListItem key={c.id} disableGutters sx={{ flexWrap: "wrap", columnGap: 1 }}>
      <Box sx={{ display: "flex", alignItems: "center", gap: 1, flex: "1 1 160px", minWidth: 0 }}>
        <CalendarDot color={c.color} />
        <Typography variant="body1" sx={{ minWidth: 0, overflowWrap: "anywhere" }}>
          {c.name}
        </Typography>
        {c.readOnly && <Chip size="small" variant="outlined" label={t("icloud.calendar.readOnly")} />}
      </Box>
      <Box sx={{ display: "flex", flexWrap: "wrap", columnGap: 1 }}>
        <FormControlLabel
          label={t("icloud.calendar.show")}
          control={
            <Switch
              checked={c.shown}
              disabled={update.isPending}
              onChange={(e) => update.mutate({ id: c.id, input: { shown: e.target.checked } })}
              // The visible word is "Show"; the accessible name adds which calendar.
              slotProps={{ input: { "aria-label": t("icloud.calendar.showNamed", { name: c.name }) } }}
            />
          }
          slotProps={{ typography: { variant: "body2" } }}
        />
        <FormControlLabel
          label={t("icloud.calendar.newEventsHere")}
          value={c.id}
          control={<Radio disabled={c.readOnly || update.isPending} slotProps={{ input: { "aria-label": t("icloud.calendar.newEventsNamed", { name: c.name }) } }} />}
          slotProps={{ typography: { variant: "body2" } }}
        />
      </Box>
    </ListItem>
  );

  return (
    <BaseModal open title={t("icloud.calendar.chooserTitle")} onClose={onClose} maxWidth="xs">
      <Box sx={{ display: "flex", justifyContent: "flex-end", mb: 1 }}>
        <RowActionIconButton aria-label={t("icloud.calendar.refresh")} onClick={() => void calendars.refetch()} disabled={calendars.isFetching}>
          <RefreshIcon />
        </RowActionIconButton>
      </Box>
      {update.isError && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {icloudErrorMessage(t, update.error)}
        </Alert>
      )}
      {calendars.isError && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {icloudErrorMessage(t, calendars.error)}
        </Alert>
      )}
      {calendars.data?.failures.map((f) => (
        <Alert key={`${f.accountId}/${f.code}`} severity="warning" sx={{ mb: 2 }}>
          {t("icloud.calendar.couldNotRead", { name: apple(f.accountId), reason: t([`icloud.errors.${f.code}`, "icloud.errors.ICLOUD_UNAVAILABLE"]) })}
        </Alert>
      ))}
      {calendars.data && items.length === 0 && <Typography color="text.secondary">{t("icloud.calendar.noCalendars")}</Typography>}
      <RadioGroup
        aria-label={t("icloud.calendar.newEventsGroup")}
        value={defaultId}
        onChange={(e) => update.mutate({ id: e.target.value, input: { isDefault: true } })}
      >
        {groups.map((accountId) => (
          <Box key={accountId} component="section" aria-label={apple(accountId)} sx={{ mb: 2 }}>
            <Typography variant="subtitle2" component="h3" sx={{ overflowWrap: "anywhere" }}>
              {apple(accountId)}
            </Typography>
            <List disablePadding>{items.filter((c) => c.accountId === accountId).map(row)}</List>
          </Box>
        ))}
      </RadioGroup>
    </BaseModal>
  );
}
