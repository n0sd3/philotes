import { Autocomplete, Chip, TextField } from "@mui/material";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useDebouncedValue } from "../people/useDebouncedValue";
import { usePeopleSearch } from "../people/api";
import { formatAddress, parseRecipients, splitRecipients, type ParsedRecipient } from "./address";

type Option = { name: string; address: string };

const same = (a: { address: string }, b: { address: string }) => a.address.toLowerCase() === b.address.toLowerCase();

/** Adds `more` to `list` without repeating an address. */
export function addRecipients(list: ParsedRecipient[], more: ParsedRecipient[]): ParsedRecipient[] {
  const out = [...list];
  for (const r of more) if (!out.some((o) => same(o, r))) out.push(r);
  return out;
}

type Props = { label: string; value: ParsedRecipient[]; onChange: (value: ParsedRecipient[]) => void; autoFocus?: boolean };

/** Recipients as chips. Typing (or pasting) `Name <a@b>`, `a@b` or several split by comma or semicolon makes chips; people's e-mail addresses are suggested. */
export function RecipientField({ label, value, onChange, autoFocus }: Props) {
  const { t } = useTranslation();
  const [input, setInput] = useState("");
  const q = useDebouncedValue(input.trim());
  const people = usePeopleSearch(q, q.length >= 2);
  const options: Option[] = (q.length >= 2 ? (people.data?.items ?? []) : [])
    .filter((p) => p.primaryEmail)
    .map((p) => ({ name: p.displayName, address: p.primaryEmail!.trim().toLowerCase() }))
    .filter((o) => !value.some((v) => same(v, o)));
  const invalid = value.some((r) => !r.valid);

  const typed = (text: string) => {
    const parts = splitRecipients(text);
    if (parts.length > 1) {
      // Everything before the separator is finished; the rest is still being typed.
      onChange(addRecipients(value, parseRecipients(parts.slice(0, -1).join(","))));
      setInput(parts[parts.length - 1]!.trimStart());
    } else setInput(text);
  };

  return (
    <Autocomplete<Option | string, true, false, true>
      multiple
      freeSolo
      autoSelect
      fullWidth
      options={options}
      value={value.map((r) => r.address)}
      inputValue={input}
      onInputChange={(_, text, reason) => (reason === "input" ? typed(text) : reason === "clear" || reason === "reset" ? setInput("") : undefined)}
      onChange={(_, chosen) => {
        const keyOf = (c: Option | string) => (typeof c === "string" ? c : c.address);
        const known = new Set(value.map((r) => r.address));
        // What stayed in the field, then what was just typed or picked.
        let next = value.filter((r) => chosen.some((c) => keyOf(c) === r.address));
        for (const c of chosen) {
          if (known.has(keyOf(c))) continue;
          next = addRecipients(next, typeof c === "string" ? parseRecipients(c) : [{ name: c.name, address: c.address, valid: true }]);
        }
        onChange(next);
        setInput("");
      }}
      filterOptions={(all) => all}
      getOptionLabel={(option) => (typeof option === "string" ? option : formatAddress(option))}
      isOptionEqualToValue={(a, b) => (typeof a === "string" ? a : a.address) === (typeof b === "string" ? b : b.address)}
      renderValue={(chosen, getItemProps) =>
        chosen.map((item, index) => {
          const { key, ...itemProps } = getItemProps({ index });
          const address = typeof item === "string" ? item : item.address;
          const recipient = value.find((r) => r.address === address);
          const bad = recipient ? !recipient.valid : false;
          return (
            <Chip
              key={key}
              {...itemProps}
              size="small"
              color={bad ? "error" : "default"}
              label={recipient && recipient.valid && recipient.name ? recipient.name : address}
              title={bad ? t("mail.compose.invalidAddress", { address }) : address}
              sx={{ maxWidth: "100%" }}
            />
          );
        })
      }
      renderOption={({ key, ...props }, option) => (
        <li key={key} {...props}>
          {typeof option === "string" ? option : formatAddress(option)}
        </li>
      )}
      noOptionsText={t("mail.compose.noSuggestions")}
      renderInput={(params) => (
        <TextField
          {...params}
          label={label}
          error={invalid}
          helperText={invalid ? t("mail.compose.invalidHelp") : undefined}
          autoFocus={autoFocus}
          slotProps={{ ...params.slotProps, htmlInput: { ...params.slotProps.htmlInput, autoCapitalize: "none", spellCheck: false } }}
        />
      )}
    />
  );
}
