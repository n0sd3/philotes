import { Box, MenuItem, TextField } from "@mui/material";
import { journalKinds } from "@philotes/shared";
import { useTranslation } from "react-i18next";
import { PersonPicker, type PersonOption } from "../../components/PersonPicker";
import type { JournalFilters as Filters } from "./api";

type Props = {
  filters: Filters;
  person: PersonOption | null;
  onChange: (filters: Filters) => void;
  onPersonChange: (person: PersonOption | null) => void;
};

/** Search text, kind, person and period. `filters.q` is applied as typed; the page debounces the request. */
export function JournalFilters({ filters, person, onChange, onPersonChange }: Props) {
  const { t } = useTranslation();
  const dateField = (key: "from" | "to") => (
    <TextField
      type="date"
      label={t(`journal.filters.${key}`)}
      value={filters[key] ?? ""}
      onChange={(e) => onChange({ ...filters, [key]: e.target.value || undefined })}
      slotProps={{ inputLabel: { shrink: true } }}
      fullWidth
    />
  );
  return (
    <Box
      component="form"
      role="search"
      onSubmit={(e) => e.preventDefault()}
      sx={{ display: "grid", gap: 2, mb: 3, gridTemplateColumns: { xs: "1fr", md: "repeat(2, minmax(0, 1fr))" } }}
    >
      <TextField
        type="search"
        label={t("journal.filters.search")}
        value={filters.q ?? ""}
        onChange={(e) => onChange({ ...filters, q: e.target.value || undefined })}
        fullWidth
      />
      <TextField
        select
        label={t("journal.filters.kind")}
        value={filters.kind ?? ""}
        onChange={(e) => onChange({ ...filters, kind: (e.target.value || undefined) as Filters["kind"] })}
        slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}
        fullWidth
      >
        <MenuItem value="">{t("journal.filters.anyKind")}</MenuItem>
        {journalKinds.map((kind) => (
          <MenuItem key={kind} value={kind}>
            {t(`journal.kinds.${kind}`)}
          </MenuItem>
        ))}
      </TextField>
      <PersonPicker label={t("journal.filters.person")} value={person} onChange={onPersonChange} />
      <Box sx={{ display: "grid", gap: 2, gridTemplateColumns: "repeat(2, minmax(0, 1fr))" }}>
        {dateField("from")}
        {dateField("to")}
      </Box>
    </Box>
  );
}
