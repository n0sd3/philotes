import { Autocomplete, TextField } from "@mui/material";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { usePeopleSearch } from "../features/people/api";
import { useDebouncedValue } from "../features/people/useDebouncedValue";

export type PersonOption = { id: string; displayName: string };

export type PersonPickerProps = {
  label: string;
  value: PersonOption | null;
  onChange: (person: PersonOption | null) => void;
  /** People that must not be offered (e.g. the person being edited). */
  excludeIds?: readonly string[];
};

/** Searchable person field: asks the server as the user types (people in the trash are never offered). */
export function PersonPicker({ label, value, onChange, excludeIds = [] }: PersonPickerProps) {
  const { t } = useTranslation();
  const [input, setInput] = useState("");
  const q = useDebouncedValue(input.trim());
  // While a person is selected the input shows their name; search everyone instead of that name.
  const search = usePeopleSearch(value && input === value.displayName ? "" : q);
  const found: PersonOption[] = (search.data?.items ?? [])
    .filter((p) => !excludeIds.includes(p.id))
    .map((p) => ({ id: p.id, displayName: p.displayName }));
  // The selected person stays an option, so the field never holds a value missing from the list.
  const options = value && !found.some((p) => p.id === value.id) ? [value, ...found] : found;

  return (
    <Autocomplete
      value={value}
      onChange={(_, person) => onChange(person)}
      inputValue={input}
      onInputChange={(_, text) => setInput(text)}
      options={options}
      filterOptions={(all) => all}
      getOptionLabel={(person) => person.displayName}
      isOptionEqualToValue={(a, b) => a.id === b.id}
      // Keyed by id: two people may share a name.
      renderOption={({ key: _key, ...props }, person) => (
        <li key={person.id} {...props}>
          {person.displayName}
        </li>
      )}
      loading={search.isFetching}
      loadingText={t("common.loading")}
      noOptionsText={t("people.picker.noOptions")}
      renderInput={(params) => <TextField {...params} label={label} fullWidth />}
      fullWidth
    />
  );
}
