import { icloudWeekdays, type IcloudWeekday } from "@philotes/shared";
import { Box, MenuItem, TextField, ToggleButton, ToggleButtonGroup, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";
import type { RepeatValues } from "./repeat";

const FREQUENCIES = ["none", "daily", "weekly", "monthly", "yearly"] as const;
const ENDS = ["never", "until", "count"] as const;
const ENDS_LABEL = { never: "endsNever", until: "endsUntil", count: "endsCount" } as const;

/** Repeat selector of the event form: frequency, weekdays for a weekly rule, and how it ends. */
export function RepeatFields({ value, onChange, disabled, invalid }: { value: RepeatValues; onChange: (value: RepeatValues) => void; disabled: boolean; invalid: boolean }) {
  const { t } = useTranslation();
  const set = (change: Partial<RepeatValues>) => onChange({ ...value, ...change });
  return (
    <Box sx={{ display: "grid", gap: 2 }}>
      <TextField select label={t("icloud.event.repeat.label")} value={value.frequency} onChange={(e) => set({ frequency: e.target.value as RepeatValues["frequency"] })} disabled={disabled} fullWidth>
        {FREQUENCIES.map((f) => (
          <MenuItem key={f} value={f}>
            {t(`icloud.event.repeat.${f}`)}
          </MenuItem>
        ))}
      </TextField>
      {value.frequency === "weekly" && (
        <Box>
          <Typography variant="body2" color="text.secondary" id="icloud-weekdays-label" sx={{ mb: 1 }}>
            {t("icloud.event.repeat.weekdays")}
          </Typography>
          <ToggleButtonGroup
            size="small"
            aria-labelledby="icloud-weekdays-label"
            value={value.weekdays}
            disabled={disabled}
            onChange={(_, weekdays: IcloudWeekday[]) => set({ weekdays })}
            sx={{ maxWidth: "100%" }}
          >
            {icloudWeekdays.map((d) => (
              <ToggleButton key={d} value={d} aria-label={t(`icloud.event.weekdaysFull.${d}`)} sx={{ flex: "1 1 0", minWidth: 0 }}>
                {t(`icloud.event.weekdays.${d}`)}
              </ToggleButton>
            ))}
          </ToggleButtonGroup>
        </Box>
      )}
      {value.frequency !== "none" && (
        <>
          <TextField select label={t("icloud.event.repeat.ends")} value={value.ends} onChange={(e) => set({ ends: e.target.value as RepeatValues["ends"] })} disabled={disabled} fullWidth>
            {ENDS.map((e) => (
              <MenuItem key={e} value={e}>
                {t(`icloud.event.repeat.${ENDS_LABEL[e]}`)}
              </MenuItem>
            ))}
          </TextField>
          {value.ends === "until" && (
            <TextField
              type="date"
              label={t("icloud.event.repeat.until")}
              value={value.until}
              onChange={(e) => set({ until: e.target.value })}
              error={invalid}
              helperText={invalid ? t("icloud.event.repeat.invalid") : undefined}
              disabled={disabled}
              slotProps={{ inputLabel: { shrink: true } }}
              fullWidth
            />
          )}
          {value.ends === "count" && (
            <TextField
              type="number"
              label={t("icloud.event.repeat.count")}
              value={value.count}
              onChange={(e) => set({ count: e.target.value })}
              error={invalid}
              helperText={invalid ? t("icloud.event.repeat.invalid") : undefined}
              disabled={disabled}
              slotProps={{ htmlInput: { min: 1, max: 999, inputMode: "numeric" } }}
              fullWidth
            />
          )}
        </>
      )}
    </Box>
  );
}
