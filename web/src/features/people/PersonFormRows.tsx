import AddIcon from "@mui/icons-material/Add";
import CloseIcon from "@mui/icons-material/Close";
import { personContactPointKinds, type PersonContactPointKind } from "@philotes/shared";
import { Box, Button, Checkbox, FormControlLabel, MenuItem, Stack, TextField, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";
import { RowActionIconButton } from "../../components/RowActionIconButton";
import { type ContactRow, type FieldRow, newRowKey, type PersonFormErrors } from "./personForm";

const rowSx = { display: "flex", flexWrap: "wrap", gap: 1, alignItems: "flex-start" } as const;

function update<T extends { key: string }>(rows: T[], key: string, change: Partial<T>): T[] {
  return rows.map((row) => (row.key === key ? { ...row, ...change } : row));
}

export function ContactPointRows({
  rows,
  errors,
  onChange,
}: {
  rows: ContactRow[];
  errors: PersonFormErrors;
  onChange: (rows: ContactRow[]) => void;
}) {
  const { t } = useTranslation();
  const add = () => onChange([...rows, { key: newRowKey(), kind: "phone", label: "", value: "", isPrimary: false, details: null }]);
  return (
    <Stack spacing={1.5} role="group" aria-label={t("people.form.contactPoints")}>
      <Typography variant="subtitle2">{t("people.form.contactPoints")}</Typography>
      {rows.map((row) => {
        const valueError = errors.has(`contact:${row.key}:value`);
        const primaryError = errors.has(`contact:${row.key}:isPrimary`);
        return (
          <Box key={row.key} sx={rowSx}>
            <TextField
              select
              size="small"
              label={t("people.form.kind")}
              value={row.kind}
              onChange={(e) => onChange(update(rows, row.key, { kind: e.target.value as PersonContactPointKind }))}
              sx={{ flex: "1 1 110px" }}
            >
              {personContactPointKinds.map((kind) => (
                <MenuItem key={kind} value={kind}>
                  {t(`people.kinds.${kind}`)}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              size="small"
              label={t("people.form.label")}
              value={row.label}
              onChange={(e) => onChange(update(rows, row.key, { label: e.target.value }))}
              sx={{ flex: "1 1 110px" }}
            />
            <TextField
              size="small"
              label={t("people.form.value")}
              value={row.value}
              onChange={(e) => onChange(update(rows, row.key, { value: e.target.value }))}
              error={valueError}
              helperText={valueError && t("people.form.valueRequired")}
              sx={{ flex: "2 1 200px" }}
            />
            <Box sx={{ display: "flex", alignItems: "center", flex: "1 1 auto", justifyContent: "space-between" }}>
              <Box>
                <FormControlLabel
                  control={
                    <Checkbox
                      checked={row.isPrimary}
                      onChange={(e) => onChange(update(rows, row.key, { isPrimary: e.target.checked }))}
                    />
                  }
                  label={t("people.form.primary")}
                />
                {primaryError && (
                  <Typography variant="caption" color="error" component="p">
                    {t("people.form.onePrimary")}
                  </Typography>
                )}
              </Box>
              <RowActionIconButton
                aria-label={t("people.form.removeContactPoint")}
                onClick={() => onChange(rows.filter((r) => r.key !== row.key))}
              >
                <CloseIcon />
              </RowActionIconButton>
            </Box>
          </Box>
        );
      })}
      <Box>
        <Button variant="outlined" startIcon={<AddIcon />} onClick={add}>
          {t("people.form.addContactPoint")}
        </Button>
      </Box>
    </Stack>
  );
}

export function FieldRows({
  rows,
  errors,
  onChange,
}: {
  rows: FieldRow[];
  errors: PersonFormErrors;
  onChange: (rows: FieldRow[]) => void;
}) {
  const { t } = useTranslation();
  return (
    <Stack spacing={1.5} role="group" aria-label={t("people.form.fields")}>
      <Typography variant="subtitle2">{t("people.form.fields")}</Typography>
      {rows.map((row) => {
        const error = errors.has(`field:${row.key}`);
        return (
          <Box key={row.key} sx={rowSx}>
            <TextField
              size="small"
              label={t("people.form.fieldLabel")}
              value={row.label}
              onChange={(e) => onChange(update(rows, row.key, { label: e.target.value }))}
              error={error}
              helperText={error && t("people.form.fieldRequired")}
              sx={{ flex: "1 1 140px" }}
            />
            <TextField
              size="small"
              label={t("people.form.fieldValue")}
              value={row.value}
              onChange={(e) => onChange(update(rows, row.key, { value: e.target.value }))}
              error={error}
              sx={{ flex: "2 1 180px" }}
            />
            <RowActionIconButton aria-label={t("people.form.removeField")} onClick={() => onChange(rows.filter((r) => r.key !== row.key))}>
              <CloseIcon />
            </RowActionIconButton>
          </Box>
        );
      })}
      <Box>
        <Button variant="outlined" startIcon={<AddIcon />} onClick={() => onChange([...rows, { key: newRowKey(), label: "", value: "" }])}>
          {t("people.form.addField")}
        </Button>
      </Box>
    </Stack>
  );
}
