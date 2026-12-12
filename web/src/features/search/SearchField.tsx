import SearchIcon from "@mui/icons-material/Search";
import { Autocomplete, InputAdornment, TextField, Typography } from "@mui/material";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { useDebouncedValue } from "../people/useDebouncedValue";
import { isSearchable, useSearch } from "./api";
import { GROUPS_PATH, journalLabel, journalPath, personPath, searchPath } from "./links";

type Option = { key: string; category: "people" | "groups" | "journal"; label: string; to: string };

/** True when a key press is going to a text field, so the "/" shortcut must not steal it. */
function isTyping(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));
}

/**
 * Top-bar search: suggestions by category while typing (arrows, Enter, Escape), Enter with nothing highlighted
 * opens the results page, and "/" focuses the field.
 */
export default function SearchField() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const rootRef = useRef<HTMLDivElement>(null);
  const inputElement = () => rootRef.current?.querySelector("input");
  const [input, setInput] = useState("");
  const q = useDebouncedValue(input.trim());
  const results = useSearch(q, 5);

  useEffect(() => {
    const focusOnSlash = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey || isTyping(event.target)) return;
      event.preventDefault();
      inputElement()?.focus();
    };
    window.addEventListener("keydown", focusOnSlash);
    return () => window.removeEventListener("keydown", focusOnSlash);
  }, []);

  // Results of an older query are not offered once the text became too short to search.
  const data = isSearchable(input) ? results.data : undefined;
  const options: Option[] = [
    ...(data?.people ?? []).map((p): Option => ({ key: `p:${p.id}`, category: "people", label: p.displayName, to: personPath(p.id) })),
    ...(data?.groups ?? []).map((g): Option => ({ key: `g:${g.id}`, category: "groups", label: g.name, to: GROUPS_PATH })),
    ...(data?.journal ?? []).map(
      (e): Option => ({ key: `j:${e.id}`, category: "journal", label: journalLabel(e, i18n.language), to: journalPath(q) }),
    ),
  ];

  const open = (value: string | Option | null) => {
    if (value === null) return;
    const target = typeof value === "string" ? value.trim() : value.to;
    if (typeof value === "string" && !target) return;
    void navigate(typeof value === "string" ? searchPath(target) : target);
    setInput("");
    inputElement()?.blur();
  };

  return (
    <Autocomplete
      ref={rootRef}
      freeSolo
      fullWidth
      size="small"
      role="search"
      sx={{ maxWidth: "480px", mx: "auto" }}
      value={null}
      onChange={(_, value) => open(value)}
      inputValue={input}
      onInputChange={(_, text, reason) => reason !== "reset" && setInput(text)}
      options={options}
      filterOptions={(all) => all}
      groupBy={(option) => t(`search.categories.${option.category}`)}
      getOptionKey={(option) => (typeof option === "string" ? option : option.key)}
      getOptionLabel={(option) => (typeof option === "string" ? option : option.label)}
      renderOption={({ key, ...props }, option) => (
        <li key={key} {...props}>
          <Typography sx={{ overflowWrap: "anywhere" }}>{option.label}</Typography>
        </li>
      )}
      renderInput={(params) => (
        <TextField
          {...params}
          placeholder={t("search.placeholder")}
          slotProps={{
            ...params.slotProps,
            htmlInput: { ...params.slotProps.htmlInput, "aria-label": t("search.placeholder"), enterKeyHint: "search" },
            input: {
              ...params.slotProps.input,
              startAdornment: (
                <InputAdornment position="start">
                  <SearchIcon fontSize="small" />
                </InputAdornment>
              ),
            },
          }}
        />
      )}
    />
  );
}
