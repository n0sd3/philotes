import CloseIcon from "@mui/icons-material/Close";
import MoreHorizIcon from "@mui/icons-material/MoreHoriz";
import {
  BottomNavigation,
  BottomNavigationAction,
  Box,
  Drawer,
  IconButton,
  List,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Typography,
} from "@mui/material";
import { alpha } from "@mui/material/styles";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation } from "react-router";
import tokens from "../theme/tokens.json";
import { isActivePath, NAV_ITEMS } from "./navigation";

const { pillHeight, pillMargin } = tokens.nav;
const SOLID = "@media (prefers-reduced-transparency: reduce), (prefers-contrast: more)";

/** Phone navigation: a floating pill with four pages and "more", which opens the list of every page. */
export function BottomNav() {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const [moreOpen, setMoreOpen] = useState(false);
  const titleId = useId();
  const items = NAV_ITEMS.filter((item) => item.shows.includes("pill"));
  const active = items.findIndex((item) => isActivePath(pathname, item.to));

  return (
    <>
      <BottomNavigation
        component="nav"
        aria-label={t("common.nav.label")}
        showLabels
        value={active === -1 ? false : active}
        sx={(theme) => ({
          position: "fixed",
          zIndex: theme.zIndex.appBar,
          left: `calc(${pillMargin}px + env(safe-area-inset-left))`,
          right: `calc(${pillMargin}px + env(safe-area-inset-right))`,
          bottom: `max(${pillMargin}px, env(safe-area-inset-bottom))`,
          height: `${pillHeight}px`,
          borderRadius: `${pillHeight / 2}px`,
          overflow: "hidden",
          bgcolor: alpha(theme.palette.background.paper, 0.72),
          backdropFilter: "blur(12px)",
          boxShadow: theme.shadows[8],
          [SOLID]: { bgcolor: "background.paper", backdropFilter: "none" },
        })}
      >
        {items.map((item) => (
          <BottomNavigationAction key={item.to} component={Link} to={item.to} label={t(item.labelKey)} icon={item.icon} sx={actionSx} />
        ))}
        <BottomNavigationAction
          label={t("common.nav.more")}
          icon={<MoreHorizIcon />}
          aria-haspopup="dialog"
          onClick={() => setMoreOpen(true)}
          sx={actionSx}
        />
      </BottomNavigation>

      <Drawer
        anchor="bottom"
        open={moreOpen}
        onClose={() => setMoreOpen(false)}
        slotProps={{
          paper: {
            role: "dialog",
            "aria-labelledby": titleId,
            sx: { height: "var(--ph-vh, 100dvh)", pt: "env(safe-area-inset-top)", pb: "env(safe-area-inset-bottom)" },
          },
        }}
      >
        <Box sx={{ display: "flex", alignItems: "center", gap: 1, pt: 1, pr: 1, pb: 1, pl: 2.5 }}>
          <Typography id={titleId} variant="h3" component="h2" sx={{ flex: 1 }}>
            {t("common.nav.allPages")}
          </Typography>
          <IconButton aria-label={t("common.close")} onClick={() => setMoreOpen(false)}>
            <CloseIcon />
          </IconButton>
        </Box>
        <List component="nav" aria-label={t("common.nav.allPages")} sx={{ px: 1, overflowY: "auto" }}>
          {NAV_ITEMS.map((item) => {
            const selected = isActivePath(pathname, item.to);
            return (
              <ListItemButton
                key={item.to}
                component={Link}
                to={item.to}
                selected={selected}
                aria-current={selected ? "page" : undefined}
                onClick={() => setMoreOpen(false)}
                sx={{ minHeight: `${tokens.control.touchTarget}px` }}
              >
                <ListItemIcon>{item.icon}</ListItemIcon>
                <ListItemText primary={t(item.labelKey)} />
              </ListItemButton>
            );
          })}
        </List>
      </Drawer>
    </>
  );
}

const actionSx = {
  minWidth: 0,
  flex: "1 1 auto",
  px: 0.5,
  color: "text.secondary",
  "&.Mui-selected": { color: "brand.text" },
  // The pill clips what is outside it (overflow hidden): the ring goes inside the action.
  "&.Mui-focusVisible": { outlineOffset: "-2px" },
  "& .MuiBottomNavigationAction-label, & .MuiBottomNavigationAction-label.Mui-selected": {
    typography: "caption",
    whiteSpace: "nowrap",
  },
} as const;
