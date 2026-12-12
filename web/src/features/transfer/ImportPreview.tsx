import type { TransferPreview } from "@philotes/shared";
import { Alert, Box, Button, Checkbox, Chip, FormControlLabel, List, ListItem, ListItemText, Stack, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";
import { apiErrorMessage } from "../../components/apiErrorMessage";
import { countsSummary } from "./countsSummary";

type Props = {
  fileName: string;
  preview: TransferPreview;
  skipDuplicates: boolean;
  onSkipDuplicates: (skip: boolean) => void;
  importing: boolean;
  error: unknown;
  onConfirm: () => void;
  onCancel: () => void;
};

/** What the file would create, what looks like a duplicate, and what is wrong with it. Nothing is saved yet. */
export function ImportPreview({ fileName, preview, skipDuplicates, onSkipDuplicates, importing, error, onConfirm, onCancel }: Props) {
  const { t } = useTranslation();
  const { counts } = preview;
  const toImport = counts.people - (skipDuplicates ? counts.duplicates : 0);
  const nothing = counts.people + counts.reminders + counts.journalEntries === 0;

  return (
    <Stack spacing={2}>
      <Typography variant="subtitle1" component="h3" sx={{ overflowWrap: "anywhere" }}>
        {t("transfer.preview.title", { name: fileName })}
      </Typography>
      {nothing ? (
        <Alert severity="info">{t("transfer.preview.nothing")}</Alert>
      ) : (
        <Typography>{countsSummary(t, counts)}</Typography>
      )}
      {preview.groupsToCreate.length > 0 && (
        <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: "anywhere" }}>
          {t("transfer.preview.groupsToCreate", { names: preview.groupsToCreate.join(", ") })}
        </Typography>
      )}
      {preview.warnings.length > 0 && (
        <Alert severity="info">
          {preview.warnings.map((w) => (
            <div key={w.code}>{t(`transfer.warnings.${w.code}`, { count: w.count })}</div>
          ))}
        </Alert>
      )}
      {counts.rejected > 0 && (
        <Alert severity="warning">
          <div>{t("transfer.rejected.title", { count: counts.rejected })}</div>
          {preview.rejected.map((r) => (
            <div key={r.position}>
              {t(r.path ? "transfer.rejected.itemWithField" : "transfer.rejected.item", {
                position: r.position,
                reason: t(`transfer.rejected.reasons.${r.reason}`),
                field: r.path,
              })}
            </div>
          ))}
        </Alert>
      )}

      {preview.people.length > 0 && (
        <Box>
          <Typography variant="subtitle2" component="h4">
            {t("transfer.preview.people")}
          </Typography>
          <List dense aria-label={t("transfer.preview.people")} sx={{ maxHeight: "320px", overflowY: "auto" }}>
            {preview.people.map((person) => (
              <ListItem key={person.position} disableGutters sx={{ flexWrap: "wrap", columnGap: 1 }}>
                <ListItemText
                  primary={person.displayName || t("transfer.preview.unnamed")}
                  secondary={[person.primaryPhone, person.primaryEmail].filter(Boolean).join(" · ") || undefined}
                  slotProps={{ primary: { sx: { overflowWrap: "anywhere" } }, secondary: { sx: { overflowWrap: "anywhere" } } }}
                />
                {person.duplicateOf && (
                  <Chip
                    size="small"
                    color="warning"
                    variant="outlined"
                    label={t("transfer.preview.duplicateOf", { name: person.duplicateOf.displayName })}
                    sx={{ maxWidth: "100%", height: "auto", "& .MuiChip-label": { whiteSpace: "normal", overflowWrap: "anywhere" } }}
                  />
                )}
              </ListItem>
            ))}
          </List>
          {counts.people > preview.people.length && (
            <Typography variant="caption" color="text.secondary">
              {t("transfer.preview.peopleShown", { shown: preview.people.length, total: counts.people })}
            </Typography>
          )}
        </Box>
      )}

      {counts.duplicates > 0 && (
        <Box>
          <FormControlLabel
            control={<Checkbox checked={skipDuplicates} onChange={(e) => onSkipDuplicates(e.target.checked)} />}
            label={t("transfer.preview.skipDuplicates", { count: counts.duplicates })}
          />
          <Typography variant="body2" color="text.secondary">
            {t("transfer.preview.skipDuplicatesHelp")}
          </Typography>
        </Box>
      )}

      {error != null && <Alert severity="error">{apiErrorMessage(t, error, "transfer")}</Alert>}

      <Stack direction={{ xs: "column", sm: "row" }} spacing={1} useFlexGap>
        <Button variant="outlined" onClick={onCancel} disabled={importing}>
          {t("transfer.import.cancel")}
        </Button>
        <Button variant="contained" disabled={nothing || importing} loading={importing} onClick={onConfirm}>
          {toImport > 0 ? t("transfer.preview.confirm", { count: toImport }) : t("transfer.preview.confirmEmpty")}
        </Button>
      </Stack>
    </Stack>
  );
}
