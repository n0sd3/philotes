import { AppBar, Box, ThemeProvider, Toolbar, Typography } from "@mui/material";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Link, Outlet, useMatch } from "react-router";
import NotificationBell from "../features/dates/NotificationBell";
import SearchField from "../features/search/SearchField";
import { createAppTheme } from "../theme/createTheme";
import { AccountMenu } from "./AccountMenu";
import { BottomNav } from "./BottomNav";
import { useNavSurface } from "./navigation";
import { TopbarNav } from "./TopbarNav";

/**
 * The signed-in frame: a top bar that is dark in both modes (product name, desktop links, search, notifications,
 * account) and, below 900px, the floating pill at the bottom. Its height follows the visual viewport.
 */
export default function AppShell() {
  const { i18n } = useTranslation();
  const surface = useNavSurface();
  // The pill would cover the composer of an open conversation.
  const inConversation = useMatch("/conversations/:id") !== null;
  // The bar's own theme: its controls and the menus opened from it use the dark palette.
  const barTheme = useMemo(() => createAppTheme("dark", i18n.language), [i18n.language]);

  return (
    <Box sx={{ display: "flex", flexDirection: "column", height: "var(--ph-vh, 100dvh)" }}>
      <ThemeProvider theme={barTheme}>
        <AppBar
          position="static"
          sx={{
            bgcolor: "background.default",
            color: "text.primary",
            pt: "env(safe-area-inset-top)",
            pl: "env(safe-area-inset-left)",
            pr: "env(safe-area-inset-right)",
          }}
        >
          <Toolbar sx={{ gap: { xs: 1, md: 2 }, px: { xs: 2, md: 3 } }}>
            <Typography variant="h4" component={Link} to="/" sx={{ color: "inherit", textDecoration: "none", flexShrink: 0 }}>
              Philotes
            </Typography>
            {surface === "topbar" && <TopbarNav />}
            {/* With the links (900px+) the search keeps 160px: the links give way first (fewer below 1100px,
                without icons below 1200px). A phone bar has no links and keeps every pixel it can. */}
            <Box sx={{ flex: "1 1 120px", minWidth: { xs: 0, md: "160px" }, display: "flex", justifyContent: "flex-end" }}>
              <SearchField />
            </Box>
            <Box sx={{ display: "flex", gap: 0.5, flexShrink: 0 }}>
              <NotificationBell />
              <AccountMenu />
            </Box>
          </Toolbar>
        </AppBar>
      </ThemeProvider>
      <Box component="main" sx={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
        <Outlet />
      </Box>
      {surface === "pill" && !inConversation && <BottomNav />}
    </Box>
  );
}
