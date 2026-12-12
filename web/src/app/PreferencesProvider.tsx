import { CssBaseline, ThemeProvider, useMediaQuery } from "@mui/material";
import { type ReactNode, useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import i18n from "../i18n";
import { createAppTheme } from "../theme/createTheme";
import { useMe } from "./auth";
import { useVisualViewport } from "./viewport";

/** Applies the owner's theme (system/light/dark) and language; before sign-in, the system and browser ones. */
export function PreferencesProvider({ children }: { children: ReactNode }) {
  const { data: account } = useMe();
  const { i18n: current } = useTranslation();
  const prefersDark = useMediaQuery("(prefers-color-scheme: dark)", { noSsr: true });
  const preference = account?.theme ?? "system";
  const mode = preference === "system" ? (prefersDark ? "dark" : "light") : preference;
  const theme = useMemo(() => createAppTheme(mode, current.language), [mode, current.language]);
  const locale = account?.locale;
  useVisualViewport();

  useEffect(() => {
    if (locale) void i18n.changeLanguage(locale);
  }, [locale]);

  return (
    <ThemeProvider theme={theme}>
      <CssBaseline enableColorScheme />
      {children}
    </ThemeProvider>
  );
}
