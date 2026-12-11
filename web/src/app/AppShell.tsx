import MenuIcon from "@mui/icons-material/Menu";
import { AppBar, Box, Drawer, IconButton, Toolbar, Typography, useMediaQuery, useTheme } from "@mui/material";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, Outlet } from "react-router";
import NotificationBell from "../features/dates/NotificationBell";
import SearchField from "../features/search/SearchField";
import { AccountMenu } from "./AccountMenu";
import { NavList } from "./navigation";

const DRAWER_WIDTH = 240;

/** Top bar (search, notifications, account) + side navigation: permanent on desktop, a drawer on phones. */
export default function AppShell() {
  const { t } = useTranslation();
  const desktop = useMediaQuery(useTheme().breakpoints.up("md"));
  const [drawerOpen, setDrawerOpen] = useState(false);

  return (
    <Box sx={{ display: "flex", minHeight: "100dvh" }}>
      <AppBar
        position="fixed"
        color="inherit"
        elevation={0}
        sx={{ zIndex: (theme) => theme.zIndex.drawer + 1, borderBottom: 1, borderColor: "divider" }}
      >
        <Toolbar sx={{ gap: 1 }}>
          {!desktop && (
            <IconButton edge="start" aria-label={t("common.nav.open")} onClick={() => setDrawerOpen(true)}>
              <MenuIcon />
            </IconButton>
          )}
          <Typography
            variant="h6"
            component={Link}
            to="/"
            noWrap
            sx={{ display: { xs: "none", sm: "block" }, color: "inherit", textDecoration: "none", mr: 2 }}
          >
            Philotes
          </Typography>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <SearchField />
          </Box>
          <NotificationBell />
          <AccountMenu />
        </Toolbar>
      </AppBar>
      <Drawer
        variant={desktop ? "permanent" : "temporary"}
        open={desktop || drawerOpen}
        onClose={() => setDrawerOpen(false)}
        sx={{ width: desktop ? DRAWER_WIDTH : undefined, flexShrink: 0 }}
        slotProps={{ paper: { sx: { width: DRAWER_WIDTH, boxSizing: "border-box" } } }}
      >
        {desktop && <Toolbar />}
        <NavList onNavigate={() => setDrawerOpen(false)} />
      </Drawer>
      <Box component="main" sx={{ flex: 1, minWidth: 0, p: { xs: 2, md: 3 } }}>
        <Toolbar />
        <Outlet />
      </Box>
    </Box>
  );
}
