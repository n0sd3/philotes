import type { NetworkUser } from "@philotes/shared";
import { Autocomplete, Box, TextField, Typography } from "@mui/material";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNetworkUsers } from "../connections/api";
import { useDebouncedValue } from "../people/useDebouncedValue";

const detail = (user: NetworkUser) => [user.handle && `@${user.handle}`, user.phone].filter(Boolean).join(" · ");

/** Search field over the people of the channel's own network (its address goes to "start a conversation"). */
export function NetworkUserPicker({ connectionId, value, onChange, error }: { connectionId: string; value: NetworkUser | null; onChange: (user: NetworkUser | null) => void; error?: boolean }) {
  const { t } = useTranslation();
  const [input, setInput] = useState("");
  const q = useDebouncedValue(input.trim());
  // While someone is selected the input shows their name; do not search for that name again.
  const search = useNetworkUsers(connectionId, value && input === value.displayName ? "" : q);
  const found = search.data?.items ?? [];
  const options = value && !found.some((u) => u.address === value.address) ? [value, ...found] : found;
  return (
    <Autocomplete
      value={value}
      onChange={(_, user) => onChange(user)}
      inputValue={input}
      onInputChange={(_, text, reason) => {
        setInput(text);
        // Editing the text of a selection drops it: the form must not send the previous recipient.
        if (reason === "input" && value && text !== value.displayName) onChange(null);
      }}
      options={options}
      filterOptions={(all) => all}
      getOptionLabel={(user) => user.displayName}
      isOptionEqualToValue={(a, b) => a.address === b.address}
      renderOption={({ key: _key, ...props }, user) => (
        <li key={user.address} {...props}>
          <Box sx={{ minWidth: 0 }}>
            <Typography variant="body2" sx={{ overflowWrap: "anywhere" }}>
              {user.displayName}
            </Typography>
            {detail(user) && (
              <Typography variant="caption" color="text.secondary" sx={{ overflowWrap: "anywhere" }}>
                {detail(user)}
              </Typography>
            )}
          </Box>
        </li>
      )}
      loading={search.isFetching}
      loadingText={t("common.loading")}
      noOptionsText={input.trim().length < 2 ? t("conversations.new.searchHint") : search.isError ? t("conversations.new.searchFailed") : t("conversations.new.searchEmpty")}
      renderInput={(params) => <TextField {...params} label={t("conversations.new.searchLabel")} error={error} helperText={t("conversations.new.searchHelp")} fullWidth />}
      fullWidth
    />
  );
}
